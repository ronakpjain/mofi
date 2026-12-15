<script lang="ts">
    import { invoke } from "@tauri-apps/api/core";
    import { listen, type UnlistenFn } from "@tauri-apps/api/event";
    import { getCurrentWindow } from "@tauri-apps/api/window";
    import { onMount } from "svelte";
    import { evaluateQuery } from "$lib/calculator";
    import {
        buildSearchUrl,
        parseDirectUrl,
        parseShellQuery,
        parseWebSearch,
    } from "$lib/queries";
    import {
        frecencyBoost,
        fuzzyMatch,
        highlightSegments,
        type LaunchHistory,
    } from "$lib/search";
    import type { AppInfo, FrontendConfig, LauncherItem } from "$lib/types";
    import "./global.css";

    const VISIBLE_COUNT = 5;

    let appName: string = $state("");
    let apps: AppInfo[] = $state([]);
    let aliases: Record<string, string> = $state({});
    let searches: Record<string, string> = $state({});
    let defaultSearch: string = $state("g");
    let launchHistory: LaunchHistory = $state({});
    let selectedIndex: number = $state(0);
    let inputEl: HTMLInputElement | null = $state(null);

    async function refreshData(): Promise<void> {
        const [loadedApps, config, history] = await Promise.all([
            invoke<AppInfo[]>("list_apps"),
            invoke<FrontendConfig>("load_config"),
            invoke<LaunchHistory>("get_launch_history"),
        ]);

        apps = loadedApps;
        aliases = config.aliases;
        searches = config.searches;
        defaultSearch = config.default_search;
        launchHistory = history;
        for (const [key, value] of Object.entries(config.colors)) {
            document.documentElement.style.setProperty(`--${key}`, value);
        }
    }

    onMount(() => {
        void refreshData();

        const unlisteners: UnlistenFn[] = [];

        void listen("mofi://shown", async () => {
            appName = "";
            selectedIndex = 0;
            inputEl?.focus();
            await refreshData();
        }).then((unlisten) => unlisteners.push(unlisten));

        void listen("mofi://reload", async () => {
            await refreshData();
        }).then((unlisten) => unlisteners.push(unlisten));

        const handleWindowFocus = () => {
            inputEl?.focus();
        };
        window.addEventListener("focus", handleWindowFocus);

        return () => {
            window.removeEventListener("focus", handleWindowFocus);
            for (const unlisten of unlisteners) {
                unlisten();
            }
        };
    });

    function buildResults(): LauncherItem[] {
        const query = appName.trim();
        const nowSecs = Math.floor(Date.now() / 1000);

        // Explicit shell mode (> cmd or $ cmd)
        const shellCmd = parseShellQuery(query);
        if (shellCmd !== null) {
            if (!shellCmd) return [];
            return [
                {
                    id: `shell:${shellCmd}`,
                    title: shellCmd,
                    kind: "shell",
                    tag: "cmd",
                    indices: [],
                    score: 100_000,
                    command: shellCmd,
                    copyValue: shellCmd,
                },
            ];
        }

        const topItems: LauncherItem[] = [];

        // Inline calculator / base / unit converter
        const calc = evaluateQuery(query);
        if (calc) {
            topItems.push({
                id: `calc:${query}`,
                title: calc.display,
                kind: "calc",
                tag: calc.tag,
                indices: [],
                score: 100_000,
                copyValue: calc.copyValue,
            });
        }

        // Prefix web search / translate (e.g. "g rust", "gh tauri", "tr hello")
        const webSearch = parseWebSearch(query, searches);
        if (webSearch) {
            topItems.push({
                id: `web:${webSearch.prefix}:${webSearch.query}`,
                title: `${webSearch.prefix}: ${webSearch.query}`,
                kind: "web",
                tag: "web",
                indices: [],
                score: 95_000,
                url: webSearch.url,
                copyValue: webSearch.url,
            });
        }

        // Direct URL launcher
        const directUrl = parseDirectUrl(query);
        if (directUrl) {
            topItems.push({
                id: `url:${directUrl}`,
                title: directUrl,
                kind: "url",
                tag: "url",
                indices: [],
                score: 90_000,
                url: directUrl,
                copyValue: directUrl,
            });
        }

        const rankedItems: LauncherItem[] = [];
        const installedAppNames = new Set<string>();

        for (const app of apps) {
            const lowerName = app.name.toLowerCase();
            installedAppNames.add(lowerName);
            const historyKey = `app:${lowerName}`;
            const boost = frecencyBoost(launchHistory[historyKey], nowSecs);

            if (!query) {
                rankedItems.push({
                    id: historyKey,
                    title: app.name,
                    kind: "app",
                    indices: [],
                    score: boost,
                    appPath: app.path,
                    copyValue: app.path,
                });
                continue;
            }

            const match = fuzzyMatch(query, app.name);
            if (match) {
                rankedItems.push({
                    id: historyKey,
                    title: app.name,
                    kind: "app",
                    indices: match.indices,
                    score: match.score + boost,
                    appPath: app.path,
                    copyValue: app.path,
                });
            }
        }

        // Standalone aliases (aliases that match an installed app override that app on launch)
        for (const [aliasName, command] of Object.entries(aliases)) {
            const lowerName = aliasName.toLowerCase();
            if (installedAppNames.has(lowerName)) continue;

            const historyKey = `alias:${lowerName}`;
            const boost = frecencyBoost(launchHistory[historyKey], nowSecs);

            if (!query) {
                rankedItems.push({
                    id: historyKey,
                    title: aliasName,
                    kind: "alias",
                    tag: "alias",
                    indices: [],
                    score: boost,
                    command,
                    copyValue: command,
                });
                continue;
            }

            const match = fuzzyMatch(query, aliasName);
            if (match) {
                rankedItems.push({
                    id: historyKey,
                    title: aliasName,
                    kind: "alias",
                    tag: "alias",
                    indices: match.indices,
                    score: match.score + boost,
                    command,
                    copyValue: command,
                });
            }
        }

        rankedItems.sort(
            (a, b) =>
                b.score - a.score ||
                a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
        );

        const combined = [...topItems, ...rankedItems];

        // Fallback web search when nothing else matched a non-empty query
        if (combined.length === 0 && query) {
            const template =
                searches[defaultSearch] ??
                "https://www.google.com/search?q={query}";
            const url = buildSearchUrl(template, query);
            combined.push({
                id: `web:fallback:${query}`,
                title: `Search ${query}`,
                kind: "web",
                tag: defaultSearch,
                indices: [],
                score: 0,
                url,
                copyValue: url,
            });
        }

        return combined;
    }

    function visibleWindow(): { items: LauncherItem[]; offset: number } {
        const full = buildResults();
        if (full.length === 0) {
            return { items: [], offset: 0 };
        }

        const clampedIndex = Math.min(selectedIndex, full.length - 1);
        const maxStart = Math.max(0, full.length - VISIBLE_COUNT);
        const start = Math.max(
            0,
            Math.min(clampedIndex - Math.floor(VISIBLE_COUNT / 2), maxStart),
        );

        return {
            items: full.slice(start, start + VISIBLE_COUNT),
            offset: start,
        };
    }

    function moveSelection(delta: number, count: number): void {
        if (count <= 0) {
            selectedIndex = 0;
            return;
        }
        selectedIndex = (selectedIndex + delta + count) % count;
    }

    async function hideWindow(): Promise<void> {
        appName = "";
        selectedIndex = 0;
        await getCurrentWindow().hide();
    }

    async function executeItem(item: LauncherItem): Promise<void> {
        if (item.kind === "calc" && item.copyValue !== undefined) {
            await invoke("copy_to_clipboard", { text: item.copyValue });
            await hideWindow();
            return;
        }

        if (item.kind === "app" && item.appPath) {
            await invoke("launch_app", {
                appPath: item.appPath,
                appName: item.title,
            });
            await hideWindow();
            return;
        }

        if ((item.kind === "alias" || item.kind === "shell") && item.command) {
            await invoke("run_shell_command", {
                command: item.command,
                historyKey: item.kind === "alias" ? item.id : null,
            });
            await hideWindow();
            return;
        }

        if ((item.kind === "url" || item.kind === "web") && item.url) {
            await invoke("open_url", { url: item.url });
            await hideWindow();
        }
    }

    async function launchSelected(): Promise<void> {
        const full = buildResults();
        const selected = full[selectedIndex];
        if (selected) {
            await executeItem(selected);
        }
    }

    function handleInput(): void {
        selectedIndex = 0;
    }

    function handleKey(event: KeyboardEvent): void {
        const results = buildResults();

        if (event.ctrlKey && !event.metaKey && !event.altKey) {
            if (event.key === "n" || event.key === "j") {
                event.preventDefault();
                moveSelection(1, results.length);
                return;
            }
            if (event.key === "p" || event.key === "k") {
                event.preventDefault();
                moveSelection(-1, results.length);
                return;
            }
        }

        switch (event.key) {
            case "Tab":
                event.preventDefault();
                moveSelection(event.shiftKey ? -1 : 1, results.length);
                break;
            case "ArrowDown":
                event.preventDefault();
                moveSelection(1, results.length);
                break;
            case "ArrowUp":
                event.preventDefault();
                moveSelection(-1, results.length);
                break;
            case "Enter":
                event.preventDefault();
                void launchSelected();
                break;
            case "Escape":
                event.preventDefault();
                void hideWindow();
                break;
        }
    }
</script>

<!-- svelte-ignore a11y_autofocus -->
<input
    bind:this={inputEl}
    type="text"
    id="app_name"
    bind:value={appName}
    autofocus
    autocomplete="off"
    autocorrect="off"
    autocapitalize="off"
    spellcheck={false}
    oninput={handleInput}
    onkeydown={handleKey}
/>

{#snippet listView()}
    {@const view = visibleWindow()}
    <ul id="app_list">
        {#each view.items as item, i}
            <li class:selected={i + view.offset === selectedIndex}>
                <span class="item-name">
                    {#each highlightSegments(item.title, item.indices) as seg}
                        {#if seg.matched}<span class="match">{seg.text}</span
                            >{:else}{seg.text}{/if}
                    {/each}
                </span>
                {#if item.tag}
                    <span class="item-tag">{item.tag}</span>
                {/if}
            </li>
        {/each}
    </ul>
{/snippet}

{@render listView()}

<style>
    #app_name {
        position: absolute;
        top: 8px;
        left: 50%;
        transform: translateX(-50%);
        width: 94%;
        height: 30px;
        margin-top: 0%;
        background-color: var(--background);
        border: 1px solid var(--border);
        border-radius: 0.5em;
        color: var(--text);
        padding: 0 10px;
        font-family: "Hack", monospace;
        outline: none;
        box-shadow: none;
    }

    #app_name::placeholder {
        color: var(--text);
        opacity: 0.5;
    }

    #app_list {
        position: absolute;
        top: 40px;
        left: 50%;
        transform: translateX(-50%);
        width: 96%;
        margin: 0;
        padding: 0;
        list-style: none;
        z-index: 10;
    }

    #app_list li {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        background-color: var(--background);
        border: 1px solid var(--border);
        border-radius: 0.5em;
        margin-top: 0.77em;
        padding: 8px 10px;
        color: var(--text);
        font-family: "Hack", monospace;
        transition:
            background-color 0.2s ease,
            color 0.2s ease;
        pointer-events: none; /* disable mouse interaction */
    }

    #app_list li.selected {
        background-color: var(--selected_bg);
        color: var(--selected_text);
    }

    .item-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .item-tag {
        flex-shrink: 0;
        font-size: 0.8em;
        opacity: 0.65;
    }

    .match {
        text-decoration: underline;
        text-underline-offset: 2px;
    }
</style>

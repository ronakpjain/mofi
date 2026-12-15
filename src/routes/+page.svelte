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
    import { SYSTEM_ACTIONS } from "$lib/system";
    import type {
        AppInfo,
        FileEntry,
        FrontendConfig,
        LauncherItem,
    } from "$lib/types";
    import "./global.css";

    /** Number of bordered result pills visible inside the fixed 600x300 window. */
    const VISIBLE_COUNT = 5;

    let appName: string = $state("");
    let apps: AppInfo[] = $state([]);
    let aliases: Record<string, string> = $state({});
    let searches: Record<string, string> = $state({});
    let defaultSearch: string = $state("g");
    let launchHistory: LaunchHistory = $state({});
    let fileResults: FileEntry[] = $state([]);
    let selectedIndex: number = $state(0);
    let inputEl: HTMLInputElement | null = $state(null);

    /** Monotonic counter used to discard out-of-order async file lookup responses. */
    let fileRequestSeq = 0;
    let fileSearchTimer: ReturnType<typeof setTimeout> | null = null;

    /** Loads apps, resolved config/theme colors, and frecency history in parallel. */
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
            fileResults = [];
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
            if (fileSearchTimer) clearTimeout(fileSearchTimer);
            window.removeEventListener("focus", handleWindowFocus);
            for (const unlisten of unlisteners) {
                unlisten();
            }
        };
    });

    function isPathQuery(query: string): boolean {
        return query.startsWith("/") || query.startsWith("~");
    }

    function parseFileSearchQuery(query: string): string | null {
        const leadingTrimmed = query.trimStart();
        if (
            leadingTrimmed.length >= 2 &&
            (leadingTrimmed.startsWith("f ") || leadingTrimmed.startsWith("F "))
        ) {
            return leadingTrimmed.slice(2).trim();
        }
        return null;
    }

    /**
     * Triggers async filesystem lookups when the query enters `/` or `~` path
     * browsing mode (immediate) or `f <query>` Spotlight search mode (120ms debounce).
     */
    function updateFileResults(rawQuery: string): void {
        if (fileSearchTimer) {
            clearTimeout(fileSearchTimer);
            fileSearchTimer = null;
        }

        const query = rawQuery.trim();
        const seq = ++fileRequestSeq;

        if (isPathQuery(query)) {
            void invoke<FileEntry[]>("browse_path", { query }).then(
                (entries) => {
                    if (seq === fileRequestSeq) {
                        fileResults = entries;
                    }
                },
            );
            return;
        }

        const fileQuery = parseFileSearchQuery(rawQuery);
        if (fileQuery !== null) {
            if (!fileQuery) {
                fileResults = [];
                return;
            }
            fileSearchTimer = setTimeout(() => {
                void invoke<FileEntry[]>("search_files", {
                    query: fileQuery,
                }).then((entries) => {
                    if (seq === fileRequestSeq) {
                        fileResults = entries;
                    }
                });
            }, 120);
            return;
        }

        fileResults = [];
    }

    function matchSystemAction(
        query: string,
        title: string,
        keywords: string[],
    ): { score: number; indices: number[] } | null {
        const titleMatch = fuzzyMatch(query, title);
        if (titleMatch) return titleMatch;

        let bestKeywordScore = -Infinity;
        for (const kw of keywords) {
            const m = fuzzyMatch(query, kw);
            if (m && m.score > bestKeywordScore) {
                bestKeywordScore = m.score;
            }
        }
        if (bestKeywordScore > -Infinity) {
            return { score: bestKeywordScore - 40, indices: [] };
        }
        return null;
    }

    /** Returns a compact badge label reflecting the active command/result mode. */
    function activeModeBadge(results: LauncherItem[]): string | null {
        const trimmed = appName.trim();
        if (!trimmed) return null;
        if (isPathQuery(trimmed)) return "~ path";
        if (parseFileSearchQuery(appName) !== null) return "f files";
        if (trimmed.startsWith(":")) return ": sys";
        if (parseShellQuery(trimmed) !== null) return "> cmd";
        if (trimmed.startsWith("=")) return "= calc";

        const top = results[0];
        if (!top) return null;
        if (top.kind === "calc") return top.tag ?? "= calc";
        if (top.kind === "web") return "search";
        if (top.kind === "url") return "url";
        if (top.kind === "system") return ": sys";
        if (top.kind === "alias") return "@ alias";
        if (top.kind === "app") return "app";
        return null;
    }

    /**
     * Builds the ordered launcher result list for the current query.
     *
     * Exclusive prefix modes (`/`, `~`, `f `, `:`, `>`, `$`) return dedicated
     * lists; all other queries combine inline calculator/URL/web-search matches
     * above fuzzy-and-frecency-ranked apps, aliases, and system actions.
     */
    function buildResults(): LauncherItem[] {
        const query = appName.trim();
        const nowSecs = Math.floor(Date.now() / 1000);

        // Path browsing mode (/... or ~/...)
        if (isPathQuery(query)) {
            if (fileResults.length === 0) {
                return [
                    {
                        id: "hint:path",
                        title: "No matching files or folders",
                        kind: "hint",
                        tag: "~ path",
                        indices: [],
                        score: 0,
                    },
                ];
            }
            return fileResults.map((entry) => ({
                id: `file:${entry.path}`,
                title: entry.display_path,
                kind: "file",
                tag: entry.is_dir ? "~ dir" : "~ file",
                indices: [],
                score: 0,
                filePath: entry.path,
                displayPath: entry.display_path,
                isDir: entry.is_dir,
                copyValue: entry.path,
            }));
        }

        // Spotlight file search mode (f <query>)
        const fileSearchQuery = parseFileSearchQuery(appName);
        if (fileSearchQuery !== null) {
            if (!fileSearchQuery) {
                return [
                    {
                        id: "hint:files",
                        title: "Type a filename to search in ~",
                        kind: "hint",
                        tag: "f files",
                        indices: [],
                        score: 0,
                    },
                ];
            }
            if (fileResults.length === 0) {
                return [
                    {
                        id: "hint:files-empty",
                        title: `No files matching "${fileSearchQuery}"`,
                        kind: "hint",
                        tag: "f files",
                        indices: [],
                        score: 0,
                    },
                ];
            }
            return fileResults.map((entry) => ({
                id: `file:${entry.path}`,
                title: entry.display_path,
                kind: "file",
                tag: entry.is_dir ? "~ dir" : "~ file",
                indices: [],
                score: 0,
                filePath: entry.path,
                displayPath: entry.display_path,
                isDir: entry.is_dir,
                copyValue: entry.path,
            }));
        }

        // Explicit system action mode (:...)
        if (query.startsWith(":")) {
            const sub = query.slice(1).trim();
            const sysItems: LauncherItem[] = [];
            for (const action of SYSTEM_ACTIONS) {
                const historyKey = `sys:${action.id}`;
                const boost = frecencyBoost(launchHistory[historyKey], nowSecs);
                if (!sub) {
                    sysItems.push({
                        id: historyKey,
                        title: action.title,
                        kind: "system",
                        tag: ": sys",
                        indices: [],
                        score: boost,
                        systemAction: action.id,
                    });
                    continue;
                }
                const match = matchSystemAction(
                    sub,
                    action.title,
                    action.keywords,
                );
                if (match) {
                    sysItems.push({
                        id: historyKey,
                        title: action.title,
                        kind: "system",
                        tag: ": sys",
                        indices: match.indices,
                        score: match.score + boost,
                        systemAction: action.id,
                    });
                }
            }
            sysItems.sort(
                (a, b) =>
                    b.score - a.score ||
                    a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
            );
            return sysItems;
        }

        // Explicit shell mode (> cmd or $ cmd)
        const shellCmd = parseShellQuery(query);
        if (shellCmd !== null) {
            if (!shellCmd) {
                return [
                    {
                        id: "hint:shell",
                        title: "Type a shell command to run",
                        kind: "hint",
                        tag: "> cmd",
                        indices: [],
                        score: 0,
                    },
                ];
            }
            return [
                {
                    id: `shell:${shellCmd}`,
                    title: shellCmd,
                    kind: "shell",
                    tag: "> cmd",
                    indices: [],
                    score: 100_000,
                    command: shellCmd,
                    copyValue: shellCmd,
                },
            ];
        }

        // Explicit calculator prefix with no expression yet
        if (query === "=") {
            return [
                {
                    id: "hint:calc",
                    title: "Type math, base, or unit conversion (e.g. 72 f to c)",
                    kind: "hint",
                    tag: "= calc",
                    indices: [],
                    score: 0,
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
                tag: `= ${calc.tag}`,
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
                title: webSearch.query,
                kind: "web",
                tag: `search · ${webSearch.prefix}`,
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
                    tag: "app",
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
                    tag: "app",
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
                    tag: "@ alias",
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
                    tag: "@ alias",
                    indices: match.indices,
                    score: match.score + boost,
                    command,
                    copyValue: command,
                });
            }
        }

        // Inline system actions when searching with a non-empty query
        if (query) {
            for (const action of SYSTEM_ACTIONS) {
                const match = matchSystemAction(
                    query,
                    action.title,
                    action.keywords,
                );
                if (match) {
                    const historyKey = `sys:${action.id}`;
                    const boost = frecencyBoost(
                        launchHistory[historyKey],
                        nowSecs,
                    );
                    rankedItems.push({
                        id: historyKey,
                        title: action.title,
                        kind: "system",
                        tag: ": sys",
                        indices: match.indices,
                        score: match.score - 80 + boost,
                        systemAction: action.id,
                    });
                }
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
                tag: `search · ${defaultSearch}`,
                indices: [],
                score: 0,
                url,
                copyValue: url,
            });
        }

        return combined;
    }

    /** Returns the centered 5-item sliding viewport around `selectedIndex`. */
    function visibleWindow(full: LauncherItem[]): {
        items: LauncherItem[];
        offset: number;
    } {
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
        fileResults = [];
        selectedIndex = 0;
        await getCurrentWindow().hide();
    }

    /** Executes the primary action for a selected item (`Enter`). */
    async function executeItem(item: LauncherItem): Promise<void> {
        if (item.kind === "hint") {
            return;
        }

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
            return;
        }

        if (item.kind === "file" && item.filePath) {
            await invoke("open_path", { path: item.filePath, reveal: false });
            await hideWindow();
            return;
        }

        if (item.kind === "system" && item.systemAction) {
            if (item.systemAction === "reload") {
                await refreshData();
                appName = "";
                fileResults = [];
                selectedIndex = 0;
                return;
            }
            await invoke("record_launch", { key: item.id });
            await invoke("run_system_action", { action: item.systemAction });
            await hideWindow();
        }
    }

    /** Executes the secondary action (`Cmd+Enter` / `Option+Enter`): reveal in Finder or copy. */
    async function executeSecondaryAction(item: LauncherItem): Promise<void> {
        if (item.kind === "hint") {
            return;
        }

        const targetPath = item.filePath ?? item.appPath;
        if (targetPath) {
            await invoke("open_path", { path: targetPath, reveal: true });
            await hideWindow();
            return;
        }

        if (item.copyValue) {
            await invoke("copy_to_clipboard", { text: item.copyValue });
            await hideWindow();
        }
    }

    async function copySelected(item: LauncherItem): Promise<void> {
        const value = item.copyValue ?? item.title;
        if (value) {
            await invoke("copy_to_clipboard", { text: value });
            await hideWindow();
        }
    }

    async function launchSelected(secondary = false): Promise<void> {
        const full = buildResults();
        const selected = full[selectedIndex];
        if (selected) {
            if (secondary) {
                await executeSecondaryAction(selected);
            } else {
                await executeItem(selected);
            }
        }
    }

    function handleInput(): void {
        selectedIndex = 0;
        updateFileResults(appName);
    }

    function handleKey(event: KeyboardEvent): void {
        const results = buildResults();

        if (event.metaKey && !event.ctrlKey && !event.altKey) {
            if (event.key.toLowerCase() === "c") {
                const hasSelection =
                    inputEl !== null &&
                    inputEl.selectionStart !== inputEl.selectionEnd;
                if (!hasSelection && results[selectedIndex]) {
                    event.preventDefault();
                    void copySelected(results[selectedIndex]);
                    return;
                }
            }
        }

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
            if (event.key === "u") {
                event.preventDefault();
                appName = "";
                selectedIndex = 0;
                updateFileResults("");
                return;
            }
        }

        switch (event.key) {
            case "Tab": {
                event.preventDefault();
                const selected = results[selectedIndex];
                if (
                    !event.shiftKey &&
                    isPathQuery(appName.trim()) &&
                    selected?.kind === "file" &&
                    selected.isDir &&
                    selected.displayPath
                ) {
                    appName = selected.displayPath;
                    selectedIndex = 0;
                    updateFileResults(appName);
                } else {
                    moveSelection(event.shiftKey ? -1 : 1, results.length);
                }
                break;
            }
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
                void launchSelected(event.metaKey || event.altKey);
                break;
            case "Escape":
                event.preventDefault();
                void hideWindow();
                break;
        }
    }
</script>

{#snippet launcherView()}
    {@const full = buildResults()}
    {@const badge = activeModeBadge(full)}
    {@const view = visibleWindow(full)}
    <!-- svelte-ignore a11y_autofocus -->
    <input
        bind:this={inputEl}
        type="text"
        id="app_name"
        bind:value={appName}
        placeholder="apps · = calc · ~ path · f files · : sys · > cmd · g search"
        autofocus
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck={false}
        oninput={handleInput}
        onkeydown={handleKey}
    />

    {#if badge}
        <span class="mode-badge">{badge}</span>
    {/if}

    <ul id="app_list">
        {#each view.items as item, i}
            <li
                class:selected={item.kind !== "hint" &&
                    i + view.offset === selectedIndex}
                class:hint={item.kind === "hint"}
            >
                <span class="item-name">
                    {#each highlightSegments(item.title, item.indices) as seg}
                        {#if seg.matched}<span class="match">{seg.text}</span
                            >{:else}{seg.text}{/if}
                    {/each}
                </span>
                {#if item.tag}
                    <span class="item-tag" data-kind={item.kind}>{item.tag}</span>
                {/if}
            </li>
        {/each}
    </ul>
{/snippet}

{@render launcherView()}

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
        opacity: 0.45;
        font-size: 0.88em;
    }

    .mode-badge {
        position: absolute;
        top: 15px;
        right: 16px;
        padding: 2px 6px;
        border: 1px solid var(--border);
        border-radius: 0.35em;
        background-color: var(--background);
        color: var(--text);
        font-family: "Hack", monospace;
        font-size: 0.72em;
        line-height: 1.2;
        opacity: 0.85;
        pointer-events: none;
        z-index: 20;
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

    #app_list li.hint {
        opacity: 0.7;
    }

    .item-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .item-tag {
        flex-shrink: 0;
        padding: 1px 6px;
        border: 1px solid currentColor;
        border-radius: 0.35em;
        font-size: 0.74em;
        line-height: 1.2;
        letter-spacing: 0.02em;
        opacity: 0.78;
    }

    .item-tag[data-kind="app"] {
        border-style: dashed;
        opacity: 0.55;
    }

    .item-tag[data-kind="calc"],
    .item-tag[data-kind="system"],
    .item-tag[data-kind="web"],
    .item-tag[data-kind="shell"] {
        opacity: 0.92;
    }

    .match {
        text-decoration: underline;
        text-underline-offset: 2px;
    }
</style>

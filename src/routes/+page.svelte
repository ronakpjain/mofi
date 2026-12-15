<script lang="ts">
    import { invoke } from "@tauri-apps/api/core";
    import { listen, type UnlistenFn } from "@tauri-apps/api/event";
    import { getCurrentWindow } from "@tauri-apps/api/window";
    import { onMount } from "svelte";
    import {
        frecencyBoost,
        fuzzyMatch,
        highlightSegments,
        type LaunchHistory,
    } from "$lib/search";
    import "./global.css";

    interface AppInfo {
        name: string;
        path: string;
    }

    interface RankedApp {
        app: AppInfo;
        score: number;
        indices: number[];
    }

    interface ColorConfig {
        background: string;
        border: string;
        text: string;
        selected_bg: string;
        selected_text: string;
    }

    const VISIBLE_COUNT = 5;

    let appName: string = $state("");
    let apps: AppInfo[] = $state([]);
    let launchHistory: LaunchHistory = $state({});
    let selectedIndex: number = $state(0);
    let inputEl: HTMLInputElement | null = $state(null);

    async function refreshData(): Promise<void> {
        const [loadedApps, colors, history] = await Promise.all([
            invoke<AppInfo[]>("list_apps"),
            invoke<ColorConfig>("load_color_config"),
            invoke<LaunchHistory>("get_launch_history"),
        ]);

        apps = loadedApps;
        launchHistory = history;
        for (const [key, value] of Object.entries(colors)) {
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

    function filteredApps(): RankedApp[] {
        const query = appName.trim();
        const nowSecs = Math.floor(Date.now() / 1000);
        const ranked: RankedApp[] = [];

        for (const app of apps) {
            const historyKey = `app:${app.name.toLowerCase()}`;
            const boost = frecencyBoost(launchHistory[historyKey], nowSecs);

            if (!query) {
                ranked.push({ app, score: boost, indices: [] });
                continue;
            }

            const match = fuzzyMatch(query, app.name);
            if (match) {
                ranked.push({
                    app,
                    score: match.score + boost,
                    indices: match.indices,
                });
            }
        }

        ranked.sort(
            (a, b) =>
                b.score - a.score ||
                a.app.name
                    .toLowerCase()
                    .localeCompare(b.app.name.toLowerCase()),
        );
        return ranked;
    }

    function visibleWindow(): { items: RankedApp[]; offset: number } {
        const full = filteredApps();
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

    async function launchSelected(): Promise<void> {
        const full = filteredApps();
        const selected = full[selectedIndex];
        if (selected) {
            await invoke("launch_app", {
                appPath: selected.app.path,
                appName: selected.app.name,
            });
            await hideWindow();
        }
    }

    function handleInput(): void {
        selectedIndex = 0;
    }

    function handleKey(event: KeyboardEvent): void {
        const results = filteredApps();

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
        {#each view.items as entry, i}
            <li class:selected={i + view.offset === selectedIndex}>
                <span class="item-name">
                    {#each highlightSegments(entry.app.name, entry.indices) as seg}
                        {#if seg.matched}<span class="match">{seg.text}</span
                            >{:else}{seg.text}{/if}
                    {/each}
                </span>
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

    .match {
        text-decoration: underline;
        text-underline-offset: 2px;
    }
</style>

<script lang="ts">
    import { invoke } from "@tauri-apps/api/core";
    import { listen, type UnlistenFn } from "@tauri-apps/api/event";
    import { getCurrentWindow } from "@tauri-apps/api/window";
    import { onMount } from "svelte";
    import {
        aliasTargetTag,
        parseAliasAction,
        parseAliasTarget,
    } from "$lib/alias";
    import { evaluateQuery } from "$lib/calculator";
    import {
        classifyIntent,
        extractAppQuery,
        extractFileIntent,
        extractSearchIntent,
        extractShellCommand,
        extractUrlTarget,
        rankSystemActions,
    } from "$lib/intent/classifier";
    import type { Intent } from "$lib/intent/features";
    import {
        frecencyBoost,
        fuzzyMatch,
        highlightSegments,
        type LaunchHistory,
    } from "$lib/search";
    import type {
        AppInfo,
        FileEntry,
        FrontendConfig,
        LauncherItem,
    } from "$lib/types";
    import "./global.css";

    /** Number of bordered result pills visible inside the fixed 600x300 window. */
    const VISIBLE_COUNT = 5;

    const MODE_LABELS: Record<Intent, string> = {
        app: "app",
        calc: "calc",
        system: "sys",
        file: "file",
        search: "search",
        shell: "cmd",
        url: "url",
    };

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
    let lastFileKey = "";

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
            lastFileKey = "";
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

    /** Computes live context features and runs the trained intent classifier. */
    function analyzeQuery(rawQuery: string) {
        const trimmed = rawQuery.trim();
        const calc = evaluateQuery(trimmed);
        const urlTarget = extractUrlTarget(trimmed);
        const appQuery = extractAppQuery(trimmed);

        let bestAppScore = 0;
        if (appQuery) {
            for (const app of apps) {
                const m = fuzzyMatch(appQuery, app.name);
                if (m && m.score > bestAppScore) bestAppScore = m.score;
            }
            for (const aliasName of Object.keys(aliases)) {
                const m = fuzzyMatch(appQuery, aliasName);
                if (m && m.score > bestAppScore) bestAppScore = m.score;
            }
        }

        const sysMatches = trimmed ? rankSystemActions(trimmed) : [];
        const prediction = trimmed
            ? classifyIntent(rawQuery, {
                  calcValid: calc !== null,
                  directUrl: urlTarget !== null,
                  appMatchScore: bestAppScore,
                  sysMatchScore: sysMatches[0]?.score ?? 0,
              })
            : null;

        return { trimmed, calc, urlTarget, appQuery, sysMatches, prediction };
    }

    /**
     * Triggers async filesystem browsing or Spotlight search whenever the intent
     * classifier predicts `file` (or the user types a direct `/` / `~` path).
     */
    function updateFileResults(rawQuery: string): void {
        if (fileSearchTimer) {
            clearTimeout(fileSearchTimer);
            fileSearchTimer = null;
        }

        const { trimmed, prediction } = analyzeQuery(rawQuery);
        if (!trimmed || !prediction) {
            fileResults = [];
            lastFileKey = "";
            return;
        }

        const isDirectPath = trimmed.startsWith("/") || trimmed.startsWith("~");
        if (!isDirectPath && prediction.intent !== "file") {
            fileResults = [];
            lastFileKey = "";
            return;
        }

        const target = extractFileIntent(rawQuery);
        if (!target) {
            fileResults = [];
            lastFileKey = "";
            return;
        }

        const key = `${target.mode}:${target.mode === "path" ? target.path : target.query}`;
        if (key === lastFileKey) return;
        lastFileKey = key;

        const seq = ++fileRequestSeq;
        if (target.mode === "path") {
            void invoke<FileEntry[]>("browse_path", {
                query: target.path,
            }).then((entries) => {
                if (seq === fileRequestSeq) {
                    fileResults = entries;
                }
            });
            return;
        }

        if (!target.query) {
            fileResults = [];
            return;
        }

        fileSearchTimer = setTimeout(() => {
            void invoke<FileEntry[]>("search_files", {
                query: target.query,
            }).then((entries) => {
                if (seq === fileRequestSeq) {
                    fileResults = entries;
                }
            });
        }, 120);
    }

    /** Builds a LauncherItem for a standalone `[aliases]` entry with typed target metadata. */
    function makeAliasItem(
        aliasName: string,
        rawTarget: string,
        score: number,
        indices: number[],
    ): LauncherItem {
        const target = parseAliasTarget(rawTarget);
        const copyValue =
            target.kind === "url"
                ? target.url
                : target.kind === "file"
                  ? target.path
                  : target.kind === "copy"
                    ? target.text
                    : target.kind === "app"
                      ? target.app
                      : target.kind === "shell"
                        ? target.command
                        : rawTarget;

        return {
            id: `alias:${aliasName.toLowerCase()}`,
            title: aliasName,
            kind: "alias",
            tag: aliasTargetTag(rawTarget),
            indices,
            score,
            command: rawTarget,
            filePath: target.kind === "file" ? target.path : undefined,
            url: target.kind === "url" ? target.url : undefined,
            copyValue,
        };
    }

    /**
     * Builds the unified, classifier-ranked launcher result list for the current query.
     *
     * Instead of requiring separate mode prefixes, the trained intent classifier
     * scores every intent (`app`, `calc`, `system`, `file`, `search`, `shell`, `url`)
     * and elevates the winning intent's results to the top while keeping secondary
     * relevant matches accessible underneath.
     */
    function buildResults(): {
        items: LauncherItem[];
        badge: string | null;
    } {
        const nowSecs = Math.floor(Date.now() / 1000);
        const { trimmed, calc, urlTarget, appQuery, sysMatches, prediction } =
            analyzeQuery(appName);

        // Inline alias management ("alias name = cmd", "add alias ...", "remove alias ...")
        const aliasAction = parseAliasAction(appName);
        if (aliasAction) {
            if (aliasAction.action === "add") {
                const exists = Object.keys(aliases).some(
                    (k) => k.toLowerCase() === aliasAction.name.toLowerCase(),
                );
                const verb = exists ? "Update" : "Add";
                return {
                    items: [
                        {
                            id: `alias_save:${aliasAction.name.toLowerCase()}`,
                            title: `${verb} ${aliasAction.name} = ${aliasAction.command}`,
                            kind: "alias_save",
                            tag: aliasTargetTag(aliasAction.command),
                            indices: [],
                            score: 100_000,
                            aliasName: aliasAction.name,
                            command: aliasAction.command,
                            copyValue: `${aliasAction.name} = "${aliasAction.command}"`,
                        },
                    ],
                    badge: "alias",
                };
            }

            if (aliasAction.action === "add_hint") {
                const title = aliasAction.name
                    ? `${aliasAction.name} = command`
                    : "alias name = command";
                return {
                    items: [
                        {
                            id: "hint:alias",
                            title,
                            kind: "hint",
                            tag: "alias",
                            indices: [],
                            score: 0,
                        },
                    ],
                    badge: "alias",
                };
            }

            // Remove alias mode: list matching configured aliases
            const removeItems: LauncherItem[] = [];
            for (const [name, command] of Object.entries(aliases)) {
                if (!aliasAction.query) {
                    removeItems.push({
                        id: `alias_delete:${name.toLowerCase()}`,
                        title: `Remove ${name}`,
                        kind: "alias_delete",
                        tag: "alias",
                        indices: [],
                        score: 0,
                        aliasName: name,
                        command,
                        copyValue: command,
                    });
                    continue;
                }
                const match = fuzzyMatch(aliasAction.query, name);
                if (match) {
                    removeItems.push({
                        id: `alias_delete:${name.toLowerCase()}`,
                        title: `Remove ${name}`,
                        kind: "alias_delete",
                        tag: "alias",
                        indices: match.indices.map((i) => i + 7),
                        score: match.score,
                        aliasName: name,
                        command,
                        copyValue: command,
                    });
                }
            }

            removeItems.sort(
                (a, b) =>
                    b.score - a.score ||
                    a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
            );

            if (removeItems.length === 0) {
                return {
                    items: [
                        {
                            id: "hint:alias-remove-empty",
                            title: "no matching aliases",
                            kind: "hint",
                            tag: "alias",
                            indices: [],
                            score: 0,
                        },
                    ],
                    badge: "alias",
                };
            }

            return { items: removeItems, badge: "alias" };
        }

        // Empty query: show apps and standalone aliases ranked by frecency
        if (!trimmed || !prediction) {
            const installedNames = new Set<string>();
            const idleItems: LauncherItem[] = [];

            for (const app of apps) {
                const lower = app.name.toLowerCase();
                installedNames.add(lower);
                const key = `app:${lower}`;
                idleItems.push({
                    id: key,
                    title: app.name,
                    kind: "app",
                    tag: "app",
                    indices: [],
                    score: frecencyBoost(launchHistory[key], nowSecs),
                    appPath: app.path,
                    copyValue: app.path,
                });
            }

            for (const [aliasName, command] of Object.entries(aliases)) {
                const lower = aliasName.toLowerCase();
                if (installedNames.has(lower)) continue;
                const key = `alias:${lower}`;
                idleItems.push(
                    makeAliasItem(
                        aliasName,
                        command,
                        frecencyBoost(launchHistory[key], nowSecs),
                        [],
                    ),
                );
            }

            idleItems.sort(
                (a, b) =>
                    b.score - a.score ||
                    a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
            );

            return { items: idleItems, badge: null };
        }

        const { intent, scores } = prediction;
        const boostFor = (kind: Intent) =>
            (intent === kind ? 2000 : 0) + scores[kind] * 900;

        const items: LauncherItem[] = [];

        // 1. Calculator / unit / base conversion
        if (calc) {
            items.push({
                id: `calc:${trimmed}`,
                title: calc.display,
                kind: "calc",
                tag: calc.tag,
                indices: [],
                score: 1200 + boostFor("calc"),
                copyValue: calc.copyValue,
            });
        }

        // 2. Direct or conversational URL
        if (urlTarget) {
            items.push({
                id: `url:${urlTarget}`,
                title: urlTarget,
                kind: "url",
                tag: "url",
                indices: [],
                score: 1100 + boostFor("url"),
                url: urlTarget,
                copyValue: urlTarget,
            });
        }

        // 3. Shell command
        if (intent === "shell" || scores.shell >= 0.4) {
            const cmd = extractShellCommand(appName);
            if (cmd) {
                items.push({
                    id: `shell:${cmd}`,
                    title: cmd,
                    kind: "shell",
                    tag: "cmd",
                    indices: [],
                    score: 1050 + boostFor("shell"),
                    command: cmd,
                    copyValue: cmd,
                });
            }
        }

        // 4. Files & folder browsing
        const isDirectPath = trimmed.startsWith("/") || trimmed.startsWith("~");
        if (isDirectPath || intent === "file") {
            const baseFileScore = 1000 + boostFor("file");
            fileResults.forEach((entry, idx) => {
                items.push({
                    id: `file:${entry.path}`,
                    title: entry.display_path,
                    kind: "file",
                    tag: entry.is_dir ? "dir" : "file",
                    indices: [],
                    score: baseFileScore - idx * 5,
                    filePath: entry.path,
                    displayPath: entry.display_path,
                    isDir: entry.is_dir,
                    copyValue: entry.path,
                });
            });
        }

        // 5. Built-in system actions
        if (intent === "system" || sysMatches.length > 0) {
            const sysBoost = boostFor("system");
            for (const match of sysMatches) {
                const key = `sys:${match.action.id}`;
                const freq = frecencyBoost(launchHistory[key], nowSecs);
                items.push({
                    id: key,
                    title: match.action.title,
                    kind: "system",
                    tag: "sys",
                    indices: match.indices,
                    score: match.score + freq + sysBoost,
                    systemAction: match.action.id,
                });
            }
        }

        // 6. Installed applications & standalone aliases
        if (!isDirectPath) {
            const installedNames = new Set<string>();
            const appBoost = boostFor("app");

            for (const app of apps) {
                const lower = app.name.toLowerCase();
                installedNames.add(lower);
                const match = fuzzyMatch(appQuery, app.name);
                if (match) {
                    const key = `app:${lower}`;
                    const freq = frecencyBoost(launchHistory[key], nowSecs);
                    items.push({
                        id: key,
                        title: app.name,
                        kind: "app",
                        tag: "app",
                        indices: match.indices,
                        score: match.score + freq + appBoost,
                        appPath: app.path,
                        copyValue: app.path,
                    });
                }
            }

            for (const [aliasName, command] of Object.entries(aliases)) {
                const lower = aliasName.toLowerCase();
                if (installedNames.has(lower)) continue;
                const match = fuzzyMatch(appQuery, aliasName);
                if (match) {
                    const key = `alias:${lower}`;
                    const freq = frecencyBoost(launchHistory[key], nowSecs);
                    items.push(
                        makeAliasItem(
                            aliasName,
                            command,
                            match.score + freq + appBoost,
                            match.indices,
                        ),
                    );
                }
            }
        }

        // 7. Web search / translation
        if (
            intent === "search" ||
            scores.search >= 0.3 ||
            (items.length === 0 && !isDirectPath)
        ) {
            const web = extractSearchIntent(trimmed, searches, defaultSearch);
            if (web) {
                const tag =
                    web.engine === defaultSearch
                        ? "search"
                        : `search:${web.engine}`;
                items.push({
                    id: `web:${web.engine}:${web.query}`,
                    title: web.query,
                    kind: "web",
                    tag,
                    indices: [],
                    score: 1050 + boostFor("search"),
                    url: web.url,
                    copyValue: web.url,
                });
            }
        }

        items.sort(
            (a, b) =>
                b.score - a.score ||
                a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
        );

        // Compact non-executable hint when a bare symbol or empty file lookup has no rows
        if (items.length === 0) {
            const hintText =
                trimmed === "="
                    ? "math, base, or unit (72 f to c)"
                    : trimmed === ">" || trimmed === "$"
                      ? "run shell command"
                      : isDirectPath
                        ? "no matching paths"
                        : "no files found";
            items.push({
                id: `hint:${intent}`,
                title: hintText,
                kind: "hint",
                tag: MODE_LABELS[intent],
                indices: [],
                score: 0,
            });
        }

        const top = items[0];
        const badge =
            top?.kind === "calc"
                ? (top.tag ?? "calc")
                : MODE_LABELS[intent];

        return { items, badge };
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
        lastFileKey = "";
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

        if (item.kind === "alias_save" && item.aliasName && item.command) {
            await invoke("save_alias", {
                name: item.aliasName,
                command: item.command,
            });
            await refreshData();
            appName = "";
            fileResults = [];
            lastFileKey = "";
            selectedIndex = 0;
            return;
        }

        if (item.kind === "alias_delete" && item.aliasName) {
            await invoke("delete_alias", { name: item.aliasName });
            await refreshData();
            appName = "";
            fileResults = [];
            lastFileKey = "";
            selectedIndex = 0;
            return;
        }

        if (item.kind === "alias" && item.command) {
            const target = parseAliasTarget(item.command);
            if (target.kind === "url") {
                await invoke("record_launch", { key: item.id });
                await invoke("open_url", { url: target.url });
                await hideWindow();
                return;
            }
            if (target.kind === "app") {
                await invoke("record_launch", { key: item.id });
                await invoke("launch_app_target", { target: target.app });
                await hideWindow();
                return;
            }
            if (target.kind === "file") {
                await invoke("record_launch", { key: item.id });
                await invoke("open_path", {
                    path: target.path,
                    reveal: false,
                });
                await hideWindow();
                return;
            }
            if (target.kind === "system") {
                if (target.action === "reload") {
                    await refreshData();
                    appName = "";
                    fileResults = [];
                    lastFileKey = "";
                    selectedIndex = 0;
                    return;
                }
                await invoke("record_launch", { key: item.id });
                await invoke("run_system_action", { action: target.action });
                await hideWindow();
                return;
            }
            if (target.kind === "copy") {
                await invoke("record_launch", { key: item.id });
                await invoke("copy_to_clipboard", { text: target.text });
                await hideWindow();
                return;
            }
            if (target.kind === "search") {
                const web = extractSearchIntent(
                    target.query,
                    searches,
                    defaultSearch,
                );
                if (web) {
                    await invoke("record_launch", { key: item.id });
                    await invoke("open_url", { url: web.url });
                    await hideWindow();
                }
                return;
            }
            await invoke("run_shell_command", {
                command: target.command,
                historyKey: item.id,
            });
            await hideWindow();
            return;
        }

        if (item.kind === "shell" && item.command) {
            await invoke("run_shell_command", {
                command: item.command,
                historyKey: null,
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
                lastFileKey = "";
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
        if (item.kind === "hint") return;
        const value = item.copyValue ?? item.title;
        if (value) {
            await invoke("copy_to_clipboard", { text: value });
            await hideWindow();
        }
    }

    async function launchSelected(secondary = false): Promise<void> {
        const { items } = buildResults();
        const selected = items[selectedIndex];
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
        const { items: results } = buildResults();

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
    {@const { items: full, badge } = buildResults()}
    {@const view = visibleWindow(full)}
    <!-- svelte-ignore a11y_autofocus -->
    <input
        bind:this={inputEl}
        type="text"
        id="app_name"
        class:has-badge={badge !== null}
        bind:value={appName}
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
        box-sizing: border-box;
        width: 96%;
        height: 32px;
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

    #app_name.has-badge {
        padding-right: 76px;
    }

    #app_name::placeholder {
        color: var(--text);
        opacity: 0.5;
    }

    .mode-badge {
        position: absolute;
        top: 15px;
        right: 20px;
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
        min-width: 0;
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

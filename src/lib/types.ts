/** Installed macOS `.app` bundle metadata returned by `list_apps`. */
export interface AppInfo {
    /** Display name without the trailing `.app` extension. */
    name: string;
    /** Full filesystem path to the `.app` bundle. */
    path: string;
}

/** Filesystem item returned by `browse_path` or `search_files`. */
export interface FileEntry {
    /** Final path component (file or directory name). */
    name: string;
    /** Absolute path on disk. */
    path: string;
    /** Compact display path with `$HOME` collapsed to `~` (trailing `/` for dirs). */
    display_path: string;
    /** True when the entry is a directory. */
    is_dir: boolean;
}

/** Theme color hex strings injected as CSS variables (`--<key>`). */
export interface ColorConfig {
    background: string;
    border: string;
    text: string;
    selected_bg: string;
    selected_text: string;
}

/** Resolved configuration payload returned by the `load_config` Tauri command. */
export interface FrontendConfig {
    colors: ColorConfig;
    /** Configured shell command aliases (`name -> command`). */
    aliases: Record<string, string>;
    /** Built-in search engines merged with user `[searches]` overrides. */
    searches: Record<string, string>;
    /** Key inside `searches` used for fallback web searches. */
    default_search: string;
}

/** Discriminator for items rendered in the unified launcher results list. */
export type LauncherItemKind =
    | "app"
    | "alias"
    | "alias_save"
    | "alias_delete"
    | "calc"
    | "shell"
    | "url"
    | "web"
    | "file"
    | "system"
    | "hint";

/** Unified display and execution model for every selectable row in mofi. */
export interface LauncherItem {
    /** Unique identifier (also used as the frecency history key where applicable). */
    id: string;
    /** Primary text shown on the left side of the row. */
    title: string;
    /** Result category determining how `Enter` and secondary shortcuts act on it. */
    kind: LauncherItemKind;
    /** Optional right-aligned subtle badge (omitted for normal apps). */
    tag?: string;
    /** Character indices inside `title` highlighted for fuzzy query matches. */
    indices: number[];
    /** Combined match + frecency score used to sort results descending. */
    score: number;
    /** Bundle path for `app` items. */
    appPath?: string;
    /** Absolute path for `file` items. */
    filePath?: string;
    /** Compact `~`-shortened path used for `Tab` directory completion. */
    displayPath?: string;
    /** Whether a `file` item is a directory eligible for `Tab` completion. */
    isDir?: boolean;
    /** Shell command executed for `alias`, `alias_save`, and `shell` items. */
    command?: string;
    /** Target alias name for `alias_save` and `alias_delete` items. */
    aliasName?: string;
    /** Target `http(s)` URL opened for `url` and `web` items. */
    url?: string;
    /** Backend action identifier for `system` items. */
    systemAction?: string;
    /** Value written to the clipboard on `Cmd+C` (or `Enter` for `calc`). */
    copyValue?: string;
}

export interface AppInfo {
    name: string;
    path: string;
}

export interface FileEntry {
    name: string;
    path: string;
    display_path: string;
    is_dir: boolean;
}

export interface ColorConfig {
    background: string;
    border: string;
    text: string;
    selected_bg: string;
    selected_text: string;
}

export interface FrontendConfig {
    colors: ColorConfig;
    aliases: Record<string, string>;
    searches: Record<string, string>;
    default_search: string;
}

export type LauncherItemKind =
    | "app"
    | "alias"
    | "calc"
    | "shell"
    | "url"
    | "web"
    | "file"
    | "system";

export interface LauncherItem {
    id: string;
    title: string;
    kind: LauncherItemKind;
    tag?: string;
    indices: number[];
    score: number;
    appPath?: string;
    filePath?: string;
    displayPath?: string;
    isDir?: boolean;
    command?: string;
    url?: string;
    systemAction?: string;
    copyValue?: string;
}

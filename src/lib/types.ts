export interface AppInfo {
    name: string;
    path: string;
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

export type LauncherItemKind = "app" | "alias" | "calc" | "shell" | "url" | "web";

export interface LauncherItem {
    id: string;
    title: string;
    kind: LauncherItemKind;
    tag?: string;
    indices: number[];
    score: number;
    appPath?: string;
    command?: string;
    url?: string;
    copyValue?: string;
}

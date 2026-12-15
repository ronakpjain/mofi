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

export type LauncherItemKind = "app" | "calc";

export interface LauncherItem {
    id: string;
    title: string;
    kind: LauncherItemKind;
    tag?: string;
    indices: number[];
    score: number;
    appPath?: string;
    copyValue?: string;
}

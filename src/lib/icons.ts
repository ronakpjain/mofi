/**
 * Minimal 16x16 monochrome stroke icon paths (Feather/Lucide geometry) rendered
 * inline with `stroke="currentColor"` so icons automatically follow any mofi theme.
 */

import type { LauncherItem } from "./types";

export type IconName =
    | "search"
    | "app"
    | "calc"
    | "folder"
    | "file"
    | "terminal"
    | "globe"
    | "bolt"
    | "lock"
    | "moon"
    | "sun"
    | "sliders"
    | "refresh"
    | "power";

/** SVG inner markup (stroke-only, viewBox 0 0 16 16) for each launcher icon. */
export const ICON_PATHS: Record<IconName, string> = {
    search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>',
    app: '<rect x="2.25" y="2.25" width="4.5" height="4.5" rx="1"/><rect x="9.25" y="2.25" width="4.5" height="4.5" rx="1"/><rect x="2.25" y="9.25" width="4.5" height="4.5" rx="1"/><rect x="9.25" y="9.25" width="4.5" height="4.5" rx="1"/>',
    calc: '<rect x="2.5" y="1.75" width="11" height="12.5" rx="1.75"/><path d="M5.25 5h5.5M5.25 8.5h1.5M9.25 8.5h1.5M5.25 11.25h1.5M9.25 11.25h1.5"/>',
    folder: '<path d="M2 4.25A1.25 1.25 0 0 1 3.25 3h3l1.4 1.6h5.1A1.25 1.25 0 0 1 14 5.85v6.4a1.25 1.25 0 0 1-1.25 1.25h-9.5A1.25 1.25 0 0 1 2 12.25z"/>',
    file: '<path d="M4 2h5.25L12.5 5.25V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M9 2v3.5h3.5"/>',
    terminal: '<path d="M2.5 4.5L6.5 8l-4 3.5M8.25 11.5h5.25"/>',
    globe: '<circle cx="8" cy="8" r="5.75"/><path d="M2.5 8h11M8 2.25c1.7 1.6 2.5 3.6 2.5 5.75s-.8 4.15-2.5 5.75c-1.7-1.6-2.5-3.6-2.5-5.75s.8-4.15 2.5-5.75z"/>',
    bolt: '<path d="M9 1.75L3.25 9h4.25L6.75 14.25 12.75 7H8.5z"/>',
    lock: '<rect x="3.25" y="7" width="9.5" height="6.75" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
    moon: '<path d="M12.75 9.75A5 5 0 1 1 6.25 3.25a4 4 0 0 0 6.5 6.5z"/>',
    sun: '<circle cx="8" cy="8" r="2.75"/><path d="M8 2v1.25M8 12.75V14M2 8h1.25M12.75 8H14M3.75 3.75l.9.9M11.35 11.35l.9.9M12.25 3.75l-.9.9M4.65 11.35l-.9.9"/>',
    sliders: '<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/><circle cx="6.5" cy="11.5" r="1.25"/>',
    refresh: '<path d="M13 8a5 5 0 1 1-1.45-3.55L13 6"/><path d="M13 2.5V6H9.5"/>',
    power: '<path d="M8 2.25v5.25M4.75 4.4a5.25 5.25 0 1 0 6.5 0"/>',
};

/** Selects the semantic icon for a launcher result row. */
export function iconForItem(item: LauncherItem): IconName {
    switch (item.kind) {
        case "app":
            return "app";
        case "calc":
            return "calc";
        case "file":
            return item.isDir ? "folder" : "file";
        case "shell":
            return "terminal";
        case "url":
            return "globe";
        case "web":
            return "search";
        case "alias":
        case "alias_save":
        case "alias_delete":
            return "bolt";
        case "system":
            switch (item.systemAction) {
                case "lock":
                    return "lock";
                case "sleep":
                    return "moon";
                case "dark-mode":
                    return "sun";
                case "open-config":
                    return "sliders";
                case "reload":
                    return "refresh";
                case "quit":
                    return "power";
                default:
                    return "sliders";
            }
        case "hint":
            return "search";
    }
}

/** Selects the prompt icon displayed inside the search bar for the active badge. */
export function iconForBadge(badge: string | null): IconName {
    if (!badge) return "search";
    if (badge === "app") return "app";
    if (badge === "calc" || badge === "unit" || badge === "base") return "calc";
    if (badge === "file") return "folder";
    if (badge === "cmd") return "terminal";
    if (badge === "url") return "globe";
    if (badge === "sys") return "sliders";
    if (badge === "alias") return "bolt";
    return "search";
}

/** Definition of a built-in macOS system action surfaced via `:` or inline search. */
export interface SystemActionDef {
    /** Identifier handled by `run_system_action` on the Rust backend (or `"reload"` in the UI). */
    id: string;
    /** Human-readable label shown in the launcher list. */
    title: string;
    /** Additional search terms matched alongside `title`. */
    keywords: string[];
}

/** Built-in non-destructive system and launcher control actions. */
export const SYSTEM_ACTIONS: SystemActionDef[] = [
    {
        id: "lock",
        title: "Lock Screen",
        keywords: ["lock", "screen", "display"],
    },
    {
        id: "sleep",
        title: "Sleep",
        keywords: ["sleep", "suspend"],
    },
    {
        id: "dark-mode",
        title: "Toggle Dark Mode",
        keywords: ["dark", "light", "theme", "appearance"],
    },
    {
        id: "open-config",
        title: "Open Config",
        keywords: ["config", "settings", "toml", "mofi.toml", "colors"],
    },
    {
        id: "reload",
        title: "Reload Config & Apps",
        keywords: ["reload", "refresh"],
    },
    {
        id: "quit",
        title: "Quit mofi",
        keywords: ["quit", "exit"],
    },
];

export interface SystemActionDef {
    id: string;
    title: string;
    keywords: string[];
}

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

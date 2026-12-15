import { describe, expect, test } from "bun:test";
import { evaluateQuery } from "$lib/calculator";
import { parseDirectUrl } from "$lib/queries";
import { fuzzyMatch } from "$lib/search";
import {
    classifyIntent,
    extractAppQuery,
    extractFileIntent,
    extractSearchIntent,
    extractShellCommand,
    extractUrlTarget,
    rankSystemActions,
} from "./classifier";

const MOCK_APPS = [
    "Spotify",
    "Visual Studio Code",
    "Safari",
    "Slack",
    "Ghostty",
    "Activity Monitor",
    "System Settings",
];

const MOCK_SEARCHES = {
    g: "https://www.google.com/search?q={query}",
    gh: "https://github.com/search?q={query}",
    yt: "https://www.youtube.com/results?search_query={query}",
    tr: "https://translate.google.com/?sl=auto&tl=en&text={query}&op=translate",
};

function predictFor(query: string) {
    const appQuery = extractAppQuery(query);
    let bestApp = 0;
    for (const app of MOCK_APPS) {
        const m = fuzzyMatch(appQuery, app);
        if (m && m.score > bestApp) bestApp = m.score;
    }
    const sysMatches = rankSystemActions(query);
    return classifyIntent(query, {
        calcValid: evaluateQuery(query) !== null,
        directUrl: extractUrlTarget(query) !== null,
        appMatchScore: bestApp,
        sysMatchScore: sysMatches[0]?.score ?? 0,
    });
}

describe("classifyIntent (natural language without prefixes)", () => {
    test("classifies app queries", () => {
        expect(predictFor("spotify").intent).toBe("app");
        expect(predictFor("vsc").intent).toBe("app");
        expect(predictFor("open slack").intent).toBe("app");
        expect(predictFor("launch ghostty").intent).toBe("app");
    });

    test("classifies math and unit conversions", () => {
        expect(predictFor("24 * 17").intent).toBe("calc");
        expect(predictFor("convert 98.6 f to c").intent).toBe("calc");
        expect(predictFor("what is 25% of 400?").intent).toBe("calc");
        expect(predictFor("how many km in 10 miles").intent).toBe("calc");
        expect(predictFor("255 to hex").intent).toBe("calc");
    });

    test("classifies system actions in plain English", () => {
        expect(predictFor("turn on dark mode").intent).toBe("system");
        expect(predictFor("lock my screen").intent).toBe("system");
        expect(predictFor("put mac to sleep").intent).toBe("system");
        expect(predictFor("edit mofi config").intent).toBe("system");
        expect(predictFor("reload apps").intent).toBe("system");
        expect(predictFor("quit mofi").intent).toBe("system");
    });

    test("classifies file & folder queries in plain English", () => {
        expect(predictFor("open downloads folder").intent).toBe("file");
        expect(predictFor("find resume.pdf").intent).toBe("file");
        expect(predictFor("locate quarterly report").intent).toBe("file");
        expect(predictFor("~/Projects/").intent).toBe("file");
    });

    test("classifies web searches and translations in plain English", () => {
        expect(predictFor("how to invert a binary tree").intent).toBe("search");
        expect(predictFor("translate guten tag to english").intent).toBe(
            "search",
        );
        expect(predictFor("youtube chill jazz").intent).toBe("search");
        expect(predictFor("github rust tauri").intent).toBe("search");
    });

    test("classifies shell commands without > prefix", () => {
        expect(predictFor("brew install fd").intent).toBe("shell");
        expect(predictFor("killall Dock").intent).toBe("shell");
        expect(predictFor("run git status").intent).toBe("shell");
        expect(predictFor("ls -la ~/Desktop").intent).toBe("shell");
    });

    test("classifies direct and conversational URLs", () => {
        expect(predictFor("svelte.dev").intent).toBe("url");
        expect(predictFor("localhost:5173").intent).toBe("url");
        expect(predictFor("go to github.com/ronakpjain/mofi").intent).toBe(
            "url",
        );
    });
});

describe("intent argument extractors", () => {
    test("extractFileIntent handles folders and search terms", () => {
        expect(extractFileIntent("open downloads folder")).toEqual({
            mode: "path",
            path: "~/Downloads/",
        });
        expect(extractFileIntent("find my resume")).toEqual({
            mode: "search",
            query: "resume",
        });
        expect(extractFileIntent("~/Projects")).toEqual({
            mode: "path",
            path: "~/Projects",
        });
    });

    test("extractSearchIntent detects engines and strips fillers", () => {
        expect(
            extractSearchIntent("github svelte 5", MOCK_SEARCHES, "g"),
        ).toEqual({
            engine: "gh",
            query: "svelte 5",
            url: "https://github.com/search?q=svelte%205",
        });
        expect(
            extractSearchIntent("translate bonjour", MOCK_SEARCHES, "g"),
        ).toEqual({
            engine: "tr",
            query: "bonjour",
            url: "https://translate.google.com/?sl=auto&tl=en&text=bonjour&op=translate",
        });
        expect(
            extractSearchIntent("search for rust async", MOCK_SEARCHES, "g"),
        ).toEqual({
            engine: "g",
            query: "rust async",
            url: "https://www.google.com/search?q=rust%20async",
        });
    });

    test("extractShellCommand and extractUrlTarget strip lead-ins", () => {
        expect(extractShellCommand("run brew update")).toBe("brew update");
        expect(extractShellCommand("> killall Finder")).toBe("killall Finder");
        expect(extractUrlTarget("go to docs.rs/tauri")).toBe(
            "https://docs.rs/tauri",
        );
        expect(parseDirectUrl("docs.rs/tauri")).toBe("https://docs.rs/tauri");
    });

    test("rankSystemActions matches natural phrases without short-word false positives", () => {
        expect(rankSystemActions("put mac to sleep")[0]?.action.id).toBe(
            "sleep",
        );
        expect(rankSystemActions("turn on dark mode")[0]?.action.id).toBe(
            "dark-mode",
        );
        expect(rankSystemActions("lock my computer")[0]?.action.id).toBe(
            "lock",
        );
        expect(rankSystemActions("convert 72 f to c")).toEqual([]);
        expect(rankSystemActions("how to center a div")).toEqual([]);
    });
});

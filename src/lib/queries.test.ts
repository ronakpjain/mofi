import { describe, expect, test } from "bun:test";
import {
    buildSearchUrl,
    parseDirectUrl,
    parseShellQuery,
    parseWebSearch,
} from "./queries";

describe("parseShellQuery", () => {
    test("parses > and $ prefixed commands", () => {
        expect(parseShellQuery("> ls -la")).toBe("ls -la");
        expect(parseShellQuery("$ echo hello")).toBe("echo hello");
        expect(parseShellQuery(">")).toBe("");
        expect(parseShellQuery("spotify")).toBeNull();
    });
});

describe("parseDirectUrl", () => {
    test("recognizes explicit http/https URLs", () => {
        expect(parseDirectUrl("https://svelte.dev")).toBe("https://svelte.dev");
        expect(parseDirectUrl("http://example.com/test")).toBe(
            "http://example.com/test",
        );
    });

    test("recognizes bare domains and localhost", () => {
        expect(parseDirectUrl("github.com/ronakpjain/mofi")).toBe(
            "https://github.com/ronakpjain/mofi",
        );
        expect(parseDirectUrl("docs.rs/tauri")).toBe("https://docs.rs/tauri");
        expect(parseDirectUrl("localhost:5173")).toBe("http://localhost:5173");
    });

    test("ignores regular words and phrases", () => {
        expect(parseDirectUrl("Spotify")).toBeNull();
        expect(parseDirectUrl("hello world")).toBeNull();
        expect(parseDirectUrl("notes.txt")).toBeNull();
    });
});

describe("parseWebSearch", () => {
    const searches = {
        g: "https://www.google.com/search?q={query}",
        gh: "https://github.com/search?q={query}",
        tr: "https://translate.google.com/?sl=auto&tl=en&text={query}&op=translate",
    };

    test("matches configured prefixes case-insensitively", () => {
        expect(parseWebSearch("gh tauri svelte", searches)).toEqual({
            prefix: "gh",
            query: "tauri svelte",
            url: "https://github.com/search?q=tauri%20svelte",
        });
        expect(parseWebSearch("TR bonjour monde", searches)).toEqual({
            prefix: "tr",
            query: "bonjour monde",
            url: "https://translate.google.com/?sl=auto&tl=en&text=bonjour%20monde&op=translate",
        });
    });

    test("returns null for unknown prefix or empty query", () => {
        expect(parseWebSearch("gh   ", searches)).toBeNull();
        expect(parseWebSearch("unknown hello", searches)).toBeNull();
    });

    test("appends query when template omits {query}", () => {
        expect(buildSearchUrl("https://example.com/?q=", "a b")).toBe(
            "https://example.com/?q=a%20b",
        );
    });
});

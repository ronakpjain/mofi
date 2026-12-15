import { describe, expect, test } from "bun:test";
import { aliasTargetTag, parseAliasAction, parseAliasTarget } from "./alias";

describe("parseAliasAction", () => {
    test("parses alias creation with =, ->, :, to, and space separators", () => {
        expect(parseAliasAction("alias dotfiles = open ~/.config")).toEqual({
            action: "add",
            name: "dotfiles",
            command: "open ~/.config",
        });
        expect(
            parseAliasAction("alias github = url: https://github.com"),
        ).toEqual({
            action: "add",
            name: "github",
            command: "url: https://github.com",
        });
        expect(
            parseAliasAction("alias github url: https://github.com"),
        ).toEqual({
            action: "add",
            name: "github",
            command: "url: https://github.com",
        });
        expect(parseAliasAction("add alias Spotify -> spicetify auto")).toEqual(
            {
                action: "add",
                name: "Spotify",
                command: "spicetify auto",
            },
        );
        expect(
            parseAliasAction("create alias My Work = app: Slack"),
        ).toEqual({
            action: "add",
            name: "My Work",
            command: "app: Slack",
        });
        expect(parseAliasAction("new alias docs to file: ~/Documents")).toEqual(
            {
                action: "add",
                name: "docs",
                command: "file: ~/Documents",
            },
        );
        expect(parseAliasAction("alias music: app: Music")).toEqual({
            action: "add",
            name: "music",
            command: "app: Music",
        });
    });

    test("returns add_hint for partial alias creation queries", () => {
        expect(parseAliasAction("alias")).toEqual({ action: "add_hint" });
        expect(parseAliasAction("add alias")).toEqual({ action: "add_hint" });
        expect(parseAliasAction("alias dotfiles")).toEqual({
            action: "add_hint",
            name: "dotfiles",
        });
        expect(parseAliasAction("alias dotfiles =")).toEqual({
            action: "add_hint",
            name: "dotfiles",
        });
    });

    test("parses alias removal queries", () => {
        expect(parseAliasAction("remove alias dotfiles")).toEqual({
            action: "remove",
            query: "dotfiles",
        });
        expect(parseAliasAction("delete alias Spotify")).toEqual({
            action: "remove",
            query: "Spotify",
        });
        expect(parseAliasAction("unalias")).toEqual({
            action: "remove",
            query: "",
        });
    });

    test("ignores unrelated launcher queries", () => {
        expect(parseAliasAction("spotify")).toBeNull();
        expect(parseAliasAction("convert 72 f to c")).toBeNull();
        expect(parseAliasAction("open downloads")).toBeNull();
    });
});

describe("parseAliasTarget", () => {
    test("parses url, app, file, sys, copy, search, and shell targets", () => {
        expect(parseAliasTarget("url: https://github.com")).toEqual({
            kind: "url",
            url: "https://github.com",
        });
        expect(parseAliasTarget("url: github.com/ronakpjain/mofi")).toEqual({
            kind: "url",
            url: "https://github.com/ronakpjain/mofi",
        });
        expect(parseAliasTarget("https://svelte.dev")).toEqual({
            kind: "url",
            url: "https://svelte.dev",
        });
        expect(parseAliasTarget("app: Visual Studio Code")).toEqual({
            kind: "app",
            app: "Visual Studio Code",
        });
        expect(parseAliasTarget("file: ~/Downloads")).toEqual({
            kind: "file",
            path: "~/Downloads",
        });
        expect(parseAliasTarget("sys: dark")).toEqual({
            kind: "system",
            action: "dark-mode",
        });
        expect(parseAliasTarget("copy: hello@example.com")).toEqual({
            kind: "copy",
            text: "hello@example.com",
        });
        expect(parseAliasTarget("search: gh tauri")).toEqual({
            kind: "search",
            query: "gh tauri",
        });
        expect(parseAliasTarget("cmd: brew update")).toEqual({
            kind: "shell",
            command: "brew update",
        });
        expect(parseAliasTarget("spicetify auto")).toEqual({
            kind: "shell",
            command: "spicetify auto",
        });
    });

    test("produces compact target tags", () => {
        expect(aliasTargetTag("url: https://github.com")).toBe("alias:url");
        expect(aliasTargetTag("app: Slack")).toBe("alias:app");
        expect(aliasTargetTag("file: ~/Downloads")).toBe("alias:file");
        expect(aliasTargetTag("sys: lock")).toBe("alias:sys");
        expect(aliasTargetTag("copy: 1234")).toBe("alias:copy");
        expect(aliasTargetTag("search: rust")).toBe("alias:web");
        expect(aliasTargetTag("spicetify auto")).toBe("alias");
    });
});

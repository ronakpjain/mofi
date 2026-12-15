import { describe, expect, test } from "bun:test";
import { parseAliasAction } from "./alias";

describe("parseAliasAction", () => {
    test("parses alias creation with =, ->, :, to, and space separators", () => {
        expect(parseAliasAction("alias dotfiles = open ~/.config")).toEqual({
            action: "add",
            name: "dotfiles",
            command: "open ~/.config",
        });
        expect(parseAliasAction("add alias Spotify -> spicetify auto")).toEqual(
            {
                action: "add",
                name: "Spotify",
                command: "spicetify auto",
            },
        );
        expect(
            parseAliasAction("create alias My Work = open -a Slack"),
        ).toEqual({
            action: "add",
            name: "My Work",
            command: "open -a Slack",
        });
        expect(parseAliasAction("new alias docs to open ~/Documents")).toEqual({
            action: "add",
            name: "docs",
            command: "open ~/Documents",
        });
        expect(parseAliasAction("alias music: open -a Music")).toEqual({
            action: "add",
            name: "music",
            command: "open -a Music",
        });
        expect(parseAliasAction("alias dotfiles open ~/.config")).toEqual({
            action: "add",
            name: "dotfiles",
            command: "open ~/.config",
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

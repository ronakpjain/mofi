/**
 * Natural-language parser for adding, updating, removing, and interpreting
 * arbitrary-action `[aliases]` entries directly from the mofi launcher.
 */

import { parseDirectUrl } from "./queries";

export type AliasAction =
    | { action: "add"; name: string; command: string }
    | { action: "add_hint"; name?: string }
    | { action: "remove"; query: string };

/** Parsed target action stored as the value of an `[aliases]` entry. */
export type AliasTarget =
    | { kind: "url"; url: string }
    | { kind: "app"; app: string }
    | { kind: "file"; path: string }
    | { kind: "system"; action: string }
    | { kind: "copy"; text: string }
    | { kind: "search"; query: string }
    | { kind: "shell"; command: string };

const ADD_PREFIX = /^(?:(?:add|new|create|set)\s+)?alias(?:\s+(.*))?$/i;
const REMOVE_PREFIX =
    /^(?:(?:remove|delete|rm)\s+alias|unalias)(?:\s+(.*))?$/i;

/** Strips matching outer single or double quotes from an alias name. */
function unquoteName(raw: string): string {
    const trimmed = raw.trim();
    if (
        trimmed.length >= 2 &&
        ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
            (trimmed.startsWith("'") && trimmed.endsWith("'")))
    ) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
}

/**
 * Parses inline alias management queries:
 * - `alias github = url: https://github.com`
 * - `alias dotfiles = file: ~/.config`
 * - `alias night = sys: dark-mode`
 * - `alias email = copy: me@example.com`
 * - `add alias Spotify -> spicetify auto`
 * - `alias work to open -a Slack`
 * - `alias github url: https://github.com`
 * - `remove alias dotfiles` / `delete alias Spotify` / `unalias dotfiles`
 */
export function parseAliasAction(raw: string): AliasAction | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // 1. Removal commands: "remove alias ...", "delete alias ...", "unalias ..."
    const removeMatch = trimmed.match(REMOVE_PREFIX);
    if (removeMatch) {
        return {
            action: "remove",
            query: (removeMatch[1] ?? "").trim(),
        };
    }

    // 2. Add/update commands: "alias ...", "add alias ...", "new alias ...", etc.
    const addMatch = trimmed.match(ADD_PREFIX);
    if (!addMatch) return null;

    const rest = (addMatch[1] ?? "").trim();
    if (!rest) {
        return { action: "add_hint" };
    }

    // Explicit assignment operators first (`=`, `=>`, `->`) so `:` inside `url:` stays intact
    const assignMatch = rest.match(/^(.+?)\s*(?:=|=>|->)\s*(.*)$/);
    if (assignMatch) {
        const name = unquoteName(assignMatch[1]);
        const command = assignMatch[2].trim();
        if (name && command) {
            return { action: "add", name, command };
        }
        return { action: "add_hint", name: name || undefined };
    }

    // Single-word colon separator (`alias github: url: https://github.com`)
    const colonMatch = rest.match(/^([^\s:]+)\s*:\s*(.*)$/);
    if (colonMatch) {
        const name = unquoteName(colonMatch[1]);
        const command = colonMatch[2].trim();
        if (name && command) {
            return { action: "add", name, command };
        }
        return { action: "add_hint", name: name || undefined };
    }

    // Natural `to` separator: "alias dotfiles to open ~/.config"
    const toMatch = rest.match(/^(.+?)\s+to\s+(.+)$/i);
    if (toMatch) {
        const name = unquoteName(toMatch[1]);
        const command = toMatch[2].trim();
        if (name && command) {
            return { action: "add", name, command };
        }
    }

    // Quoted multi-word name followed by space and target: `alias "My App" url: https://example.com`
    const quotedSpace = rest.match(/^(?:"([^"]+)"|'([^']+)')\s+(.+)$/);
    if (quotedSpace) {
        const name = (quotedSpace[1] ?? quotedSpace[2] ?? "").trim();
        const command = quotedSpace[3].trim();
        if (name && command) {
            return { action: "add", name, command };
        }
    }

    // Single-word name followed by space and target: `alias github url: https://github.com`
    const spaceIdx = rest.indexOf(" ");
    if (spaceIdx > 0) {
        const name = unquoteName(rest.slice(0, spaceIdx));
        const command = rest.slice(spaceIdx + 1).trim();
        if (name && command) {
            return { action: "add", name, command };
        }
    }

    // Partial input (name typed, waiting for target)
    return { action: "add_hint", name: unquoteName(rest) || undefined };
}

/** Normalizes shorthand system action names (`dark` -> `dark-mode`, `config` -> `open-config`). */
export function normalizeSystemActionName(raw: string): string {
    const lower = raw.trim().toLowerCase();
    switch (lower) {
        case "dark":
        case "light":
        case "darkmode":
        case "dark-mode":
        case "dark mode":
        case "theme":
            return "dark-mode";
        case "config":
        case "settings":
        case "open-config":
        case "open config":
            return "open-config";
        case "lock":
        case "lock-screen":
        case "lock screen":
            return "lock";
        case "sleep":
        case "suspend":
            return "sleep";
        case "reload":
        case "refresh":
            return "reload";
        case "quit":
        case "exit":
            return "quit";
        default:
            return lower;
    }
}

/**
 * Parses an alias value into a typed launcher action:
 * - `url: https://github.com` (or bare `https://...`) -> open URL
 * - `app: Visual Studio Code` -> launch application
 * - `file: ~/Downloads` / `path:` / `dir:` / `open:` -> open path
 * - `sys: dark-mode` / `system:` -> run built-in system action
 * - `copy: text` / `clip:` -> copy text to clipboard
 * - `search: gh tauri` / `web:` -> run web search
 * - `cmd: brew update` / `sh:` / `shell:` / default -> execute shell command
 */
export function parseAliasTarget(raw: string): AliasTarget {
    const trimmed = raw.trim();

    // Direct http(s) URL without needing `url:` prefix
    if (/^https?:\/\/\S+$/i.test(trimmed)) {
        return { kind: "url", url: trimmed };
    }

    const prefixMatch = trimmed.match(/^([a-zA-Z]+)\s*:\s*(.+)$/);
    if (prefixMatch) {
        const scheme = prefixMatch[1].toLowerCase();
        const payload = prefixMatch[2].trim();

        if (scheme === "url" || scheme === "link") {
            const normalized =
                parseDirectUrl(payload) ??
                (/^https?:\/\//i.test(payload)
                    ? payload
                    : `https://${payload}`);
            return { kind: "url", url: normalized };
        }
        if (scheme === "app") {
            return { kind: "app", app: payload };
        }
        if (
            scheme === "file" ||
            scheme === "path" ||
            scheme === "dir" ||
            scheme === "open"
        ) {
            return { kind: "file", path: payload };
        }
        if (scheme === "sys" || scheme === "system") {
            return { kind: "system", action: normalizeSystemActionName(payload) };
        }
        if (scheme === "copy" || scheme === "clip") {
            return { kind: "copy", text: payload };
        }
        if (scheme === "search" || scheme === "web") {
            return { kind: "search", query: payload };
        }
        if (scheme === "cmd" || scheme === "sh" || scheme === "shell") {
            return { kind: "shell", command: payload };
        }
    }

    return { kind: "shell", command: trimmed };
}

/** Returns a compact row badge describing an alias's action type. */
export function aliasTargetTag(raw: string): string {
    const target = parseAliasTarget(raw);
    switch (target.kind) {
        case "url":
            return "alias:url";
        case "app":
            return "alias:app";
        case "file":
            return "alias:file";
        case "system":
            return "alias:sys";
        case "copy":
            return "alias:copy";
        case "search":
            return "alias:web";
        case "shell":
            return "alias";
    }
}

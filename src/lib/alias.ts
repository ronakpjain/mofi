/**
 * Natural-language parser for adding, updating, and removing `[aliases]`
 * entries directly from the mofi launcher input.
 */

export type AliasAction =
    | { action: "add"; name: string; command: string }
    | { action: "add_hint"; name?: string }
    | { action: "remove"; query: string };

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
 * - `alias dotfiles = open ~/.config`
 * - `add alias Spotify -> spicetify auto`
 * - `create alias work to open -a Slack`
 * - `alias dotfiles: open ~/.config`
 * - `alias dotfiles open ~/.config`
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

    // Explicit separators: `=`, `->`, `=>`, `:` (supports multi-word alias names)
    const sepMatch = rest.match(/^(.+?)\s*(?:=|=>|->|:)\s*(.*)$/);
    if (sepMatch) {
        const name = unquoteName(sepMatch[1]);
        const command = sepMatch[2].trim();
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

    // Quoted multi-word name followed by space and command: `alias "My App" open -a Foo`
    const quotedSpace = rest.match(/^(?:"([^"]+)"|'([^']+)')\s+(.+)$/);
    if (quotedSpace) {
        const name = (quotedSpace[1] ?? quotedSpace[2] ?? "").trim();
        const command = quotedSpace[3].trim();
        if (name && command) {
            return { action: "add", name, command };
        }
    }

    // Single-word name followed by space and command: `alias dotfiles open ~/.config`
    const spaceIdx = rest.indexOf(" ");
    if (spaceIdx > 0) {
        const name = unquoteName(rest.slice(0, spaceIdx));
        const command = rest.slice(spaceIdx + 1).trim();
        if (name && command) {
            return { action: "add", name, command };
        }
    }

    // Partial input (name typed, waiting for command)
    return { action: "add_hint", name: unquoteName(rest) || undefined };
}

/**
 * Query parsers for explicit shell commands, direct URLs/domains, and
 * prefix-based web search / translation templates.
 */

/** Parsed result of a prefix web search (e.g. `gh tauri` or `tr bonjour`). */
export interface WebSearchMatch {
    /** Matched search engine key from `mofi.toml` or built-in defaults. */
    prefix: string;
    /** Trimmed search query text after the prefix. */
    query: string;
    /** Fully expanded and URL-encoded target URL. */
    url: string;
}

/**
 * Extracts a shell command when the input starts with `>` or `$`.
 * Returns `null` when the query is not in shell mode, or `""` when only the
 * prefix has been typed so far.
 */
export function parseShellQuery(raw: string): string | null {
    const trimmed = raw.trim();
    if (trimmed.startsWith(">") || trimmed.startsWith("$")) {
        return trimmed.slice(1).trim();
    }
    return null;
}

/**
 * Common TLDs accepted for bare-domain URL detection (without requiring `https://`)
 * while avoiding false positives on filenames like `notes.txt` or `mofi.toml`.
 */
const KNOWN_TLDS = new Set([
    "com",
    "org",
    "net",
    "io",
    "dev",
    "app",
    "ai",
    "co",
    "edu",
    "gov",
    "me",
    "rs",
    "sh",
    "gg",
    "tv",
    "uk",
    "de",
    "fr",
    "jp",
    "ca",
    "au",
    "xyz",
    "tech",
    "site",
    "news",
    "so",
    "to",
    "cc",
]);

/**
 * Recognizes explicit `http(s)://` URLs, `localhost[:port]`, and bare domains
 * with a known TLD, returning a normalized `http(s)://` URL or `null`.
 */
export function parseDirectUrl(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed || /\s/.test(trimmed)) return null;

    if (/^https?:\/\/\S+$/i.test(trimmed)) {
        return trimmed;
    }

    if (/^localhost(?::\d+)?(?:\/\S*)?$/i.test(trimmed)) {
        return `http://${trimmed}`;
    }

    // Domain with known TLD, e.g. github.com or docs.rs/tauri
    const hostMatch = trimmed.match(
        /^([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)(?::\d+)?(?:\/\S*)?$/,
    );
    if (hostMatch) {
        const host = hostMatch[1];
        const tld = host.split(".").pop()?.toLowerCase() ?? "";
        if (KNOWN_TLDS.has(tld)) {
            return `https://${trimmed}`;
        }
    }

    return null;
}

/**
 * Substitutes `{query}` in a search URL template with the URL-encoded query,
 * or appends the encoded query if the template omits `{query}`.
 */
export function buildSearchUrl(template: string, query: string): string {
    const encoded = encodeURIComponent(query);
    if (template.includes("{query}")) {
        return template.replaceAll("{query}", encoded);
    }
    return `${template}${encoded}`;
}

/**
 * Matches `<prefix> <query>` against configured search templates using
 * case-insensitive prefix lookup.
 */
export function parseWebSearch(
    raw: string,
    searches: Record<string, string>,
): WebSearchMatch | null {
    const trimmed = raw.trim();
    const spaceIdx = trimmed.indexOf(" ");
    if (spaceIdx <= 0) return null;

    const prefix = trimmed.slice(0, spaceIdx).toLowerCase();
    const rest = trimmed.slice(spaceIdx + 1).trim();
    if (!rest) return null;

    for (const [key, template] of Object.entries(searches)) {
        if (key.toLowerCase() === prefix) {
            return {
                prefix: key,
                query: rest,
                url: buildSearchUrl(template, rest),
            };
        }
    }

    return null;
}

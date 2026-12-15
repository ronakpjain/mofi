export interface WebSearchMatch {
    prefix: string;
    query: string;
    url: string;
}

export function parseShellQuery(raw: string): string | null {
    const trimmed = raw.trim();
    if (trimmed.startsWith(">") || trimmed.startsWith("$")) {
        return trimmed.slice(1).trim();
    }
    return null;
}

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

export function buildSearchUrl(template: string, query: string): string {
    const encoded = encodeURIComponent(query);
    if (template.includes("{query}")) {
        return template.replaceAll("{query}", encoded);
    }
    return `${template}${encoded}`;
}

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

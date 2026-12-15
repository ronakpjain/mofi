/**
 * Real-time natural-language intent classifier and argument extractors for mofi.
 *
 * Uses the trained softmax regression weights in `./model.ts` to classify free-form
 * queries into `app`, `calc`, `system`, `file`, `search`, `shell`, or `url`
 * without requiring separate command prefixes.
 */

import { buildSearchUrl, parseDirectUrl, parseWebSearch } from "$lib/queries";
import { fuzzyMatch } from "$lib/search";
import { SYSTEM_ACTIONS, type SystemActionDef } from "$lib/system";
import {
    extractFeatures,
    INTENTS,
    type Intent,
    type IntentContext,
} from "./features";
import { INTENT_MODEL } from "./model";

/** Softmax classification output for a single query. */
export interface IntentPrediction {
    /** Highest-probability intent. */
    intent: Intent;
    /** Calibrated probability of the top intent in `[0, 1]`. */
    confidence: number;
    /** Full probability distribution across all 7 intents. */
    scores: Record<Intent, number>;
}

/**
 * Classifies a launcher query using the trained multinomial logistic regression
 * model combined with live launcher context signals.
 */
export function classifyIntent(
    query: string,
    ctx: IntentContext = {},
): IntentPrediction {
    const feats = extractFeatures(query, ctx);
    const logits = INTENT_MODEL.biases.slice();

    for (const [key, val] of Object.entries(feats)) {
        const col = INTENT_MODEL.weights[key];
        if (!col) continue;
        for (let c = 0; c < INTENTS.length; c++) {
            logits[c] += col[c] * val;
        }
    }

    const maxLogit = Math.max(...logits);
    const exps = logits.map((v) => Math.exp(v - maxLogit));
    const sum = exps.reduce((a, b) => a + b, 0);
    const probs = exps.map((v) => v / sum);

    let bestIdx = 0;
    for (let c = 1; c < probs.length; c++) {
        if (probs[c] > probs[bestIdx]) bestIdx = c;
    }

    const scores = {} as Record<Intent, number>;
    for (let c = 0; c < INTENTS.length; c++) {
        scores[INTENTS[c]] = probs[c];
    }

    return {
        intent: INTENTS[bestIdx],
        confidence: probs[bestIdx],
        scores,
    };
}

/** Strips conversational app-opening lead-ins (`open spotify` -> `spotify`). */
export function extractAppQuery(raw: string): string {
    return raw
        .trim()
        .replace(/^(?:open|launch|start|switch to)\s+/i, "")
        .trim();
}

/** Strips optional shell lead-ins (`>`, `$`, `run`, `exec`, `execute`, `shell`). */
export function extractShellCommand(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.startsWith(">") || trimmed.startsWith("$")) {
        return trimmed.slice(1).trim();
    }
    return trimmed.replace(/^(?:run|exec|execute|shell)\s+/i, "").trim();
}

/** Extracts a normalized `http(s)://` URL from direct or conversational URL queries. */
export function extractUrlTarget(raw: string): string | null {
    const trimmed = raw.trim();
    const direct = parseDirectUrl(trimmed);
    if (direct) return direct;

    const stripped = trimmed
        .replace(/^(?:open|go to|visit|browse)\s+/i, "")
        .trim();
    if (stripped !== trimmed) {
        return parseDirectUrl(stripped);
    }
    return null;
}

/** Maps common natural folder names to their home-relative paths. */
const KNOWN_FOLDERS: Record<string, string> = {
    home: "~/",
    downloads: "~/Downloads/",
    download: "~/Downloads/",
    desktop: "~/Desktop/",
    documents: "~/Documents/",
    docs: "~/Documents/",
    pictures: "~/Pictures/",
    photos: "~/Pictures/",
    movies: "~/Movies/",
    music: "~/Music/",
    applications: "/Applications/",
    config: "~/.config/",
    mofi: "~/.config/mofi/",
};

export type FileIntentTarget =
    | { mode: "path"; path: string }
    | { mode: "search"; query: string };

/**
 * Resolves a file-intent query into either a direct directory browse path
 * (e.g. `open downloads` -> `~/Downloads/`) or a Spotlight search term
 * (e.g. `find resume` -> `resume`).
 */
export function extractFileIntent(raw: string): FileIntentTarget | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    if (trimmed.startsWith("/") || trimmed.startsWith("~")) {
        return { mode: "path", path: trimmed };
    }

    // Legacy `f <query>` syntax
    const leadingTrimmed = raw.trimStart();
    if (/^[fF]\s+/.test(leadingTrimmed)) {
        return { mode: "search", query: leadingTrimmed.slice(2).trim() };
    }

    // Strip natural path openers like "open ~/Downloads"
    const pathAfterVerb = trimmed
        .replace(/^(?:open|browse|show|go to)\s+/i, "")
        .trim();
    if (pathAfterVerb.startsWith("/") || pathAfterVerb.startsWith("~")) {
        return { mode: "path", path: pathAfterVerb };
    }

    // Named folders like "open downloads folder", "show desktop", "browse documents"
    const folderClean = pathAfterVerb
        .toLowerCase()
        .replace(/^(?:my|the)\s+/, "")
        .replace(/\s+(?:folder|directory|dir)$/, "")
        .trim();
    if (folderClean in KNOWN_FOLDERS) {
        return { mode: "path", path: KNOWN_FOLDERS[folderClean] };
    }

    // Spotlight search phrases: "find resume", "locate file notes.md", "search files budget"
    const searchClean = trimmed
        .replace(
            /^(?:find|locate|search(?:\s+for)?|show)\s+(?:(?:my|the)\s+)?(?:files?\s+)?/i,
            "",
        )
        .trim();
    if (searchClean) {
        return { mode: "search", query: searchClean };
    }

    return null;
}

const NATURAL_ENGINE_MAP: Array<{ pattern: RegExp; engine: string }> = [
    { pattern: /^(?:google|search google(?: for)?)\s+(.+)$/i, engine: "g" },
    {
        pattern: /^(?:github|search github(?: for)?)\s+(.+)$/i,
        engine: "gh",
    },
    {
        pattern:
            /^(?:youtube|watch youtube|search youtube(?: for)?)\s+(.+)$/i,
        engine: "yt",
    },
    {
        pattern: /^(?:wikipedia|wiki|search wiki(?:pedia)?(?: for)?)\s+(.+)$/i,
        engine: "w",
    },
    {
        pattern: /^(?:duckduckgo|ddg|search ddg(?: for)?)\s+(.+)$/i,
        engine: "ddg",
    },
    { pattern: /^translate\s+(.+)$/i, engine: "tr" },
];

export interface SearchIntentResult {
    engine: string;
    query: string;
    url: string;
}

/**
 * Extracts target search engine and clean query text from either prefix
 * queries (`gh tauri`) or natural English (`translate bonjour`, `how to center a div`).
 */
export function extractSearchIntent(
    raw: string,
    searches: Record<string, string>,
    defaultSearch: string,
): SearchIntentResult | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // Explicit short prefixes (g, gh, yt, w, ddg, tr, or custom user [searches])
    const explicit = parseWebSearch(trimmed, searches);
    if (explicit) {
        return {
            engine: explicit.prefix,
            query: explicit.query,
            url: explicit.url,
        };
    }

    // Natural engine phrases ("google rust", "github tauri", "translate bonjour")
    for (const rule of NATURAL_ENGINE_MAP) {
        const match = trimmed.match(rule.pattern);
        if (match && match[1].trim()) {
            const engine =
                rule.engine in searches ? rule.engine : defaultSearch;
            const cleaned = match[1].trim();
            const template =
                searches[engine] ?? "https://www.google.com/search?q={query}";
            return {
                engine,
                query: cleaned,
                url: buildSearchUrl(template, cleaned),
            };
        }
    }

    // Strip generic search verbs ("search for ...", "look up ...")
    const stripped = trimmed
        .replace(
            /^(?:search(?:\s+(?:the\s+)?web|\s+online)?(?:\s+for)?|look\s+up)\s+/i,
            "",
        )
        .trim();
    const query = stripped || trimmed;
    const template =
        searches[defaultSearch] ?? "https://www.google.com/search?q={query}";

    return {
        engine: defaultSearch,
        query,
        url: buildSearchUrl(template, query),
    };
}

/**
 * Matches a natural-language system request (e.g. `turn on dark mode`,
 * `put mac to sleep`, `edit mofi config`, `:lock`) against built-in system actions.
 */
export function rankSystemActions(
    raw: string,
): Array<{ action: SystemActionDef; score: number; indices: number[] }> {
    const trimmed = raw.trim();
    const stripped = trimmed.startsWith(":") ? trimmed.slice(1).trim() : trimmed;
    if (!stripped) {
        return SYSTEM_ACTIONS.map((action) => ({
            action,
            score: 0,
            indices: [],
        }));
    }

    const lower = stripped.toLowerCase();
    const tokens = lower.split(/\s+/).filter(Boolean);
    const matches: Array<{
        action: SystemActionDef;
        score: number;
        indices: number[];
    }> = [];

    for (const action of SYSTEM_ACTIONS) {
        const titleMatch = fuzzyMatch(stripped, action.title);
        if (titleMatch) {
            matches.push({
                action,
                score: titleMatch.score,
                indices: titleMatch.indices,
            });
            continue;
        }

        // Direct keyword fuzzy match
        let bestScore = -Infinity;
        for (const kw of action.keywords) {
            const m = fuzzyMatch(stripped, kw);
            if (m && m.score - 30 > bestScore) {
                bestScore = m.score - 30;
            }
        }

        // Multi-word natural phrase whole-word overlap (e.g. "put mac to sleep" -> "sleep")
        if (bestScore === -Infinity && tokens.length >= 2) {
            const titleWords = action.title
                .toLowerCase()
                .split(/[^a-z0-9]+/)
                .filter((w) => w.length >= 3);
            let hits = 0;
            for (const tok of tokens) {
                if (tok.length < 3) continue;
                if (
                    action.keywords.some((kw) => kw === tok) ||
                    titleWords.some((tw) => tw === tok)
                ) {
                    hits++;
                }
            }
            if (hits > 0) {
                bestScore = 450 + hits * 120;
            }
        }

        if (bestScore > -Infinity) {
            matches.push({ action, score: bestScore, indices: [] });
        }
    }

    matches.sort((a, b) => b.score - a.score);
    return matches;
}

/**
 * Shared feature extraction for the mofi natural-language intent classifier.
 *
 * Used identically during offline model training (`scripts/train_intent_classifier.ts`)
 * and real-time launcher inference (`src/lib/intent/classifier.ts`).
 */

/** The 7 launcher intent classes predicted by the trained classifier. */
export const INTENTS = [
    "app",
    "calc",
    "system",
    "file",
    "search",
    "shell",
    "url",
] as const;

export type Intent = (typeof INTENTS)[number];

/** Live launcher context signals fed alongside raw text features. */
export interface IntentContext {
    /** Whether `evaluateQuery(query)` produces a valid calculation or conversion. */
    calcValid?: boolean;
    /** Whether `parseDirectUrl` recognizes a direct URL/domain in the query. */
    directUrl?: boolean;
    /** Best fuzzy match score against installed apps/aliases (0 if none). */
    appMatchScore?: number;
    /** Best fuzzy/keyword match score against built-in system actions (0 if none). */
    sysMatchScore?: number;
}

const KNOWN_CLI_BINARIES = new Set([
    "brew",
    "git",
    "ls",
    "cd",
    "rm",
    "mv",
    "cp",
    "mkdir",
    "rmdir",
    "touch",
    "cat",
    "head",
    "tail",
    "echo",
    "printf",
    "kill",
    "killall",
    "pkill",
    "pgrep",
    "curl",
    "wget",
    "ssh",
    "scp",
    "rsync",
    "docker",
    "kubectl",
    "npm",
    "npx",
    "pnpm",
    "yarn",
    "bun",
    "node",
    "cargo",
    "rustc",
    "python",
    "python3",
    "pip",
    "uv",
    "go",
    "make",
    "cmake",
    "vim",
    "nvim",
    "nano",
    "code",
    "pbcopy",
    "pbpaste",
    "defaults",
    "pmset",
    "osascript",
    "chmod",
    "chown",
    "grep",
    "rg",
    "fd",
    "tar",
    "zip",
    "unzip",
    "ps",
    "top",
    "htop",
    "lsof",
    "which",
    "ping",
    "dig",
    "ifconfig",
    "networksetup",
    "dscacheutil",
    "uptime",
    "whoami",
    "df",
    "du",
    "env",
    "export",
    "chmod",
    "xargs",
    "sed",
    "awk",
    "jq",
    "tmux",
]);

const UNIT_WORDS = new Set([
    "mm",
    "millimeter",
    "millimeters",
    "cm",
    "centimeter",
    "centimeters",
    "m",
    "meter",
    "meters",
    "km",
    "kilometer",
    "kilometers",
    "in",
    "inch",
    "inches",
    "ft",
    "foot",
    "feet",
    "yd",
    "yard",
    "yards",
    "mi",
    "mile",
    "miles",
    "mg",
    "g",
    "gram",
    "grams",
    "kg",
    "kilogram",
    "kilograms",
    "oz",
    "ounce",
    "ounces",
    "lb",
    "lbs",
    "pound",
    "pounds",
    "b",
    "byte",
    "bytes",
    "kb",
    "mb",
    "gb",
    "tb",
    "ms",
    "s",
    "sec",
    "secs",
    "second",
    "seconds",
    "min",
    "mins",
    "minute",
    "minutes",
    "h",
    "hr",
    "hrs",
    "hour",
    "hours",
    "d",
    "day",
    "days",
    "wk",
    "week",
    "weeks",
    "c",
    "f",
    "k",
    "celsius",
    "fahrenheit",
    "kelvin",
    "hex",
    "bin",
    "oct",
    "dec",
]);

const QUESTION_STARTERS = new Set([
    "what",
    "what's",
    "whats",
    "why",
    "how",
    "who",
    "where",
    "when",
    "which",
    "is",
    "are",
    "can",
    "does",
    "do",
    "explain",
    "define",
]);

const FILE_EXTENSIONS =
    /\.(?:pdf|md|txt|rtf|doc|docx|xls|xlsx|ppt|pptx|csv|json|toml|yaml|yml|xml|html|css|js|ts|tsx|jsx|svelte|rs|py|go|rb|sh|zsh|png|jpg|jpeg|gif|webp|svg|mp4|mov|mp3|wav|zip|tar|gz|dmg|pkg|log|env)\b/i;

const DOMAIN_LIKE =
    /(?:^|\s)(?:https?:\/\/\S+|localhost(?::\d+)?(?:\/\S*)?|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|app|ai|co|edu|gov|me|rs|sh|gg|tv|uk|de|fr|jp|ca|au|xyz|tech|site|news|so|to|cc)(?::\d+)?(?:\/\S*)?)(?:\s|$)/i;

/**
 * Extracts a sparse feature map from a launcher query and optional runtime context.
 */
export function extractFeatures(
    rawQuery: string,
    ctx: IntentContext = {},
): Record<string, number> {
    const feats: Record<string, number> = {};
    const add = (key: string, weight = 1) => {
        feats[key] = (feats[key] ?? 0) + weight;
    };

    const trimmed = rawQuery.trim();
    if (!trimmed) return feats;

    const lower = trimmed.toLowerCase();
    const cleaned = lower.replace(/[?!,;()[\]{}"']/g, " ");
    const words = cleaned.split(/\s+/).filter(Boolean);

    // Word unigrams, bigrams, and positional anchors
    for (let i = 0; i < words.length; i++) {
        const w = words[i];
        add(`w:${w}`, 1);
        if (i > 0) {
            add(`b:${words[i - 1]}_${w}`, 1.2);
        }
        // Character 3-grams on longer words for subword generalization
        if (w.length >= 4 && w.length <= 18 && /^[a-z0-9._/-]+$/.test(w)) {
            const padded = `^${w}$`;
            for (let j = 0; j <= padded.length - 3; j++) {
                add(`c3:${padded.slice(j, j + 3)}`, 0.25);
            }
        }
    }

    if (words.length > 0) {
        add(`first:${words[0]}`, 1.4);
        add(`last:${words[words.length - 1]}`, 1.0);
    }

    // Word count buckets
    if (words.length === 1) add("s:wc_1", 1);
    else if (words.length === 2) add("s:wc_2", 1);
    else add("s:wc_3plus", 1);

    // Explicit legacy symbol hints (supported seamlessly, never required)
    if (trimmed.startsWith("=")) add("s:prefix_eq", 2.5);
    if (trimmed.startsWith(">") || trimmed.startsWith("$"))
        add("s:prefix_shell", 2.5);
    if (trimmed.startsWith(":")) add("s:prefix_sys", 2.5);
    if (trimmed.startsWith("/") || trimmed.startsWith("~"))
        add("s:prefix_path", 2.5);
    if (/^[fF]\s+/.test(rawQuery.trimStart())) add("s:prefix_file", 2.0);

    // Structural math features
    if (/[+\-*/^%×÷]/.test(trimmed)) add("s:math_op", 1.5);
    if (/\d/.test(trimmed)) add("s:has_digit", 1);
    if (/\b0[xXbBoO][0-9a-fA-F_]+\b/.test(trimmed)) add("s:base_lit", 2.0);
    const unitHits = words.filter((w) => UNIT_WORDS.has(w)).length;
    if (unitHits >= 2 && /\b(?:to|in|as)\b/.test(lower)) {
        add("s:unit_conv", 2.0);
    }

    // Structural file & path features
    if (FILE_EXTENSIONS.test(trimmed)) add("s:file_ext", 1.8);
    if (
        trimmed.includes("/") &&
        !/^https?:\/\//i.test(trimmed) &&
        !DOMAIN_LIKE.test(trimmed)
    ) {
        add("s:has_slash", 1.2);
    }

    // Structural URL features
    if (/^https?:\/\//i.test(trimmed)) add("s:url_proto", 2.5);
    if (/\blocalhost(?::\d+)?\b/i.test(trimmed)) add("s:localhost", 2.2);
    if (DOMAIN_LIKE.test(trimmed)) add("s:domain_like", 2.0);

    // Structural shell / CLI features
    if (/\s--?[a-zA-Z0-9]/.test(trimmed)) add("s:cli_flag", 1.8);
    if (/[|;&]/.test(trimmed) && !/^https?:\/\//i.test(trimmed))
        add("s:cli_pipe", 1.8);
    if (words.length > 0 && KNOWN_CLI_BINARIES.has(words[0])) {
        add("s:cli_bin_first", 2.2);
    }
    if (
        words.length > 1 &&
        (words[0] === "run" ||
            words[0] === "exec" ||
            words[0] === "execute" ||
            words[0] === "shell") &&
        KNOWN_CLI_BINARIES.has(words[1])
    ) {
        add("s:cli_bin_second", 2.2);
    }

    // Natural-language question / search features
    if (
        trimmed.endsWith("?") ||
        (words.length >= 2 && QUESTION_STARTERS.has(words[0]))
    ) {
        add("s:question", 1.5);
    }

    // Dynamic context features from live app/calc/system state
    if (ctx.calcValid) add("ctx:calc_valid", 2.8);
    if (ctx.directUrl) add("ctx:direct_url", 2.5);

    const appScore = ctx.appMatchScore ?? 0;
    if (appScore >= 900) add("ctx:app_exact", 2.8);
    else if (appScore >= 700) add("ctx:app_prefix", 2.2);
    else if (appScore >= 300) add("ctx:app_match", 1.4);
    else add("ctx:app_none", 1.2);

    const sysScore = ctx.sysMatchScore ?? 0;
    if (sysScore >= 650) add("ctx:sys_strong", 2.2);
    else if (sysScore >= 300) add("ctx:sys_match", 1.2);

    return feats;
}

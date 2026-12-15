/**
 * Fuzzy subsequence matching, frecency scoring, and match-span highlighting.
 */

/** Per-item launch statistics mirrored from `~/.config/mofi/history.json`. */
export interface LaunchEntry {
    count: number;
    last_used: number;
}

/** Map of normalized launcher item keys to their launch history. */
export type LaunchHistory = Record<string, LaunchEntry>;

/** Result of a successful fuzzy match containing a ranking score and character offsets. */
export interface FuzzyMatch {
    score: number;
    indices: number[];
}

/** A contiguous run of text with a flag indicating whether it matched the query. */
export interface TextSegment {
    text: string;
    matched: boolean;
}

/** Returns true when `index` starts a word (after whitespace/punctuation or camelCase shift). */
function isWordBoundary(text: string, index: number): boolean {
    if (index === 0) return true;
    const prev = text[index - 1];
    const curr = text[index];
    if (/[\s\-_./:]/.test(prev)) return true;
    if (prev >= "a" && prev <= "z" && curr >= "A" && curr <= "Z") return true;
    return false;
}

/**
 * Case-insensitive fuzzy subsequence matcher tuned for launcher queries.
 * Prefers exact > prefix > word-boundary/acronym > contiguous > tight subsequence.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
    const q = query.trim().toLowerCase();
    if (!q) return { score: 0, indices: [] };

    const lower = text.toLowerCase();

    // Fast path: exact match
    if (lower === q) {
        return {
            score: 1000,
            indices: Array.from({ length: text.length }, (_, i) => i),
        };
    }

    // Fast path: prefix match
    if (lower.startsWith(q)) {
        return {
            score: 800 - (text.length - q.length) * 0.5,
            indices: Array.from({ length: q.length }, (_, i) => i),
        };
    }

    // Check if query is a contiguous substring at a word boundary
    const subIdx = lower.indexOf(q);
    let bestSubstring: FuzzyMatch | null = null;
    if (subIdx !== -1) {
        const boundaryBonus = isWordBoundary(text, subIdx) ? 120 : 0;
        const score =
            500 +
            boundaryBonus -
            subIdx * 2 -
            (text.length - q.length) * 0.3;
        bestSubstring = {
            score,
            indices: Array.from({ length: q.length }, (_, i) => subIdx + i),
        };
    }

    // Greedy-with-boundary-preference subsequence search
    const indices: number[] = [];
    let searchFrom = 0;
    for (let qi = 0; qi < q.length; qi++) {
        const ch = q[qi];
        let found = -1;
        let boundaryFound = -1;

        for (let ti = searchFrom; ti < lower.length; ti++) {
            if (lower[ti] === ch) {
                if (found === -1) found = ti;
                if (isWordBoundary(text, ti)) {
                    boundaryFound = ti;
                    break;
                }
            }
        }

        if (found === -1) {
            return bestSubstring;
        }

        // Prefer boundary match if remaining query characters can still match after it
        let chosen = found;
        if (boundaryFound !== -1 && boundaryFound !== found) {
            if (canMatchRest(q, qi + 1, lower, boundaryFound + 1)) {
                chosen = boundaryFound;
            }
        }

        indices.push(chosen);
        searchFrom = chosen + 1;
    }

    let score = 200;
    let consecutive = 0;
    let boundaryHits = 0;

    for (let i = 0; i < indices.length; i++) {
        const idx = indices[i];
        if (isWordBoundary(text, idx)) {
            score += 35;
            boundaryHits++;
        }
        if (i > 0) {
            const gap = idx - indices[i - 1] - 1;
            if (gap === 0) {
                consecutive++;
                score += 18 + consecutive * 4;
            } else {
                consecutive = 0;
                score -= Math.min(gap * 2, 16);
            }
        }
    }

    // Strong acronym bonus (e.g. "vsc" -> "Visual Studio Code")
    if (boundaryHits === indices.length && indices.length >= 2) {
        score += 150;
    }

    score -= indices[0] * 1.5;
    score -= (text.length - q.length) * 0.3;

    const fuzzyResult: FuzzyMatch = { score, indices };
    if (bestSubstring && bestSubstring.score >= fuzzyResult.score) {
        return bestSubstring;
    }
    return fuzzyResult;
}

function canMatchRest(
    query: string,
    qStart: number,
    target: string,
    tStart: number,
): boolean {
    let ti = tStart;
    for (let qi = qStart; qi < query.length; qi++) {
        const pos = target.indexOf(query[qi], ti);
        if (pos === -1) return false;
        ti = pos + 1;
    }
    return true;
}

/**
 * Computes a frecency score boost from launch count and recency.
 */
export function frecencyBoost(
    entry: LaunchEntry | undefined,
    nowSecs: number = Math.floor(Date.now() / 1000),
): number {
    if (!entry || entry.count <= 0) return 0;

    const ageSecs = Math.max(0, nowSecs - entry.last_used);
    let recencyMultiplier = 1;
    if (ageSecs <= 3600) {
        recencyMultiplier = 4;
    } else if (ageSecs <= 86400) {
        recencyMultiplier = 2.5;
    } else if (ageSecs <= 7 * 86400) {
        recencyMultiplier = 1.5;
    }

    // Logarithmic scaling keeps frecency helpful without overriding strong query matches
    return Math.log2(entry.count + 1) * 18 * recencyMultiplier;
}

/**
 * Splits text into highlighted and non-highlighted segments using sorted match indices.
 */
export function highlightSegments(
    text: string,
    indices: number[],
): TextSegment[] {
    if (indices.length === 0) {
        return [{ text, matched: false }];
    }

    const indexSet = new Set(indices);
    const segments: TextSegment[] = [];
    let current = "";
    let currentMatched = indexSet.has(0);

    for (let i = 0; i < text.length; i++) {
        const matched = indexSet.has(i);
        if (matched !== currentMatched) {
            if (current) {
                segments.push({ text: current, matched: currentMatched });
            }
            current = text[i];
            currentMatched = matched;
        } else {
            current += text[i];
        }
    }

    if (current) {
        segments.push({ text: current, matched: currentMatched });
    }

    return segments;
}

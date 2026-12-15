import { describe, expect, test } from "bun:test";
import { frecencyBoost, fuzzyMatch, highlightSegments } from "./search";

describe("fuzzyMatch", () => {
    test("matches empty query with empty indices", () => {
        expect(fuzzyMatch("", "Spotify")).toEqual({ score: 0, indices: [] });
        expect(fuzzyMatch("   ", "Spotify")).toEqual({ score: 0, indices: [] });
    });

    test("returns null when characters do not appear in order", () => {
        expect(fuzzyMatch("xyz", "Spotify")).toBeNull();
        expect(fuzzyMatch("fyS", "Spotify")).toBeNull();
    });

    test("ranks exact > prefix > acronym > substring > loose fuzzy", () => {
        const exact = fuzzyMatch("code", "Code");
        const prefix = fuzzyMatch("code", "CodeRunner");
        const acronym = fuzzyMatch("vsc", "Visual Studio Code");
        const loose = fuzzyMatch("vsc", "Vessels Control");

        expect(exact).not.toBeNull();
        expect(prefix).not.toBeNull();
        expect(acronym).not.toBeNull();
        expect(loose).not.toBeNull();

        expect(exact!.score).toBeGreaterThan(prefix!.score);
        expect(acronym!.indices).toEqual([0, 7, 14]);
        expect(acronym!.score).toBeGreaterThan(loose!.score);
    });

    test("supports camelCase boundaries", () => {
        const match = fuzzyMatch("gc", "GoogleChrome");
        expect(match).not.toBeNull();
        expect(match!.indices).toEqual([0, 6]);
    });
});

describe("frecencyBoost", () => {
    const now = 1_700_000_000;

    test("returns 0 when entry is missing or count is 0", () => {
        expect(frecencyBoost(undefined, now)).toBe(0);
        expect(frecencyBoost({ count: 0, last_used: now }, now)).toBe(0);
    });

    test("prefers recent and frequent items", () => {
        const recent = frecencyBoost({ count: 3, last_used: now - 60 }, now);
        const dayOld = frecencyBoost(
            { count: 3, last_used: now - 50_000 },
            now,
        );
        const monthOld = frecencyBoost(
            { count: 3, last_used: now - 30 * 86_400 },
            now,
        );
        const moreFrequent = frecencyBoost(
            { count: 12, last_used: now - 60 },
            now,
        );

        expect(recent).toBeGreaterThan(dayOld);
        expect(dayOld).toBeGreaterThan(monthOld);
        expect(moreFrequent).toBeGreaterThan(recent);
    });
});

describe("highlightSegments", () => {
    test("splits matched and unmatched spans", () => {
        expect(highlightSegments("Visual Studio Code", [0, 7, 14])).toEqual([
            { text: "V", matched: true },
            { text: "isual ", matched: false },
            { text: "S", matched: true },
            { text: "tudio ", matched: false },
            { text: "C", matched: true },
            { text: "ode", matched: false },
        ]);
    });

    test("returns single unmatched segment when indices empty", () => {
        expect(highlightSegments("Spotify", [])).toEqual([
            { text: "Spotify", matched: false },
        ]);
    });
});

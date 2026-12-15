import { describe, expect, test } from "bun:test";
import { evaluateQuery } from "./calculator";

describe("evaluateQuery", () => {
    test("evaluates basic arithmetic and precedence", () => {
        expect(evaluateQuery("2 + 3 * 4")?.display).toBe("14");
        expect(evaluateQuery("(2 + 3) * 4")?.display).toBe("20");
        expect(evaluateQuery("2^10")?.display).toBe("1024");
        expect(evaluateQuery("2^3^2")?.display).toBe("512");
        expect(evaluateQuery("0.1 + 0.2")?.display).toBe("0.3");
        expect(evaluateQuery("-5 + 12")?.display).toBe("7");
    });

    test("supports functions, constants, and implicit multiplication", () => {
        expect(evaluateQuery("sqrt(144)")?.display).toBe("12");
        expect(evaluateQuery("2(3 + 4)")?.display).toBe("14");
        expect(evaluateQuery("max(3, 9, 4)")?.display).toBe("9");
        expect(Number(evaluateQuery("=pi")?.copyValue)).toBeCloseTo(Math.PI, 6);
        expect(Number(evaluateQuery("2pi")?.copyValue)).toBeCloseTo(
            Math.PI * 2,
            6,
        );
    });

    test("supports percentages", () => {
        expect(evaluateQuery("15% of 240")?.display).toBe("36");
        expect(evaluateQuery("100 + 15%")?.display).toBe("115");
        expect(evaluateQuery("200 - 25%")?.display).toBe("150");
    });

    test("supports base literals and conversions", () => {
        expect(evaluateQuery("0xff")?.display).toBe("255");
        expect(evaluateQuery("255 to hex")?.display).toBe("0xff");
        expect(evaluateQuery("0xff to dec")?.display).toBe("255");
        expect(evaluateQuery("42 to bin")?.display).toBe("0b101010");
        expect(evaluateQuery("0b1010 + 5")?.display).toBe("15");
    });

    test("supports unit conversions", () => {
        expect(evaluateQuery("212 f to c")?.display).toBe("100 °C");
        expect(evaluateQuery("0 c in f")?.display).toBe("32 °F");
        expect(evaluateQuery("1000 m to km")?.display).toBe("1 km");
        expect(evaluateQuery("1.5 gb to mb")?.display).toBe("1536 MB");
        expect(evaluateQuery("2 h to s")?.display).toBe("7200 s");
    });

    test("supports natural-language math and unit queries", () => {
        expect(evaluateQuery("what is 15% of 240?")?.display).toBe("36");
        expect(evaluateQuery("convert 212 f to c")?.display).toBe("100 °C");
        expect(evaluateQuery("how many km in 5 miles?")?.display).toBe(
            "8.04672 km",
        );
        expect(evaluateQuery("calculate 12 times 8")?.display).toBe("96");
        expect(evaluateQuery("what's 100 divided by 4")?.display).toBe("25");
        expect(evaluateQuery("square root of 81")?.display).toBe("9");
    });

    test("ignores plain app names and invalid expressions", () => {
        expect(evaluateQuery("Spotify")).toBeNull();
        expect(evaluateQuery("1Password")).toBeNull();
        expect(evaluateQuery("42")).toBeNull();
        expect(evaluateQuery("=42")?.display).toBe("42");
        expect(evaluateQuery("10 / 0")).toBeNull();
        expect(evaluateQuery("10 kg to km")).toBeNull();
    });
});

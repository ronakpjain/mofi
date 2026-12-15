/**
 * Safe, eval-free inline calculator, programmer base converter, and unit converter.
 *
 * Grammar precedence (lowest to highest):
 *   addSub (`+`, `-`, plus additive percentages like `100 + 15%`)
 *     -> mulDiv (`*`, `/`, `%`, and implicit multiplication like `2(3+4)` or `2pi`)
 *     -> power (`^`, right-associative)
 *     -> unary (`+`, `-`)
 *     -> primary (numbers, `0x`/`0b`/`0o` literals, constants, functions, parenthesized exprs)
 */

/** Evaluated result rendered at the top of the launcher list. */
export interface CalcResult {
    /** Formatted output shown in the row (e.g. `100 °C` or `0xff`). */
    display: string;
    /** Raw value copied to the clipboard on `Enter` / `Cmd+C`. */
    copyValue: string;
    /** Subtle row tag (`calc`, `base`, or `unit`). */
    tag: string;
}

type Token =
    | { type: "number"; value: number; isPercent?: boolean }
    | { type: "ident"; value: string }
    | { type: "op"; value: "+" | "-" | "*" | "/" | "%" | "^" }
    | { type: "lparen" }
    | { type: "rparen" }
    | { type: "comma" };

const CONSTANTS: Record<string, number> = {
    pi: Math.PI,
    e: Math.E,
    tau: Math.PI * 2,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
    sqrt: (x) => Math.sqrt(x),
    cbrt: (x) => Math.cbrt(x),
    abs: (x) => Math.abs(x),
    sin: (x) => Math.sin(x),
    cos: (x) => Math.cos(x),
    tan: (x) => Math.tan(x),
    log: (x) => Math.log10(x),
    log10: (x) => Math.log10(x),
    log2: (x) => Math.log2(x),
    ln: (x) => Math.log(x),
    round: (x) => Math.round(x),
    floor: (x) => Math.floor(x),
    ceil: (x) => Math.ceil(x),
    min: (...args) => Math.min(...args),
    max: (...args) => Math.max(...args),
    pow: (a, b) => Math.pow(a, b),
};

interface UnitDef {
    category: "length" | "mass" | "data" | "time";
    toBase: number;
    label: string;
}

const LINEAR_UNITS: Record<string, UnitDef> = {
    // Length (base: meter)
    mm: { category: "length", toBase: 0.001, label: "mm" },
    millimeter: { category: "length", toBase: 0.001, label: "mm" },
    millimeters: { category: "length", toBase: 0.001, label: "mm" },
    cm: { category: "length", toBase: 0.01, label: "cm" },
    centimeter: { category: "length", toBase: 0.01, label: "cm" },
    centimeters: { category: "length", toBase: 0.01, label: "cm" },
    m: { category: "length", toBase: 1, label: "m" },
    meter: { category: "length", toBase: 1, label: "m" },
    meters: { category: "length", toBase: 1, label: "m" },
    km: { category: "length", toBase: 1000, label: "km" },
    kilometer: { category: "length", toBase: 1000, label: "km" },
    kilometers: { category: "length", toBase: 1000, label: "km" },
    in: { category: "length", toBase: 0.0254, label: "in" },
    inch: { category: "length", toBase: 0.0254, label: "in" },
    inches: { category: "length", toBase: 0.0254, label: "in" },
    ft: { category: "length", toBase: 0.3048, label: "ft" },
    foot: { category: "length", toBase: 0.3048, label: "ft" },
    feet: { category: "length", toBase: 0.3048, label: "ft" },
    yd: { category: "length", toBase: 0.9144, label: "yd" },
    yard: { category: "length", toBase: 0.9144, label: "yd" },
    yards: { category: "length", toBase: 0.9144, label: "yd" },
    mi: { category: "length", toBase: 1609.344, label: "mi" },
    mile: { category: "length", toBase: 1609.344, label: "mi" },
    miles: { category: "length", toBase: 1609.344, label: "mi" },

    // Mass (base: gram)
    mg: { category: "mass", toBase: 0.001, label: "mg" },
    g: { category: "mass", toBase: 1, label: "g" },
    gram: { category: "mass", toBase: 1, label: "g" },
    grams: { category: "mass", toBase: 1, label: "g" },
    kg: { category: "mass", toBase: 1000, label: "kg" },
    kilogram: { category: "mass", toBase: 1000, label: "kg" },
    kilograms: { category: "mass", toBase: 1000, label: "kg" },
    oz: { category: "mass", toBase: 28.349523125, label: "oz" },
    ounce: { category: "mass", toBase: 28.349523125, label: "oz" },
    ounces: { category: "mass", toBase: 28.349523125, label: "oz" },
    lb: { category: "mass", toBase: 453.59237, label: "lb" },
    lbs: { category: "mass", toBase: 453.59237, label: "lb" },
    pound: { category: "mass", toBase: 453.59237, label: "lb" },
    pounds: { category: "mass", toBase: 453.59237, label: "lb" },

    // Data (base: byte, binary 1024)
    b: { category: "data", toBase: 1, label: "B" },
    byte: { category: "data", toBase: 1, label: "B" },
    bytes: { category: "data", toBase: 1, label: "B" },
    kb: { category: "data", toBase: 1024, label: "KB" },
    mb: { category: "data", toBase: 1024 ** 2, label: "MB" },
    gb: { category: "data", toBase: 1024 ** 3, label: "GB" },
    tb: { category: "data", toBase: 1024 ** 4, label: "TB" },

    // Time (base: second)
    ms: { category: "time", toBase: 0.001, label: "ms" },
    s: { category: "time", toBase: 1, label: "s" },
    sec: { category: "time", toBase: 1, label: "s" },
    secs: { category: "time", toBase: 1, label: "s" },
    second: { category: "time", toBase: 1, label: "s" },
    seconds: { category: "time", toBase: 1, label: "s" },
    min: { category: "time", toBase: 60, label: "min" },
    mins: { category: "time", toBase: 60, label: "min" },
    minute: { category: "time", toBase: 60, label: "min" },
    minutes: { category: "time", toBase: 60, label: "min" },
    h: { category: "time", toBase: 3600, label: "h" },
    hr: { category: "time", toBase: 3600, label: "h" },
    hrs: { category: "time", toBase: 3600, label: "h" },
    hour: { category: "time", toBase: 3600, label: "h" },
    hours: { category: "time", toBase: 3600, label: "h" },
    d: { category: "time", toBase: 86400, label: "d" },
    day: { category: "time", toBase: 86400, label: "d" },
    days: { category: "time", toBase: 86400, label: "d" },
    wk: { category: "time", toBase: 604800, label: "wk" },
    week: { category: "time", toBase: 604800, label: "wk" },
    weeks: { category: "time", toBase: 604800, label: "wk" },
};

type TempUnit = "c" | "f" | "k";

function parseTempUnit(raw: string): TempUnit | null {
    switch (raw.toLowerCase()) {
        case "c":
        case "°c":
        case "celsius":
            return "c";
        case "f":
        case "°f":
        case "fahrenheit":
            return "f";
        case "k":
        case "kelvin":
            return "k";
        default:
            return null;
    }
}

function convertTemp(value: number, from: TempUnit, to: TempUnit): number {
    let celsius = value;
    if (from === "f") celsius = ((value - 32) * 5) / 9;
    else if (from === "k") celsius = value - 273.15;

    if (to === "f") return (celsius * 9) / 5 + 32;
    if (to === "k") return celsius + 273.15;
    return celsius;
}

function tempLabel(unit: TempUnit): string {
    if (unit === "c") return "°C";
    if (unit === "f") return "°F";
    return "K";
}

/**
 * Formats finite floating-point results cleanly while suppressing IEEE-754
 * representation artifacts such as `0.1 + 0.2 = 0.30000000000000004`.
 */
export function formatNumber(value: number): string {
    if (!Number.isFinite(value)) return "";
    if (Object.is(value, -0)) value = 0;

    // Snap tiny floating-point noise near zero
    if (Math.abs(value) < 1e-12 && value !== 0) {
        return value.toExponential(4);
    }

    const rounded = Number(value.toPrecision(12));
    if (Math.abs(rounded) >= 1e15 || (Math.abs(rounded) < 1e-6 && rounded !== 0)) {
        return rounded.toExponential(6).replace(/\.?0+e/, "e");
    }
    return String(rounded);
}

function tokenize(input: string): Token[] | null {
    const tokens: Token[] = [];
    let i = 0;

    while (i < input.length) {
        const ch = input[i];
        if (/\s/.test(ch)) {
            i++;
            continue;
        }

        // Base-prefixed integers: 0x..., 0b..., 0o...
        if (ch === "0" && i + 1 < input.length && /[xXbBoO]/.test(input[i + 1])) {
            const prefix = input[i + 1].toLowerCase();
            let end = i + 2;
            const digitRegex =
                prefix === "x"
                    ? /[0-9a-fA-F_]/
                    : prefix === "b"
                      ? /[01_]/
                      : /[0-7_]/;
            while (end < input.length && digitRegex.test(input[end])) {
                end++;
            }
            const digits = input.slice(i + 2, end).replace(/_/g, "");
            if (!digits) return null;
            const radix = prefix === "x" ? 16 : prefix === "b" ? 2 : 8;
            tokens.push({ type: "number", value: parseInt(digits, radix) });
            i = end;
            continue;
        }

        // Decimal numbers
        if (/[0-9]/.test(ch) || (ch === "." && i + 1 < input.length && /[0-9]/.test(input[i + 1]))) {
            let end = i;
            let seenDot = false;
            while (end < input.length) {
                const c = input[end];
                if (/[0-9_]/.test(c)) {
                    end++;
                } else if (c === "." && !seenDot) {
                    seenDot = true;
                    end++;
                } else {
                    break;
                }
            }
            const numStr = input.slice(i, end).replace(/_/g, "");
            const value = Number(numStr);
            if (!Number.isFinite(value)) return null;

            // Check for percentage suffix (e.g. 15%) when not followed by a number/paren/ident
            let isPercent = false;
            if (end < input.length && input[end] === "%") {
                const nextNonSpace = input.slice(end + 1).trimStart()[0];
                if (!nextNonSpace || /[+\-*/^),]/.test(nextNonSpace)) {
                    isPercent = true;
                    end++;
                }
            }

            tokens.push({ type: "number", value, isPercent });
            i = end;
            continue;
        }

        // Identifiers (functions & constants)
        if (/[a-zA-Z]/.test(ch)) {
            let end = i + 1;
            while (end < input.length && /[a-zA-Z0-9]/.test(input[end])) {
                end++;
            }
            tokens.push({
                type: "ident",
                value: input.slice(i, end).toLowerCase(),
            });
            i = end;
            continue;
        }

        if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%" || ch === "^") {
            tokens.push({ type: "op", value: ch });
            i++;
            continue;
        }
        if (ch === "×") {
            tokens.push({ type: "op", value: "*" });
            i++;
            continue;
        }
        if (ch === "÷") {
            tokens.push({ type: "op", value: "/" });
            i++;
            continue;
        }
        if (ch === "(") {
            tokens.push({ type: "lparen" });
            i++;
            continue;
        }
        if (ch === ")") {
            tokens.push({ type: "rparen" });
            i++;
            continue;
        }
        if (ch === ",") {
            tokens.push({ type: "comma" });
            i++;
            continue;
        }

        return null;
    }

    return tokens;
}

class Parser {
    private pos = 0;

    constructor(private readonly tokens: Token[]) {}

    private peek(): Token | undefined {
        return this.tokens[this.pos];
    }

    private consume(): Token {
        return this.tokens[this.pos++];
    }

    parse(): number | null {
        if (this.tokens.length === 0) return null;
        const val = this.parseAddSub();
        if (val === null || this.pos !== this.tokens.length) return null;
        return Number.isFinite(val) ? val : null;
    }

    private parseAddSub(): number | null {
        let left = this.parseMulDiv();
        if (left === null) return null;

        while (true) {
            const tok = this.peek();
            if (tok?.type === "op" && (tok.value === "+" || tok.value === "-")) {
                this.consume();
                const nextTok = this.peek();
                const rightIsStandalonePercent =
                    nextTok?.type === "number" &&
                    nextTok.isPercent === true &&
                    this.isAdditivePercentTerm();

                const right = this.parseMulDiv();
                if (right === null) return null;

                if (rightIsStandalonePercent) {
                    // e.g. 100 + 15% => 100 + (100 * 0.15)
                    left =
                        tok.value === "+"
                            ? left + left * right
                            : left - left * right;
                } else {
                    left = tok.value === "+" ? left + right : left - right;
                }
            } else {
                break;
            }
        }
        return left;
    }

    private isAdditivePercentTerm(): boolean {
        const after = this.tokens[this.pos + 1];
        if (!after) return true;
        return (
            after.type === "rparen" ||
            after.type === "comma" ||
            (after.type === "op" && (after.value === "+" || after.value === "-"))
        );
    }

    private parseMulDiv(): number | null {
        let left = this.parsePower();
        if (left === null) return null;

        while (true) {
            const tok = this.peek();
            if (tok?.type === "op" && (tok.value === "*" || tok.value === "/" || tok.value === "%")) {
                this.consume();
                const right = this.parsePower();
                if (right === null) return null;
                if (tok.value === "*") left *= right;
                else if (tok.value === "/") {
                    if (right === 0) return null;
                    left /= right;
                } else {
                    if (right === 0) return null;
                    left %= right;
                }
            } else if (tok?.type === "lparen" || tok?.type === "ident") {
                // Implicit multiplication: 2(3+4), 2pi, (2+1)(3+1)
                const right = this.parsePower();
                if (right === null) return null;
                left *= right;
            } else {
                break;
            }
        }
        return left;
    }

    private parsePower(): number | null {
        const base = this.parseUnary();
        if (base === null) return null;

        const tok = this.peek();
        if (tok?.type === "op" && tok.value === "^") {
            this.consume();
            const exp = this.parsePower();
            if (exp === null) return null;
            return Math.pow(base, exp);
        }
        return base;
    }

    private parseUnary(): number | null {
        const tok = this.peek();
        if (tok?.type === "op" && tok.value === "+") {
            this.consume();
            return this.parseUnary();
        }
        if (tok?.type === "op" && tok.value === "-") {
            this.consume();
            const inner = this.parseUnary();
            return inner === null ? null : -inner;
        }
        return this.parsePrimary();
    }

    private parsePrimary(): number | null {
        const tok = this.peek();
        if (!tok) return null;

        if (tok.type === "number") {
            this.consume();
            return tok.isPercent ? tok.value / 100 : tok.value;
        }

        if (tok.type === "ident") {
            this.consume();
            const fn = FUNCTIONS[tok.value];
            if (fn && this.peek()?.type === "lparen") {
                this.consume(); // '('
                const args: number[] = [];
                if (this.peek()?.type !== "rparen") {
                    while (true) {
                        const arg = this.parseAddSub();
                        if (arg === null) return null;
                        args.push(arg);
                        if (this.peek()?.type === "comma") {
                            this.consume();
                        } else {
                            break;
                        }
                    }
                }
                if (this.peek()?.type !== "rparen") return null;
                this.consume(); // ')'
                if (args.length === 0) return null;
                return fn(...args);
            }
            if (tok.value in CONSTANTS) {
                return CONSTANTS[tok.value];
            }
            return null;
        }

        if (tok.type === "lparen") {
            this.consume();
            const inner = this.parseAddSub();
            if (inner === null || this.peek()?.type !== "rparen") return null;
            this.consume();
            return inner;
        }

        return null;
    }
}

function evaluateExpression(expr: string): number | null {
    const tokens = tokenize(expr);
    if (!tokens || tokens.length === 0) return null;
    return new Parser(tokens).parse();
}

function tryBaseConversion(input: string): CalcResult | null {
    const match = input.match(/^(.+?)\s+(?:to|in|as)\s+(hex|bin|oct|dec)$/i);
    if (!match) return null;

    const value = evaluateExpression(match[1].trim());
    if (value === null || !Number.isInteger(value)) return null;

    const target = match[2].toLowerCase();
    const neg = value < 0 ? "-" : "";
    const abs = Math.abs(value);

    let formatted: string;
    if (target === "hex") formatted = `${neg}0x${abs.toString(16)}`;
    else if (target === "bin") formatted = `${neg}0b${abs.toString(2)}`;
    else if (target === "oct") formatted = `${neg}0o${abs.toString(8)}`;
    else formatted = String(value);

    return { display: formatted, copyValue: formatted, tag: "base" };
}

function tryUnitConversion(input: string): CalcResult | null {
    const match = input.match(
        /^(.+?)\s*(°?[a-zA-Z]+)\s+(?:to|in|as)\s+(°?[a-zA-Z]+)$/i,
    );
    if (!match) return null;

    const rawExpr = match[1].trim();
    const fromRaw = match[2].trim();
    const toRaw = match[3].trim();

    const value = evaluateExpression(rawExpr);
    if (value === null) return null;

    const fromTemp = parseTempUnit(fromRaw);
    const toTemp = parseTempUnit(toRaw);
    if (fromTemp && toTemp) {
        const converted = convertTemp(value, fromTemp, toTemp);
        const num = formatNumber(converted);
        if (!num) return null;
        return {
            display: `${num} ${tempLabel(toTemp)}`,
            copyValue: num,
            tag: "unit",
        };
    }

    const fromUnit = LINEAR_UNITS[fromRaw.toLowerCase()];
    const toUnit = LINEAR_UNITS[toRaw.toLowerCase()];
    if (fromUnit && toUnit && fromUnit.category === toUnit.category) {
        const converted = (value * fromUnit.toBase) / toUnit.toBase;
        const num = formatNumber(converted);
        if (!num) return null;
        return {
            display: `${num} ${toUnit.label}`,
            copyValue: num,
            tag: "unit",
        };
    }

    return null;
}

function tryPercentOf(input: string): CalcResult | null {
    const match = input.match(/^(.+?)%\s+of\s+(.+)$/i);
    if (!match) return null;

    const pct = evaluateExpression(match[1].trim());
    const total = evaluateExpression(match[2].trim());
    if (pct === null || total === null) return null;

    const formatted = formatNumber((pct / 100) * total);
    if (!formatted) return null;
    return { display: formatted, copyValue: formatted, tag: "calc" };
}

function looksLikeExplicitMath(input: string): boolean {
    if (/[+\-*/%^×÷()]/.test(input)) return true;
    if (/^0[xXbBoO][0-9a-fA-F_]+$/.test(input)) return true;
    if (/^\d+(?:\.\d+)?\s*(?:pi|tau)$/i.test(input)) return true;
    return false;
}

/**
 * Strips conversational lead-ins and translates common spoken math words into
 * arithmetic syntax so natural queries like "convert 72 f to c" or
 * "what is 12 times 8?" evaluate cleanly without requiring a `=` prefix.
 */
function normalizeNaturalMath(raw: string): string {
    let text = raw.trim().replace(/\?+$/, "").trim();

    // Strip natural-language lead-ins
    text = text.replace(
        /^(?:what(?:'s| is)|how much is|calculate|calc|compute|convert|evaluate)\s+/i,
        "",
    );

    // Handle "how many <to_unit> in <expr> <from_unit>"
    const howMany = text.match(
        /^how many\s+(°?[a-zA-Z]+)\s+(?:are\s+)?in\s+(.+?)\s*(°?[a-zA-Z]+)$/i,
    );
    if (howMany) {
        return `${howMany[2].trim()} ${howMany[3].trim()} to ${howMany[1].trim()}`;
    }

    // Spoken unary/binary math operators
    text = text
        .replace(/\bsquare root of\s+([0-9.]+)/gi, "sqrt($1)")
        .replace(/\bdivided by\b/gi, "/")
        .replace(/\bmultiplied by\b/gi, "*")
        .replace(/\btimes\b/gi, "*")
        .replace(/\bplus\b/gi, "+")
        .replace(/\bminus\b/gi, "-")
        .replace(/\bmod\b/gi, "%");

    return text.trim();
}

/**
 * Evaluates arithmetic expressions, percentages, base conversions, and unit conversions.
 */
export function evaluateQuery(raw: string): CalcResult | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const forced = trimmed.startsWith("=");
    const stripped = forced ? trimmed.slice(1).trim() : trimmed;
    if (!stripped) return null;

    const expr = normalizeNaturalMath(stripped);
    if (!expr) return null;

    const baseResult = tryBaseConversion(expr);
    if (baseResult) return baseResult;

    const unitResult = tryUnitConversion(expr);
    if (unitResult) return unitResult;

    const pctResult = tryPercentOf(expr);
    if (pctResult) return pctResult;

    if (!forced && !looksLikeExplicitMath(expr)) {
        return null;
    }

    const value = evaluateExpression(expr);
    if (value === null) return null;

    const formatted = formatNumber(value);
    if (!formatted) return null;

    return {
        display: formatted,
        copyValue: formatted,
        tag: "calc",
    };
}

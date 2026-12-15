declare module "bun:test" {
    export function describe(name: string, fn: () => void): void;
    export function test(name: string, fn: () => void | Promise<void>): void;
    export interface Matchers<T> {
        toBe(expected: unknown): void;
        toEqual(expected: unknown): void;
        toBeNull(): void;
        toBeUndefined(): void;
        toBeTruthy(): void;
        toBeFalsy(): void;
        toBeGreaterThan(expected: number): void;
        toBeLessThan(expected: number): void;
        toBeCloseTo(expected: number, precision?: number): void;
        toContain(expected: unknown): void;
        not: Matchers<T>;
    }
    export function expect<T>(actual: T): Matchers<T>;
}

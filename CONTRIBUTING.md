# Contributing to mofi

Thanks for your interest in contributing to **mofi**!

## Prerequisites

- **macOS** (Apple Silicon or Intel)
- [Bun](https://bun.sh/) (`>= 1.3`)
- [Rust](https://www.rust-lang.org/tools/install) (stable toolchain with `rustfmt` and `clippy`)
- [Tauri CLI v2](https://tauri.app/v2/guides/getting-started/prerequisites/)

## Local Setup

```bash
git clone https://github.com/ronakpjain/mofi.git
cd mofi
bun install
bun run tauri dev
```

## Running Checks

Before opening a pull request, make sure every CI check passes locally:

```bash
# Frontend tests, type-checking, and production bundle
bun run test
bun run check
bun run build

# Rust formatting, clippy lints, and unit tests
cd src-tauri
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
```

## Intent Classifier Updates

If you add new launcher actions or natural-language phrasings:

1. Update the labeled dataset in `scripts/train_intent_classifier.ts` (and features in `src/lib/intent/features.ts` if needed).
2. Retrain and inspect 5-fold cross-validation accuracy:
   ```bash
   bun run train
   ```
3. Add regression tests in `src/lib/intent/classifier.test.ts` and run `bun run test`.

## Commit Style

Use single-line Conventional Commits in the format:

```text
type(scope): subject
```

Examples:
- `feat(alias): support custom icon hints`
- `fix(files): preserve dotfile prefix during browsing`
- `docs(readme): add custom theme examples`
- `test(calc): cover negative temperature conversions`

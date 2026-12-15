<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="mofi — a lowercase m inside a peach search lens" width="112" height="112" />

# mofi

**A minimal, keyboard-first Spotlight replacement for macOS.**

[![CI](https://github.com/ronakpjain/mofi/actions/workflows/ci.yml/badge.svg)](https://github.com/ronakpjain/mofi/actions/workflows/ci.yml)
[![Release macOS](https://github.com/ronakpjain/mofi/actions/workflows/release-macos.yml/badge.svg)](https://github.com/ronakpjain/mofi/actions/workflows/release-macos.yml)
[![Version](https://img.shields.io/badge/version-2.4.0-fab387?style=flat&labelColor=1e1e2e)](CHANGELOG.md)
[![Platform](https://img.shields.io/badge/platform-macOS%20(arm64%20%7C%20x86__64)-cba6f7?style=flat&labelColor=1e1e2e)](#installation)
[![License: MIT](https://img.shields.io/badge/license-MIT-a6e3a1?style=flat&labelColor=1e1e2e)](LICENSE)

<br />

<img src="docs/screenshots/hero.png" alt="mofi launcher" width="600" />

</div>

---

## Overview

**mofi** is a fast, distraction-free macOS launcher built with [Svelte 5](https://svelte.dev/) and [Tauri v2](https://tauri.app/). It runs quietly in the menu bar with no Dock icon, opens geometrically centered on your active display with `Option+R`, and uses an offline natural-language intent classifier so you can type what you want without memorizing command prefixes.

## Visual Tour

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/fuzzy-search.png" alt="Fuzzy app search" />
      <p align="center"><sub><b>Fuzzy & Acronym Search</b> — <code>vsc</code> matches Visual Studio Code</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/calculator.png" alt="Natural-language calculator and unit converter" />
      <p align="center"><sub><b>Calculator & Unit Converter</b> — natural math, bases, and units</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/files.png" alt="File and folder browser" />
      <p align="center"><sub><b>File & Folder Browser</b> — browse paths or search files via Spotlight</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/alias.png" alt="Inline arbitrary-action alias creation" />
      <p align="center"><sub><b>Inline Aliases</b> — bind names to URLs, apps, files, sys, snippets, or shell</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="docs/screenshots/system.png" alt="Natural-language system actions" width="50%" />
      <p align="center"><sub><b>System Actions</b> — Lock Screen, Sleep, Dark Mode, Open Config, Reload, Quit</sub></p>
    </td>
  </tr>
</table>

---

## Features

### Natural-Language Intent Classifier
You do **not** need to memorize separate prefixes to use mofi. A lightweight offline multinomial logistic regression model (`src/lib/intent/`, 97.2% 5-fold CV accuracy, zero runtime dependencies) classifies free-form queries in real time into **app**, **calc**, **sys**, **file**, **search**, **cmd**, or **url**:

| Intent | Natural-language examples |
| --- | --- |
| **Apps** | `spotify`, `vsc`, `open slack`, `launch ghostty` |
| **Calculator & Converters** | `2 + 2`, `what is 15% of 240?`, `convert 72 f to c`, `how many km in 5 miles`, `255 to hex` |
| **Files & Folders** | `open downloads folder`, `find resume.pdf`, `locate notes`, `~/` |
| **Custom Aliases** | `alias github = url: https://github.com`, `alias dl = file: ~/Downloads`, `remove alias github` |
| **System Actions** | `turn on dark mode`, `lock my screen`, `put mac to sleep`, `edit mofi config`, `reload apps`, `quit mofi` |
| **Web Search & Translate** | `how to center a div`, `github tauri v2`, `youtube lofi`, `translate bonjour` |
| **Shell Commands** | `brew update`, `killall Finder`, `run git status` |
| **Direct URLs** | `github.com`, `localhost:3000`, `go to docs.rs/tauri` |

> Optional shorthand prefixes (`=`, `:`, `>`, `~/`, `/`, `g `, `gh `, `tr `) remain supported seamlessly.

### Application Search & Frecency
- Scans `/Applications`, `~/Applications`, `/System/Applications`, and `/System/Library/CoreServices` recursively without descending into `.app` bundles or hidden folders.
- Automatically watches application directories and `~/.config/mofi/` in the background, caching results and live-reloading whenever apps are installed, removed, or renamed (or when `mofi.toml` is edited).
- Ranks results using fuzzy subsequence/acronym scoring combined with persistent frecency history (`~/.config/mofi/history.json`).

### Calculator, Base, & Unit Converter
Safe, eval-free recursive-descent parser. Press `Enter` to copy the formatted result to your clipboard.
- **Arithmetic & functions:** `+`, `-`, `*`, `/`, `%`, `^`, implicit multiplication (`2(3+4)`, `2pi`), `sqrt`, `cbrt`, `abs`, `sin`, `cos`, `tan`, `log`, `log2`, `ln`, `round`, `floor`, `ceil`, `min`, `max`, `pow`, `pi`, `e`, `tau`.
- **Percentages:** `15% of 240`, `100 + 15%`, `200 - 25%`.
- **Programmer bases:** `0xff`, `0b1010 + 5`, `255 to hex`, `42 to bin`, `511 to oct`, `0xff to dec`.
- **Units:** temperature (`c`/`f`/`k`), length (`mm`/`cm`/`m`/`km`/`in`/`ft`/`yd`/`mi`), mass (`mg`/`g`/`kg`/`oz`/`lb`), binary data (`b`/`kb`/`mb`/`gb`/`tb`), and time (`ms`/`s`/`min`/`h`/`d`/`wk`).

### Arbitrary-Action Aliases
Create, update, or delete aliases straight from the launcher—mofi edits `~/.config/mofi/mofi.toml` in place while preserving your comments and other sections:

| Target scheme | Example | Action |
| --- | --- | --- |
| `url:` / `link:` (or bare `https://...`) | `alias github = url: https://github.com` | Open URL in default browser |
| `app:` | `alias editor = app: Visual Studio Code` | Launch app (`open -a` or bundle path) |
| `file:` / `path:` / `dir:` / `open:` | `alias dl = file: ~/Downloads` | Open path (`⌘↵` reveals in Finder) |
| `sys:` / `system:` | `alias night = sys: dark-mode` | Run built-in system action |
| `copy:` / `clip:` | `alias email = copy: me@example.com` | Copy snippet to clipboard |
| `search:` / `web:` | `alias rust = search: gh rust` | Open configured web search |
| `cmd:` / `sh:` / default | `alias Spotify = spicetify auto` | Execute detached shell command |

Aliases whose names match an installed app override that app's launch action automatically. Remove any alias with `remove alias <name>` or `unalias <name>`.

### File Browsing & Spotlight Search
- **Directory browser (`/` or `~`):** directories sort first, dotfiles appear when dot-prefixed (`~/.`), and `Tab` autocompletes folders.
- **Home file search:** natural phrases like `find resume.pdf` or `f notes` query macOS Spotlight (`mdfind -onlyin ~`) while excluding noisy directories (`Library`, `node_modules`, `.git`, `target`, `Caches`).

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Option+R` | Toggle mofi on active monitor (configurable) |
| `↑` / `↓`, `Tab` / `Shift+Tab`, `Ctrl+N` / `Ctrl+P`, `Ctrl+J` / `Ctrl+K` | Navigate results |
| `Tab` *(on a folder)* | Autocomplete folder path |
| `Enter` | Launch app, open file/URL, run alias/command, save alias, or copy calculation |
| `Cmd+Enter` / `Option+Enter` | Reveal app or file in Finder, or copy selected value |
| `Cmd+C` | Copy selected item value (when no input text is highlighted) |
| `Ctrl+U` | Clear input |
| `Escape` | Hide mofi |

Clicking outside mofi hides it automatically; the menu bar tray icon offers **Show mofi**, **Reload Config**, and **Quit**.

---

## Installation

### Download Prebuilt Release
Grab the latest macOS `.dmg` for Apple Silicon (`aarch64`) or Intel (`x86_64`) from the [GitHub Releases](https://github.com/ronakpjain/mofi/releases) page, drag **mofi.app** into `/Applications`, and launch it.

### Build from Source

Prerequisites: **macOS**, [Bun](https://bun.sh/), [Rust](https://www.rust-lang.org/tools/install), and [Tauri CLI v2](https://tauri.app/v2/guides/getting-started/prerequisites/).

```bash
git clone https://github.com/ronakpjain/mofi.git
cd mofi
bun install

# Development mode
bun run tauri dev

# Production macOS bundle (.app / .dmg)
bun run tauri build
```

---

## Configuration

Primary configuration lives at `~/.config/mofi/mofi.toml` (run `open config` inside mofi to generate a starter file automatically).

- **Partial `[colors]`** overrides merge cleanly onto the default Catppuccin Mocha palette ([default_colors.toml](default_colors.toml)); legacy `~/.config/mofi/colors.toml` is still respected as a fallback.
- **Built-in `[searches]`** include `g` (Google), `ddg` (DuckDuckGo), `gh` (GitHub), `yt` (YouTube), `w` (Wikipedia), and `tr` (Google Translate), and can be extended or overridden with `{query}` templates.

```toml
# Global toggle shortcut (default: "Alt+R")
shortcut = "Alt+R"

# Fallback search engine key (default: "g")
default_search = "g"

[colors]
background = "#1e1e2e"
border = "#fab387"
text = "#fab387"
selected_bg = "#fab387"
selected_text = "#1e1e2e"

[aliases]
Spotify = "spicetify auto"
github = "url: https://github.com"
dl = "file: ~/Downloads"
night = "sys: dark-mode"
email = "copy: me@example.com"

[searches]
crates = "https://crates.io/search?q={query}"
mdn = "https://developer.mozilla.org/en-US/search?q={query}"
```

### Data Files
- `~/.config/mofi/mofi.toml` — primary user configuration
- `~/.config/mofi/colors.toml` — optional legacy color-only fallback
- `~/.config/mofi/history.json` — launch frequency and recency timestamps

---

## Architecture

```text
scripts/
└── train_intent_classifier.ts  # Offline softmax trainer + 5-fold CV for intent model

src/
├── routes/
│   ├── +page.svelte            # Main launcher UI, intent ranking, keyboard handling
│   └── global.css              # Hack Nerd Font @font-face and sculpted themed frame
└── lib/
    ├── intent/
    │   ├── features.ts         # Shared n-gram, structural, and context feature extractor
    │   ├── model.ts            # Trained pruned logistic regression weights
    │   └── classifier.ts       # Softmax inference + natural-language argument extractors
    ├── alias.ts                # Inline alias add/remove parser & arbitrary target router
    ├── calculator.ts           # Eval-free math, percentage, base, and unit converter
    ├── icons.ts                # Minimal theme-aware monochrome SVG icons
    ├── queries.ts              # Shell command, direct URL, and web search prefix parsers
    ├── search.ts               # Fuzzy subsequence matcher, frecency boost, highlight spans
    ├── system.ts               # Built-in macOS system action definitions
    └── types.ts                # Shared frontend/backend TypeScript interfaces

src-tauri/src/
├── main.rs                     # Binary entrypoint
├── lib.rs                      # Config, app discovery, window/tray/shortcut, Tauri commands
├── config_edit.rs              # Format-preserving [aliases] edits to ~/.config/mofi/mofi.toml
├── files.rs                    # Path browsing, Spotlight (mdfind) search, Finder open/reveal
├── history.rs                  # Persistent frecency storage (~/.config/mofi/history.json)
├── system.rs                   # macOS system action executors and starter config generator
└── watcher.rs                  # Background directory watcher & cached app registry
```

## Development & Contributing

```bash
bun run test          # Frontend unit tests (39 tests)
bun run check         # Svelte & TypeScript checks
bun run build         # Production frontend bundle
bun run train         # Retrain intent classifier model weights

cd src-tauri
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked   # Rust unit tests (24 tests)
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines and [CHANGELOG.md](CHANGELOG.md) for release history.

## License

Released under the [MIT License](LICENSE).

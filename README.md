# mofi

A minimal, keyboard-first Spotlight replacement for macOS.

**mofi** is built with [Svelte 5](https://svelte.dev/) and [Tauri v2](https://tauri.app/). It runs quietly in the macOS menu bar with no Dock icon, opens instantly via a global shortcut, and keeps a distraction-free terminal aesthetic (Hack Nerd Font + customizable Catppuccin Mocha colors).

> **Platform support:** macOS only (`aarch64` and `x86_64`).

---

## Features & Usage

### Natural-Language Intent Classifier
You do **not** need to memorize separate prefixes to use mofi. A lightweight offline multinomial logistic regression classifier (`src/lib/intent/`, trained with `bun scripts/train_intent_classifier.ts`) classifies your query in real time into **app**, **calc**, **sys**, **file**, **search**, **cmd**, or **url** and displays the active mode badge in the search bar:

- **Apps:** `spotify`, `vsc`, `open slack`, `launch ghostty`
- **Calculator & units:** `2 + 2`, `what is 15% of 240?`, `convert 72 f to c`, `how many km in 5 miles`, `255 to hex`
- **System actions:** `turn on dark mode`, `lock my screen`, `put mac to sleep`, `edit mofi config`, `reload apps`, `quit mofi`
- **Files & folders:** `open downloads folder`, `find resume.pdf`, `locate notes`, `~/`
- **Web search & translate:** `how to center a div`, `github tauri v2`, `youtube lofi`, `translate bonjour`
- **Custom aliases (any action):** `alias github = url: https://github.com`, `alias dl = file: ~/Downloads`, `alias night = sys: dark`, `alias email = copy: me@example.com`, `remove alias github` (auto-saved to `~/.config/mofi/mofi.toml`)
- **Shell commands:** `brew update`, `killall Finder`, `run git status`
- **Direct URLs:** `github.com`, `localhost:3000`, `go to docs.rs/tauri`

Optional shorthand prefixes (`=`, `:`, `>`, `~/`, `/`, `g `, `gh `, `tr `) continue to work seamlessly if you prefer them.

### 1. Application Search & Frecency
- Scans `/Applications`, `~/Applications`, `/System/Applications`, and `/System/Library/CoreServices` recursively without descending into `.app` bundles or hidden folders.
- **Fuzzy & acronym matching:** matches prefixes, substrings, camelCase, and word-boundary acronyms (for example, `vsc` → `Visual Studio Code`), underlining matched characters in place.
- **Frecency ranking:** frequently and recently launched apps, aliases, and system actions automatically rise to the top (persisted in `~/.config/mofi/history.json`).

### 2. Inline Calculator, Base Converter, & Unit Converter
Type any expression directly—or prefix with `=` to force evaluation—and press `Enter` to copy the result to your clipboard.

| Category | Examples |
| --- | --- |
| Arithmetic & precedence | `(2 + 3) * 4`, `2^10`, `2(3 + 4)`, `0.1 + 0.2` |
| Functions & constants | `sqrt(144)`, `cbrt(27)`, `abs(-9)`, `sin`, `cos`, `tan`, `log`, `log2`, `ln`, `round`, `floor`, `ceil`, `min`, `max`, `pow`, `=pi`, `2pi`, `=e`, `=tau` |
| Percentages | `15% of 240`, `100 + 15%`, `200 - 25%` |
| Programmer bases | `0xff`, `0b1010 + 5`, `255 to hex`, `0xff to dec`, `42 to bin`, `511 to oct` |
| Temperature | `72 f to c`, `100 c in f`, `0 c to k` |
| Length | `5 mi to km`, `180 cm in ft`, `12 in to mm`, `yd`, `m` |
| Mass | `180 lb to kg`, `500 g in oz`, `mg` |
| Data (binary 1024) | `1.5 gb to mb`, `2048 kb in mb`, `b`, `tb` |
| Time | `2 h to s`, `90 min in h`, `ms`, `d`, `wk` |

### 3. File Browsing & Spotlight Search
- **Path browsing (`/` or `~`):** type `~/` or `/etc/` to browse directories directly. Directories sort first, hidden files stay tucked away until you type a dot prefix (e.g. `~/.`), and `Tab` autocompletes the selected folder path into the input.
- **Spotlight file search (`f <query>`):** searches inside your home directory via macOS `mdfind`, filtering out noisy directories (`Library`, `node_modules`, `.git`, `target`, `Caches`).
- Press `Enter` to open with the default macOS handler, or `Cmd+Enter` / `Option+Enter` to reveal in Finder.

### 4. Web Search, Translations, & Direct URLs
- **Built-in search prefixes** (`<prefix> <query>`):
  - `g` — Google
  - `ddg` — DuckDuckGo
  - `gh` — GitHub
  - `yt` — YouTube
  - `w` — Wikipedia
  - `tr` — Google Translate (auto-detect → English)
- **Direct URLs:** type any `https://...`, `http://...`, `localhost:3000`, or bare domain (`github.com/ronakpjain/mofi`, `docs.rs/tauri`) to open it directly.
- **Fallback search:** when a non-empty query matches no local item, mofi offers a one-press search using `default_search` (defaults to `g`).

### 5. Custom Aliases (Arbitrary Actions) & Shell Commands
- **Add or update directly from mofi:** type `alias <name> = <target>` (or `add alias <name> -> <target>`, `alias <name> to <target>`, or `alias <name> <target>`) and press `Enter`. mofi saves the entry straight into `~/.config/mofi/mofi.toml` (preserving comments and other sections) and reloads immediately.
- **Supported alias target types:**
  - `url:` (or bare `https://...`) — open a URL (`alias github = url: https://github.com`)
  - `app:` — launch an app (`alias editor = app: Visual Studio Code`)
  - `file:` / `path:` / `dir:` / `open:` — open a file or folder (`alias dl = file: ~/Downloads`; `Cmd+Enter` reveals in Finder)
  - `sys:` / `system:` — run a built-in system action (`alias night = sys: dark-mode`, `sys: lock`, `sys: sleep`, `sys: config`, `sys: reload`, `sys: quit`)
  - `copy:` / `clip:` — copy a snippet to the clipboard (`alias email = copy: me@example.com`)
  - `search:` / `web:` — run a web search (`alias rust = search: gh rust`)
  - `cmd:` / `sh:` / default — execute any shell command (`Spotify = "spicetify auto"`)
- **Remove directly from mofi:** type `remove alias <name>` (or `delete alias <name>` / `unalias <name>`) and press `Enter`.
- **App overrides:** an entry under `[aliases]` whose name matches an installed app (case-insensitive) replaces its launch action without duplicating the entry.
- **One-off shell commands:** type commands directly (`brew update`, `killall Finder`) or prefix with `>` / `$` / `run` to execute in a detached login shell (`/bin/zsh -lc`).

### 6. Built-in System Actions
Type `:` to list all system actions (or search them directly by name/keyword):

| Action | Trigger examples | Behavior |
| --- | --- | --- |
| Lock Screen | `:lock` | Sleeps the display immediately (`pmset displaysleepnow`) |
| Sleep | `:sleep` | Puts the Mac to sleep (`pmset sleepnow`) |
| Toggle Dark Mode | `:dark`, `:theme` | Toggles macOS Light/Dark appearance |
| Open Config | `:config`, `:toml` | Creates a starter `~/.config/mofi/mofi.toml` if missing and opens it |
| Reload Config & Apps | `:reload` | Reloads apps, colors, aliases, searches, and history in place |
| Quit mofi | `:quit` | Exits the background launcher |

---

## Keyboard Shortcuts & Tray Menu

| Shortcut | Action |
| --- | --- |
| `Option+R` | Toggle mofi window (configurable via `shortcut`) |
| `↑` / `↓`, `Tab` / `Shift+Tab`, `Ctrl+N` / `Ctrl+P`, `Ctrl+J` / `Ctrl+K` | Move selection |
| `Tab` (on a directory in `/` or `~` mode) | Autocomplete folder path |
| `Enter` | Launch app, open file/URL, run alias/command, or copy calculation |
| `Cmd+Enter` / `Option+Enter` | Reveal app or file in Finder, or copy selected value |
| `Cmd+C` | Copy selected item value (when no input text is highlighted) |
| `Ctrl+U` | Clear input |
| `Escape` | Hide mofi |

Clicking the menu bar tray icon also provides **Show mofi**, **Reload Config**, and **Quit**. Clicking outside the window automatically hides it, and reopening refreshes apps and config.

---

## Configuration

Primary configuration lives at `~/.config/mofi/mofi.toml`.

- **Partial `[colors]`:** omit any color key to inherit the default Catppuccin Mocha value (see [default_colors.toml](default_colors.toml)).
- **Legacy fallback:** if `[colors]` is omitted from `mofi.toml`, mofi falls back to `~/.config/mofi/colors.toml`.
- **Custom `[searches]`:** merge onto the built-in prefixes; use `{query}` as the URL-encoded query placeholder.
- **Shortcut changes:** changing `shortcut` takes effect the next time mofi starts; invalid shortcuts safely fall back to `Alt+R`.

```toml
# Global toggle shortcut (default: "Alt+R")
shortcut = "Alt+R"

# Fallback search engine key when nothing matches locally (default: "g")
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
- `~/.config/mofi/history.json` — launch count and timestamps for frecency ranking

---

## Development & Building

### Prerequisites
- [Bun](https://bun.sh/) (package manager, frontend test runner, and build tool)
- [Rust](https://www.rust-lang.org/tools/install) (stable toolchain)
- [Tauri CLI v2](https://tauri.app/v2/guides/getting-started/prerequisites/)

### Commands

```bash
# Install frontend dependencies
git clone https://github.com/ronakpjain/mofi.git
cd mofi
bun install

# Run full desktop app in development mode
bun run tauri dev

# Run frontend-only dev server
bun run dev

# Build production macOS bundle (.app / .dmg)
bun run tauri build
```

### Testing & Linting

```bash
# Retrain the intent classifier model weights (optional)
bun scripts/train_intent_classifier.ts

# Frontend unit tests, type-checking, and production bundle
bun test
bun run check
bun run build

# Rust formatting, clippy lints, and unit tests
cd src-tauri
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
```

---

## Architecture

```text
scripts/
└── train_intent_classifier.ts # Offline softmax trainer + 5-fold CV for intent model

src/
├── routes/
│   ├── +page.svelte           # Main launcher UI, intent ranking, and keyboard handling
│   └── global.css             # Hack Nerd Font @font-face and themed window border
└── lib/
    ├── intent/
    │   ├── features.ts        # Shared n-gram, structural, and context feature extractor
    │   ├── model.ts           # Trained pruned logistic regression weights
    │   └── classifier.ts      # Softmax inference + natural-language argument extractors
    ├── alias.ts               # Inline alias add/update/remove query parser
    ├── search.ts              # Fuzzy subsequence matcher, frecency boost, highlight spans
    ├── calculator.ts          # Eval-free math, percentage, base, and unit converter
    ├── queries.ts             # Shell command, direct URL, and web search prefix parsers
    ├── system.ts              # Built-in macOS system action definitions
    └── types.ts               # Shared frontend/backend TypeScript interfaces

src-tauri/src/
├── main.rs                # Binary entrypoint
├── lib.rs                 # Config loading, app discovery, window/tray/shortcut, Tauri commands
├── config_edit.rs         # Format-preserving [aliases] edits to ~/.config/mofi/mofi.toml
├── history.rs             # Persistent frecency storage (~/.config/mofi/history.json)
├── files.rs               # Path browsing, Spotlight (mdfind) search, and Finder open/reveal
└── system.rs              # macOS system action executors and starter config generator
```

## License

MIT

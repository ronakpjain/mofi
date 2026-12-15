# mofi

A minimal, keyboard-first Spotlight replacement for macOS.

## Overview

**mofi** is an open-source launcher built with [Svelte](https://svelte.dev/) and [Tauri v2](https://tauri.app/), designed to stay fast, lightweight, and distraction-free.

## Features

- **Fuzzy app search & frecency ranking** — matches acronyms (`vsc` → Visual Studio Code), highlights matched characters, scans `/Applications`, `~/Applications`, `/System/Applications`, and CoreServices, and boosts frequently/recently launched items.
- **Inline calculator & converters** — arithmetic (`(2 + 3) * 4`, `sqrt(144)`), percentages (`15% of 240`, `100 + 15%`), programmer bases (`255 to hex`, `0xff`), and unit conversions (`72 f to c`, `1.5 gb to mb`, `5 mi to km`). Press `Enter` to copy the result.
- **File browsing & Spotlight search** — type `/` or `~` to browse directories (`Tab` completes folders), or `f <query>` to search files in your home folder.
- **Web search, translations, & direct URLs** — built-in prefixes (`g`, `ddg`, `gh`, `yt`, `w`, `tr`), direct URL/domain launching (`github.com`, `localhost:3000`), and fallback web search.
- **Custom aliases & shell commands** — override app launches or define standalone aliases in `mofi.toml`, or run one-off commands with `> <cmd>`.
- **System actions** — type `:` (or search directly) for Lock Screen, Sleep, Toggle Dark Mode, Open Config, Reload Config & Apps, and Quit.

## Shortcuts

| Key | Action |
| --- | --- |
| `Option+R` | Toggle mofi (configurable) |
| `↑` / `↓`, `Tab` / `Shift+Tab`, `Ctrl+N` / `Ctrl+P`, `Ctrl+J` / `Ctrl+K` | Navigate results |
| `Tab` (on a directory in `/` or `~` mode) | Autocomplete folder path |
| `Enter` | Launch / open / copy calculation |
| `Cmd+Enter` / `Option+Enter` | Reveal app or file in Finder (or copy value) |
| `Cmd+C` | Copy selected item value to clipboard |
| `Ctrl+U` | Clear input |
| `Escape` | Hide mofi |

## Prerequisites

- [Bun](https://bun.sh/) (recommended package manager/runtime)
- [Rust](https://www.rust-lang.org/tools/install) (required by Tauri)
- [Tauri CLI v2](https://tauri.app/v2/guides/getting-started/prerequisites/)

> This app is macOS-only.

## Installation & Development

```bash
git clone https://github.com/ronakpjain/mofi.git
cd mofi
bun install
bun run tauri dev
```

Frontend-only dev server:

```bash
bun run dev
```

Build for production:

```bash
bun run tauri build
```

## Configuration

Primary config lives at `~/.config/mofi/mofi.toml` (colors still fall back to `~/.config/mofi/colors.toml` if omitted; partial `[colors]` overrides merge with the defaults).

```toml
shortcut = "Alt+R"
default_search = "g"

[colors]
background = "#1e1e2e"
border = "#fab387"
text = "#fab387"
selected_bg = "#fab387"
selected_text = "#1e1e2e"

[aliases]
Spotify = "spicetify auto"
Dotfiles = "open ~/.config"

[searches]
crates = "https://crates.io/search?q={query}"
```

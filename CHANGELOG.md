# Changelog

All notable changes to **mofi** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.4.0] - 2026-12-15

### Added
- Background application directory and config watcher (`src-tauri/src/watcher.rs`) with an in-memory `AppRegistry` cache that automatically detects newly installed, removed, or renamed `.app` bundles (including in `~/Applications` and subfolders) and hot-reloads `~/.config/mofi/mofi.toml` edits in real time.

## [2.3.0] - 2026-12-15

### Changed
- Redesigned the launcher UI with a flexbox layout, ambient top glow, recessed search bar, semantic monochrome SVG icons, luminous selected row styling, and a contextual `<kbd>` shortcut status bar with live result counter.

## [2.2.0] - 2026-12-15

### Added
- Arbitrary action targets for `[aliases]` entries: `url:`, `app:`, `file:`/`path:`/`dir:`/`open:`, `sys:`/`system:`, `copy:`/`clip:`, `search:`/`web:`, and `cmd:`/`sh:` (default shell).
- Tilde (`~`) expansion in `open_path` and `launch_app_target` for opening apps by name or bundle path.

## [2.1.0] - 2026-12-15

### Added
- Inline alias creation, updating, and removal directly inside mofi (`alias <name> = <target>`, `remove alias <name>`, `unalias <name>`), written safely to `~/.config/mofi/mofi.toml` while preserving comments and other sections.

## [2.0.0] - 2026-12-15

### Added
- Offline trained multinomial logistic regression intent classifier (`src/lib/intent/`) classifying free-form natural-language queries across `app`, `calc`, `system`, `file`, `search`, `shell`, and `url` without requiring separate prefixes.
- Natural-language math and unit conversion normalization (`what is 15% of 240?`, `convert 72 f to c`, `how many km in 5 miles`).
- Themed peach border around the 600×300 rounded launcher window.

## [1.1.0] - 2026-12-15

### Added
- Distinct per-row badges and live input mode indicator distinguishing apps, search, calculator/unit/base conversions, files, shell commands, URLs, aliases, and system actions.

### Fixed
- Centered the launcher geometrically on the active cursor monitor instead of relying on AppKit's optical upper-third `NSWindow.center()`.

## [1.0.0] - 2026-12-14

### Added
- Fuzzy subsequence and acronym matching with inline match highlighting and persistent frecency ranking (`~/.config/mofi/history.json`).
- Safe, eval-free inline calculator supporting arithmetic, functions, percentages, programmer bases, and unit conversions.
- Directory browsing (`/` and `~` with `Tab` folder completion) and Spotlight-backed home file search (`f <query>`).
- Standalone `[aliases]`, one-off shell command execution (`>` / `$`), direct URL launching, and configurable web/translation `[searches]`.
- Built-in macOS system actions (Lock Screen, Sleep, Toggle Dark Mode, Open Config, Reload Config & Apps, Quit).
- Secondary shortcuts (`Cmd+Enter` reveal in Finder, `Cmd+C` copy value, `Ctrl+N`/`P`/`J`/`K` navigation, `Ctrl+U` clear).
- `~/Applications` discovery, auto-hide on blur, configurable global shortcut, partial `[colors]` overrides, and tray menu actions.

## [0.2.0] - 2026-03-23

### Added
- Background macOS agent mode with system tray icon and `Option+R` global shortcut.
- Unified `~/.config/mofi/mofi.toml` configuration with colors and app launch aliases.
- Recursive `.app` discovery across `/Applications`, `/System/Applications`, and `/System/Library/CoreServices`.
- Automated GitHub Actions CI and macOS release workflows.

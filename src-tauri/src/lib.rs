//! Core backend for **mofi**, a minimal keyboard-first macOS launcher.
//!
//! Responsibilities:
//! - Reading user configuration from `~/.config/mofi/mofi.toml` (with legacy
//!   `~/.config/mofi/colors.toml` fallback and partial color overrides).
//! - Discovering `.app` bundles across standard macOS application directories.
//! - Launching apps, custom aliases, shell commands, URLs, files, and macOS
//!   system actions while recording frecency history.
//! - Managing the borderless floating window, macOS menu bar tray icon, and
//!   configurable global toggle shortcut.

mod config_edit;
mod files;
mod history;
mod system;
mod watcher;

use files::FileEntry;
use history::LaunchHistory;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::Path;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::TrayIconBuilder,
    Emitter, Manager, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use watcher::AppRegistry;

fn default_background() -> String {
    "#1e1e2e".to_string()
}

fn default_border() -> String {
    "#fab387".to_string()
}

fn default_text() -> String {
    "#fab387".to_string()
}

fn default_selected_bg() -> String {
    "#fab387".to_string()
}

fn default_selected_text() -> String {
    "#1e1e2e".to_string()
}

/// Theme colors applied as CSS custom properties (`--background`, `--border`, etc.).
///
/// Each field defaults to the built-in Catppuccin Mocha palette so partial
/// `[colors]` sections in `mofi.toml` merge cleanly onto the defaults.
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct ColorConfig {
    /// Window and unselected pill background hex color.
    #[serde(default = "default_background")]
    pub background: String,
    /// Border hex color for the search input and result pills.
    #[serde(default = "default_border")]
    pub border: String,
    /// Foreground text hex color for the search input and unselected pills.
    #[serde(default = "default_text")]
    pub text: String,
    /// Background hex color for the currently highlighted pill.
    #[serde(default = "default_selected_bg")]
    pub selected_bg: String,
    /// Foreground text hex color for the currently highlighted pill.
    #[serde(default = "default_selected_text")]
    pub selected_text: String,
}

impl Default for ColorConfig {
    fn default() -> Self {
        Self {
            background: default_background(),
            border: default_border(),
            text: default_text(),
            selected_bg: default_selected_bg(),
            selected_text: default_selected_text(),
        }
    }
}

/// Raw user configuration deserialized from `~/.config/mofi/mofi.toml`.
#[derive(Deserialize, Serialize, Debug, Clone, Default)]
pub struct MofiConfig {
    /// Global shortcut string used to toggle the launcher (defaults to `"Alt+R"`).
    pub shortcut: Option<String>,
    /// Key in `searches` used for fallback web searches when no local item matches.
    pub default_search: Option<String>,
    /// Optional color palette overrides.
    pub colors: Option<ColorConfig>,
    /// Named shell commands that either override matching apps or appear as standalone aliases.
    pub aliases: Option<HashMap<String, String>>,
    /// Custom web search URL templates containing `{query}` placeholders.
    pub searches: Option<HashMap<String, String>>,
}

/// Resolved configuration payload sent to the Svelte frontend.
#[derive(Serialize, Debug, Clone)]
pub struct FrontendConfig {
    /// Fully resolved color theme.
    pub colors: ColorConfig,
    /// Configured aliases map (`name -> shell command`).
    pub aliases: HashMap<String, String>,
    /// Built-in web search engines merged with user `[searches]` overrides.
    pub searches: HashMap<String, String>,
    /// Validated fallback search engine prefix key.
    pub default_search: String,
}

/// Built-in web search and translation templates available out of the box.
fn default_searches() -> HashMap<String, String> {
    HashMap::from([
        (
            "g".to_string(),
            "https://www.google.com/search?q={query}".to_string(),
        ),
        (
            "ddg".to_string(),
            "https://duckduckgo.com/?q={query}".to_string(),
        ),
        (
            "gh".to_string(),
            "https://github.com/search?q={query}".to_string(),
        ),
        (
            "yt".to_string(),
            "https://www.youtube.com/results?search_query={query}".to_string(),
        ),
        (
            "w".to_string(),
            "https://en.wikipedia.org/w/index.php?search={query}".to_string(),
        ),
        (
            "tr".to_string(),
            "https://translate.google.com/?sl=auto&tl=en&text={query}&op=translate".to_string(),
        ),
    ])
}

/// Merges user-supplied `MofiConfig` values onto built-in defaults.
fn resolve_frontend_config(config: MofiConfig) -> FrontendConfig {
    let mut searches = default_searches();
    if let Some(custom) = config.searches {
        for (key, value) in custom {
            if !key.trim().is_empty() && !value.trim().is_empty() {
                searches.insert(key, value);
            }
        }
    }

    let default_search = config
        .default_search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && searches.contains_key(*s))
        .unwrap_or("g")
        .to_string();

    FrontendConfig {
        colors: config.colors.unwrap_or_default(),
        aliases: config.aliases.unwrap_or_default(),
        searches,
        default_search,
    }
}

/// Discovered macOS `.app` bundle metadata sent to the frontend.
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct AppInfo {
    /// Display name derived from the bundle filename without the `.app` suffix.
    pub name: String,
    /// Full filesystem path to the `.app` bundle.
    pub path: String,
}

/// Recursively discovers `.app` bundles under `dir`, skipping hidden directories
/// and never descending inside `.app` bundle internals.
fn find_apps_recursive(dir: &Path, apps: &mut Vec<AppInfo>) -> std::io::Result<()> {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();

            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                // If this is an .app bundle, add it
                if name.ends_with(".app") {
                    let app_name = name.trim_end_matches(".app").to_string();
                    let full_path = path.to_string_lossy().to_string();
                    apps.push(AppInfo {
                        name: app_name,
                        path: full_path,
                    });
                }
                // Recursively search subdirectories (but not inside .app bundles)
                else if path.is_dir() && !name.starts_with('.') {
                    // Avoid descending too deep into system directories
                    // but allow one level of nesting (e.g., Applications/Folder/App.app)
                    if let Ok(subdirs) = fs::read_dir(&path) {
                        let mut has_app = false;
                        for subentry in subdirs.flatten() {
                            let subpath = subentry.path();
                            if let Some(subname) = subpath.file_name().and_then(|n| n.to_str()) {
                                if subname.ends_with(".app") {
                                    has_app = true;
                                    let app_name = subname.trim_end_matches(".app").to_string();
                                    let full_path = subpath.to_string_lossy().to_string();
                                    apps.push(AppInfo {
                                        name: app_name,
                                        path: full_path,
                                    });
                                }
                            }
                        }
                        // Only recursively search if this directory didn't contain apps
                        if !has_app {
                            let _ = find_apps_recursive(&path, apps);
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

/// Scans all given application directories, deduplicates by bundle path, and
/// returns apps sorted case-insensitively by display name.
fn list_apps_in_dirs(app_dirs: &[PathBuf]) -> Vec<AppInfo> {
    let mut apps = Vec::new();
    let mut seen_paths = HashSet::new();

    for dir in app_dirs {
        let mut found = Vec::new();
        let _ = find_apps_recursive(dir, &mut found);
        for app in found {
            if seen_paths.insert(app.path.clone()) {
                apps.push(app);
            }
        }
    }

    // Sort case-insensitively by app name for consistent ordering
    apps.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.name.cmp(&b.name))
    });
    apps
}

/// Returns the standard macOS directories scanned for `.app` bundles.
fn default_app_dirs() -> Vec<PathBuf> {
    let mut app_dirs = vec![
        PathBuf::from("/Applications"),
        PathBuf::from("/System/Applications"),
        PathBuf::from("/System/Library/CoreServices"),
    ];

    if let Ok(home) = std::env::var("HOME") {
        app_dirs.push(PathBuf::from(home).join("Applications"));
    }

    app_dirs
}

/// Tauri command returning installed macOS applications from the watched
/// in-memory `AppRegistry`, rescanning immediately if any directory changed.
#[tauri::command]
fn list_apps(registry: tauri::State<'_, AppRegistry>) -> Vec<AppInfo> {
    registry.get_or_refresh()
}

/// Looks up an alias shell command for `app_name` using case-insensitive matching.
fn alias_command<'a>(config: &'a MofiConfig, app_name: &str) -> Option<&'a str> {
    config
        .aliases
        .as_ref()?
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(app_name))
        .map(|(_, command)| command.as_str())
}

/// Launches an installed `.app` bundle (or its configured `[aliases]` override)
/// and records the launch in frecency history.
#[tauri::command]
fn launch_app(app_path: String, app_name: String, app: tauri::AppHandle) -> Result<String, String> {
    let history_key = format!("app:{}", app_name.to_lowercase());
    let config = load_mofi_config();
    if let Some(target) = alias_command(&config, &app_name) {
        let result = execute_alias_override(target, &app)?;
        let _ = history::record_launch(&history_key);
        return Ok(result);
    }

    if !Path::new(&app_path).exists() {
        return Err(format!("App not found at '{}'", app_path));
    }

    let status = Command::new("open")
        .arg(&app_path)
        .status()
        .map_err(|e| format!("Failed to launch app: {}", e))?;

    if status.success() {
        let _ = history::record_launch(&history_key);
        Ok("App opened successfully".to_string())
    } else {
        Err("Failed to open app: exited with non-zero code".to_string())
    }
}

/// Launches a macOS application by bundle path or display name (`open -a`).
#[tauri::command]
fn launch_app_target(target: String) -> Result<String, String> {
    let trimmed = target.trim();
    if trimmed.is_empty() {
        return Err("Empty app target".to_string());
    }

    let status = if trimmed.starts_with('/') || trimmed.starts_with('~') {
        return files::open_path(trimmed, false);
    } else {
        Command::new("open")
            .arg("-a")
            .arg(trimmed)
            .status()
            .map_err(|e| format!("Failed to launch app '{}': {}", trimmed, e))?
    };

    if status.success() {
        Ok(format!("Launched {}", trimmed))
    } else {
        Err(format!("Failed to launch app '{}'", trimmed))
    }
}

/// Executes an `[aliases]` target value supporting `url:`, `app:`, `file:`,
/// `sys:`, `copy:`, and `cmd:` (default shell) schemes.
fn execute_alias_override(raw: &str, app: &tauri::AppHandle) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return open_url(trimmed.to_string());
    }

    if let Some((scheme, rest)) = trimmed.split_once(':') {
        let payload = rest.trim();
        match scheme.trim().to_ascii_lowercase().as_str() {
            "url" | "link" => {
                let normalized =
                    if payload.starts_with("https://") || payload.starts_with("http://") {
                        payload.to_string()
                    } else {
                        format!("https://{}", payload)
                    };
                return open_url(normalized);
            }
            "app" => return launch_app_target(payload.to_string()),
            "file" | "path" | "dir" | "open" => return files::open_path(payload, false),
            "sys" | "system" => {
                let lower = payload.to_ascii_lowercase();
                let normalized = match lower.as_str() {
                    "dark" | "light" | "darkmode" | "dark mode" | "theme" => "dark-mode",
                    "config" | "settings" | "open config" => "open-config",
                    "lock screen" | "lock-screen" => "lock",
                    "suspend" => "sleep",
                    "exit" => "quit",
                    other => other,
                };
                return system::run_system_action(normalized, app);
            }
            "copy" | "clip" => {
                copy_to_clipboard(payload.to_string())?;
                return Ok("Copied to clipboard".to_string());
            }
            "cmd" | "sh" | "shell" => return run_alias_command(payload),
            _ => {}
        }
    }

    run_alias_command(trimmed)
}

/// Returns the persisted frecency history map from `~/.config/mofi/history.json`.
#[tauri::command]
fn get_launch_history() -> LaunchHistory {
    history::load_history()
}

/// Records a launch event for a non-app item (such as a system action).
#[tauri::command]
fn record_launch(key: String) -> Result<(), String> {
    history::record_launch(&key)
}

/// Writes UTF-8 text to the macOS pasteboard via `pbcopy`.
#[tauri::command]
fn copy_to_clipboard(text: String) -> Result<(), String> {
    let mut child = Command::new("pbcopy")
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to invoke pbcopy: {}", e))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("Failed to write to pbcopy: {}", e))?;
    }

    let status = child
        .wait()
        .map_err(|e| format!("Failed to wait for pbcopy: {}", e))?;

    if status.success() {
        Ok(())
    } else {
        Err("pbcopy exited with non-zero status".to_string())
    }
}

/// Returns the resolved color theme (retained for backwards compatibility).
#[tauri::command]
fn load_color_config() -> ColorConfig {
    let config = load_mofi_config();
    config.colors.unwrap_or_default()
}

/// Returns the full resolved frontend configuration (colors, aliases, and searches).
#[tauri::command]
fn load_config() -> FrontendConfig {
    resolve_frontend_config(load_mofi_config())
}

/// Ensures only `http://` or `https://` URLs are passed to macOS `open`.
fn validate_http_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        Ok(trimmed)
    } else {
        Err(format!("Refusing to open non-http URL: '{}'", trimmed))
    }
}

/// Opens a validated `http://` or `https://` URL in the user's default browser.
#[tauri::command]
fn open_url(url: String) -> Result<String, String> {
    let valid_url = validate_http_url(&url)?;
    let status = Command::new("open")
        .arg(valid_url)
        .status()
        .map_err(|e| format!("Failed to open URL: {}", e))?;

    if status.success() {
        Ok("URL opened successfully".to_string())
    } else {
        Err("Failed to open URL: exited with non-zero code".to_string())
    }
}

/// Executes a user alias or `>` shell command in a detached login shell,
/// optionally recording the launch under `history_key`.
#[tauri::command]
fn run_shell_command(command: String, history_key: Option<String>) -> Result<String, String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("Empty shell command".to_string());
    }
    let result = run_alias_command(trimmed)?;
    if let Some(key) = history_key {
        let _ = history::record_launch(&key);
    }
    Ok(result)
}

/// Lists directory entries matching a `/` or `~` path query (capped at 25 results).
#[tauri::command]
fn browse_path(query: String) -> Vec<FileEntry> {
    files::list_path_entries(&query, 25)
}

/// Searches files under `$HOME` via macOS Spotlight (`mdfind`, capped at 20 results).
#[tauri::command]
fn search_files(query: String) -> Vec<FileEntry> {
    files::search_files(&query, 20)
}

/// Opens a filesystem path or reveals it in Finder when `reveal` is `true`.
#[tauri::command]
fn open_path(path: String, reveal: bool) -> Result<String, String> {
    files::open_path(&path, reveal)
}

/// Runs a built-in macOS system action (`lock`, `sleep`, `dark-mode`, `open-config`, `quit`).
#[tauri::command]
fn run_system_action(action: String, app: tauri::AppHandle) -> Result<String, String> {
    system::run_system_action(&action, &app)
}

/// Adds or updates an alias in `~/.config/mofi/mofi.toml`, preserving existing
/// comments and configuration sections.
#[tauri::command]
fn save_alias(name: String, command: String) -> Result<String, String> {
    config_edit::save_alias(&name, &command)
}

/// Removes an alias from `~/.config/mofi/mofi.toml` (case-insensitive).
#[tauri::command]
fn delete_alias(name: String) -> Result<bool, String> {
    config_edit::delete_alias(&name)
}

/// Loads `mofi.toml` (with `colors.toml` fallback) from the current `$HOME`.
fn load_mofi_config() -> MofiConfig {
    match std::env::var("HOME") {
        Ok(home) => load_mofi_config_from(Path::new(&home)),
        Err(_) => MofiConfig::default(),
    }
}

/// Loads configuration from `<home_dir>/.config/mofi/mofi.toml`, falling back
/// to legacy `<home_dir>/.config/mofi/colors.toml` if `[colors]` is omitted.
fn load_mofi_config_from(home_dir: &Path) -> MofiConfig {
    let mut config_path = home_dir.to_path_buf();
    config_path.push(".config/mofi/mofi.toml");

    let mut config = if let Ok(contents) = fs::read_to_string(&config_path) {
        toml::from_str::<MofiConfig>(&contents).unwrap_or_default()
    } else {
        MofiConfig::default()
    };

    if config.colors.is_none() {
        let mut colors_path = home_dir.to_path_buf();
        colors_path.push(".config/mofi/colors.toml");
        if let Ok(contents) = fs::read_to_string(&colors_path) {
            config.colors = toml::from_str::<ColorConfig>(&contents).ok();
        }
    }

    config
}

/// Spawns a detached shell command using `/bin/zsh -lc` on macOS so user
/// `PATH` additions (such as Homebrew) are available even when launched as a `.app`.
fn run_alias_command(command: &str) -> Result<String, String> {
    let shell = if Path::new("/bin/zsh").exists() {
        "/bin/zsh"
    } else {
        "sh"
    };
    let flag = if shell == "/bin/zsh" { "-lc" } else { "-c" };

    Command::new(shell)
        .arg(flag)
        .arg(command)
        .spawn()
        .map_err(|e| format!("Failed to run alias command: {}", e))?;

    Ok("Command executed successfully".to_string())
}

/// Computes the exact geometric top-left position to center a window on a monitor.
fn centered_window_position(
    monitor_pos: (i32, i32),
    monitor_size: (u32, u32),
    window_size: (u32, u32),
) -> (i32, i32) {
    let x = monitor_pos.0 + (monitor_size.0 as i32 - window_size.0 as i32) / 2;
    let y = monitor_pos.1 + (monitor_size.1 as i32 - window_size.1 as i32) / 2;
    (x, y)
}

/// Centers `window` geometrically on the monitor containing the cursor (falling
/// back to the window's current or primary monitor).
///
/// We avoid `window.center()` on macOS because `NSWindow.center()` places
/// windows in the upper third of the screen rather than the exact center.
fn center_window_on_active_monitor(window: &tauri::WebviewWindow) {
    let monitor = window
        .cursor_position()
        .ok()
        .and_then(|cursor| {
            let cx = cursor.x.round() as i32;
            let cy = cursor.y.round() as i32;
            window.available_monitors().ok()?.into_iter().find(|m| {
                let pos = m.position();
                let size = m.size();
                cx >= pos.x
                    && cx < pos.x + size.width as i32
                    && cy >= pos.y
                    && cy < pos.y + size.height as i32
            })
        })
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());

    if let (Some(monitor), Ok(win_size)) = (monitor, window.outer_size()) {
        let pos = monitor.position();
        let size = monitor.size();
        let (x, y) = centered_window_position(
            (pos.x, pos.y),
            (size.width, size.height),
            (win_size.width, win_size.height),
        );
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }
}

/// Re-centers, shows, and focuses the launcher window, then notifies the frontend
/// via `mofi://shown` so it can reset query state and refresh apps/config.
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        center_window_on_active_monitor(&window);
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("mofi://shown", ());
    }
}

/// Toggles the visibility of the main launcher window.
fn toggle_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_main_window(app);
        }
    }
}

/// Initializes and runs the Tauri desktop application.
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            // The main window must be created here so its WKWebView configuration can
            // be customized before WebKit creates the webview.
            let main_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == "main")
                .expect("main window config not found");

            let mut main_window_builder =
                tauri::WebviewWindowBuilder::from_config(app, main_config)?;

            use objc2::MainThreadMarker;
            use objc2_app_kit::NSWritingToolsBehavior;
            use objc2_web_kit::WKWebViewConfiguration;

            let mtm = MainThreadMarker::new().expect("must be on the main thread");
            let configuration = unsafe { WKWebViewConfiguration::new(mtm) };

            unsafe {
                configuration.setWritingToolsBehavior(NSWritingToolsBehavior::None);
            }

            main_window_builder = main_window_builder.with_webview_configuration(configuration);

            let main_window = main_window_builder.build()?;
            let blur_window = main_window.clone();
            main_window.on_window_event(move |event| {
                if let WindowEvent::Focused(false) = event {
                    let _ = blur_window.hide();
                }
            });

            // --- Background App & Config Auto-Reload Watcher ---
            let registry = AppRegistry::new(default_app_dirs());
            app.manage(registry.clone());
            watcher::spawn_background_watcher(app.handle().clone(), registry);

            // --- macOS Agent App (no dock icon) ---
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            // --- System Tray Setup ---
            let show_item = MenuItemBuilder::with_id("show", "Show mofi").build(app)?;
            let reload_item = MenuItemBuilder::with_id("reload", "Reload Config").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            let menu = MenuBuilder::new(app)
                .item(&show_item)
                .item(&reload_item)
                .separator()
                .item(&quit_item)
                .build()?;

            // Load tray icon from embedded PNG
            let tray_icon_bytes = include_bytes!("../icons/tray-icon.png");
            let img = image::load_from_memory(tray_icon_bytes)
                .expect("Failed to load tray icon")
                .into_rgba8();
            let width = img.width();
            let height = img.height();
            let rgba = img.into_raw();
            let icon = tauri::image::Image::new_owned(rgba, width, height);

            let _tray = TrayIconBuilder::new()
                .icon(icon)
                .icon_as_template(true)
                .menu(&menu)
                .tooltip("mofi")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_main_window(app),
                    "reload" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.emit("mofi://reload", ());
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            eprintln!("[mofi] Tray icon created");

            // --- Global Shortcut (configurable, default Option+R) ---
            let config = load_mofi_config();
            let configured_shortcut = config
                .shortcut
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Alt+R");

            let shortcut_handler =
                |app: &tauri::AppHandle,
                 _shortcut: &tauri_plugin_global_shortcut::Shortcut,
                 event: tauri_plugin_global_shortcut::ShortcutEvent| {
                    if event.state == ShortcutState::Pressed {
                        toggle_main_window(app);
                    }
                };

            if let Err(err) = app
                .global_shortcut()
                .on_shortcut(configured_shortcut, shortcut_handler)
            {
                eprintln!(
                    "[mofi] Failed to register shortcut '{}': {}. Falling back to Alt+R.",
                    configured_shortcut, err
                );
                if configured_shortcut != "Alt+R" {
                    app.global_shortcut()
                        .on_shortcut("Alt+R", shortcut_handler)?;
                }
            } else {
                eprintln!("[mofi] Global shortcut {} registered", configured_shortcut);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            launch_app,
            launch_app_target,
            list_apps,
            load_color_config,
            load_config,
            get_launch_history,
            record_launch,
            copy_to_clipboard,
            open_url,
            run_shell_command,
            browse_path,
            search_files,
            open_path,
            run_system_action,
            save_alias,
            delete_alias
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(name: &str) -> Self {
            static NEXT_ID: AtomicUsize = AtomicUsize::new(0);
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "mofi-test-{}-{}-{}",
                std::process::id(),
                name,
                id
            ));
            fs::create_dir(&path).unwrap();
            Self { path }
        }

        fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn write_config_file(home: &Path, file_name: &str, contents: &str) {
        let config_dir = home.join(".config/mofi");
        fs::create_dir_all(&config_dir).unwrap();
        fs::write(config_dir.join(file_name), contents).unwrap();
    }

    fn create_app_bundle(base: &Path, relative_path: &str) -> PathBuf {
        let path = base.join(relative_path);
        fs::create_dir_all(path.join("Contents")).unwrap();
        path
    }

    #[test]
    fn loads_colors_and_aliases_from_mofi_toml() {
        let home = TempDir::new("config");
        write_config_file(
            home.path(),
            "mofi.toml",
            r##"
[colors]
background = "#000000"
border = "#111111"
text = "#222222"
selected_bg = "#333333"
selected_text = "#444444"

[aliases]
Spotify = "spicetify auto"
"##,
        );

        let config = load_mofi_config_from(home.path());
        let colors = config.colors.expect("colors should be parsed");

        assert_eq!(colors.background, "#000000");
        assert_eq!(colors.border, "#111111");
        assert_eq!(colors.text, "#222222");
        assert_eq!(colors.selected_bg, "#333333");
        assert_eq!(colors.selected_text, "#444444");
        assert_eq!(
            config.aliases.unwrap().get("Spotify").map(String::as_str),
            Some("spicetify auto")
        );
    }

    #[test]
    fn falls_back_to_colors_toml_when_mofi_toml_has_no_colors() {
        let home = TempDir::new("fallback");
        write_config_file(
            home.path(),
            "mofi.toml",
            r#"
[aliases]
Notes = "open -a Notes"
"#,
        );
        write_config_file(
            home.path(),
            "colors.toml",
            r##"
background = "#abcdef"
border = "#123456"
text = "#fedcba"
selected_bg = "#654321"
selected_text = "#abcdef"
"##,
        );

        let config = load_mofi_config_from(home.path());
        let colors = config.colors.expect("legacy colors should load");

        assert_eq!(colors.background, "#abcdef");
        assert_eq!(colors.selected_text, "#abcdef");
        assert_eq!(
            config.aliases.unwrap().get("Notes").map(String::as_str),
            Some("open -a Notes")
        );
    }

    #[test]
    fn mofi_toml_colors_take_precedence_over_colors_toml() {
        let home = TempDir::new("precedence");
        write_config_file(
            home.path(),
            "mofi.toml",
            r##"
[colors]
background = "#111111"
border = "#222222"
text = "#333333"
selected_bg = "#444444"
selected_text = "#555555"
"##,
        );
        write_config_file(
            home.path(),
            "colors.toml",
            r##"
background = "#999999"
border = "#999999"
text = "#999999"
selected_bg = "#999999"
selected_text = "#999999"
"##,
        );

        let colors = load_mofi_config_from(home.path())
            .colors
            .expect("colors should load");

        assert_eq!(colors.background, "#111111");
        assert_eq!(colors.selected_text, "#555555");
    }

    #[test]
    fn invalid_config_falls_back_to_defaults() {
        let home = TempDir::new("invalid");
        write_config_file(home.path(), "mofi.toml", "not = [valid toml");

        let config = load_mofi_config_from(home.path());
        assert!(config.colors.is_none());
        assert!(config.aliases.is_none());

        let missing_home = home.path().join("missing");
        let config = load_mofi_config_from(&missing_home);
        assert!(config.colors.is_none());
        assert!(config.aliases.is_none());
    }

    #[test]
    fn finds_apps_recursively_without_descending_into_bundles_or_hidden_dirs() {
        let home = TempDir::new("apps");
        let alpha = create_app_bundle(home.path(), "Alpha.app");
        create_app_bundle(&alpha, "Contents/Helper.app");
        let beta = create_app_bundle(home.path(), "Utilities/Beta.app");
        let gamma = create_app_bundle(home.path(), "Vendor/Sub/Gamma.app");
        create_app_bundle(home.path(), ".hidden/Secret.app");
        fs::write(home.path().join("notes.txt"), "not an app").unwrap();

        let mut apps = Vec::new();
        find_apps_recursive(home.path(), &mut apps).unwrap();
        apps.sort_by(|a, b| a.name.cmp(&b.name));

        let names: Vec<&str> = apps.iter().map(|app| app.name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "Beta", "Gamma"]);

        let paths: Vec<&str> = apps.iter().map(|app| app.path.as_str()).collect();
        let expected = vec![
            alpha.to_string_lossy().to_string(),
            beta.to_string_lossy().to_string(),
            gamma.to_string_lossy().to_string(),
        ];
        assert_eq!(paths, expected);
    }

    #[test]
    fn finds_no_apps_in_missing_directory() {
        let home = TempDir::new("missing");
        let mut apps = Vec::new();

        find_apps_recursive(&home.path().join("does-not-exist"), &mut apps).unwrap();

        assert!(apps.is_empty());
    }

    #[test]
    fn alias_lookup_is_case_insensitive() {
        let config = MofiConfig {
            shortcut: None,
            default_search: None,
            colors: None,
            aliases: Some(HashMap::from([(
                "Spotify".to_string(),
                "spicetify auto".to_string(),
            )])),
            searches: None,
        };

        assert_eq!(alias_command(&config, "Spotify"), Some("spicetify auto"));
        assert_eq!(alias_command(&config, "spotify"), Some("spicetify auto"));
        assert_eq!(alias_command(&config, "SPOTIFY"), Some("spicetify auto"));
        assert_eq!(alias_command(&config, "Music"), None);
        assert_eq!(alias_command(&MofiConfig::default(), "Spotify"), None);
    }

    #[test]
    fn resolves_default_and_custom_web_searches() {
        let home = TempDir::new("searches");
        write_config_file(
            home.path(),
            "mofi.toml",
            r#"
default_search = "ddg"

[searches]
crates = "https://crates.io/search?q={query}"
g = "https://google.com/search?q={query}"
"#,
        );

        let resolved = resolve_frontend_config(load_mofi_config_from(home.path()));
        assert_eq!(resolved.default_search, "ddg");
        assert_eq!(
            resolved.searches.get("crates").map(String::as_str),
            Some("https://crates.io/search?q={query}")
        );
        assert_eq!(
            resolved.searches.get("g").map(String::as_str),
            Some("https://google.com/search?q={query}")
        );
        assert!(resolved.searches.contains_key("gh"));
        assert!(resolved.searches.contains_key("tr"));
    }

    #[test]
    fn validates_http_urls_only() {
        assert_eq!(
            validate_http_url("https://example.com").unwrap(),
            "https://example.com"
        );
        assert_eq!(
            validate_http_url("http://localhost:3000").unwrap(),
            "http://localhost:3000"
        );
        assert!(validate_http_url("file:///etc/passwd").is_err());
        assert!(validate_http_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn partial_colors_merge_with_defaults() {
        let home = TempDir::new("partial-colors");
        write_config_file(
            home.path(),
            "mofi.toml",
            r##"
shortcut = "Alt+Space"

[colors]
background = "#11111b"
border = "#cba6f7"
"##,
        );

        let config = load_mofi_config_from(home.path());
        assert_eq!(config.shortcut.as_deref(), Some("Alt+Space"));

        let colors = config.colors.expect("partial colors should parse");
        assert_eq!(colors.background, "#11111b");
        assert_eq!(colors.border, "#cba6f7");
        assert_eq!(colors.text, "#fab387");
        assert_eq!(colors.selected_bg, "#fab387");
        assert_eq!(colors.selected_text, "#1e1e2e");
    }

    #[test]
    fn list_apps_in_dirs_deduplicates_and_sorts_case_insensitively() {
        let dir1 = TempDir::new("apps-dir1");
        let dir2 = TempDir::new("apps-dir2");
        create_app_bundle(dir1.path(), "zed.app");
        create_app_bundle(dir1.path(), "Alpha.app");
        create_app_bundle(dir2.path(), "beta.app");

        let apps = list_apps_in_dirs(&[
            dir1.path().to_path_buf(),
            dir1.path().to_path_buf(),
            dir2.path().to_path_buf(),
        ]);

        let names: Vec<&str> = apps.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "beta", "zed"]);
    }

    #[test]
    fn centers_window_geometrically_on_monitor() {
        assert_eq!(
            centered_window_position((0, 0), (2560, 1600), (1200, 600)),
            (680, 500)
        );
        assert_eq!(
            centered_window_position((2560, 0), (1920, 1080), (600, 300)),
            (3220, 390)
        );
    }

    #[test]
    fn default_colors_match_theme() {
        let colors = ColorConfig::default();

        assert_eq!(colors.background, "#1e1e2e");
        assert_eq!(colors.border, "#fab387");
        assert_eq!(colors.text, "#fab387");
        assert_eq!(colors.selected_bg, "#fab387");
        assert_eq!(colors.selected_text, "#1e1e2e");
    }
}

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::path::PathBuf;
use std::process::Command;
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::TrayIconBuilder,
    Manager,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct ColorConfig {
    pub background: String,
    pub border: String,
    pub text: String,
    pub selected_bg: String,
    pub selected_text: String,
}

impl Default for ColorConfig {
    fn default() -> Self {
        Self {
            background: "#1e1e2e".to_string(),
            border: "#fab387".to_string(),
            text: "#fab387".to_string(),
            selected_bg: "#fab387".to_string(),
            selected_text: "#1e1e2e".to_string(),
        }
    }
}

#[derive(Deserialize, Serialize, Debug, Clone, Default)]
pub struct MofiConfig {
    pub colors: Option<ColorConfig>,
    pub aliases: Option<HashMap<String, String>>,
}

#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct AppInfo {
    pub name: String,
    pub path: String,
}

/// Recursively search for .app bundles in a directory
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

#[tauri::command]
fn list_apps() -> Vec<AppInfo> {
    let mut apps = Vec::new();

    let app_dirs = vec![
        PathBuf::from("/Applications"),
        PathBuf::from("/System/Applications"),
        PathBuf::from("/System/Library/CoreServices"),
    ];

    for dir in app_dirs {
        let _ = find_apps_recursive(&dir, &mut apps);
    }

    // Sort by app name for consistent ordering
    apps.sort_by(|a, b| a.name.cmp(&b.name));
    apps
}

fn alias_command<'a>(config: &'a MofiConfig, app_name: &str) -> Option<&'a str> {
    config
        .aliases
        .as_ref()?
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(app_name))
        .map(|(_, command)| command.as_str())
}

#[tauri::command]
fn launch_app(app_path: String, app_name: String) -> Result<String, String> {
    let config = load_mofi_config();
    if let Some(command) = alias_command(&config, &app_name) {
        return run_alias_command(command);
    }

    if !Path::new(&app_path).exists() {
        return Err(format!("App not found at '{}'", app_path));
    }

    let status = Command::new("open")
        .arg(&app_path)
        .status()
        .map_err(|e| format!("Failed to launch app: {}", e))?;

    if status.success() {
        Ok("App opened successfully".to_string())
    } else {
        Err("Failed to open app: exited with non-zero code".to_string())
    }
}

#[tauri::command]
fn load_color_config() -> ColorConfig {
    let config = load_mofi_config();
    config.colors.unwrap_or_default()
}

fn load_mofi_config() -> MofiConfig {
    match std::env::var("HOME") {
        Ok(home) => load_mofi_config_from(Path::new(&home)),
        Err(_) => MofiConfig::default(),
    }
}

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

fn run_alias_command(command: &str) -> Result<String, String> {
    Command::new("sh")
        .arg("-c")
        .arg(command)
        .spawn()
        .map_err(|e| format!("Failed to run alias command: {}", e))?;

    Ok("Command executed successfully".to_string())
}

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

            main_window_builder.build()?;

            // --- macOS Agent App (no dock icon) ---
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            // --- System Tray Setup ---
            let quit_item = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            let menu = MenuBuilder::new(app).item(&quit_item).build()?;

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
                .menu(&menu)
                .tooltip("mofi")
                .on_menu_event(|app, event| {
                    if event.id().as_ref() == "quit" {
                        app.exit(0);
                    }
                })
                .build(app)?;
            eprintln!("[mofi] Tray icon created");

            // --- Global Shortcut: Option+R ---
            app.global_shortcut()
                .on_shortcut("Alt+R", |app, _shortcut, event| {
                    eprintln!("[mofi] Shortcut triggered, state: {:?}", event.state);
                    if event.state == ShortcutState::Pressed {
                        if let Some(window) = app.get_webview_window("main") {
                            if window.is_visible().unwrap_or(false) {
                                let _ = window.hide();
                            } else {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    }
                })?;
            eprintln!("[mofi] Global shortcut Alt+R registered");

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            launch_app,
            list_apps,
            load_color_config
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
            fs::create_dir_all(&path).unwrap();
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
            colors: None,
            aliases: Some(HashMap::from([(
                "Spotify".to_string(),
                "spicetify auto".to_string(),
            )])),
        };

        assert_eq!(alias_command(&config, "Spotify"), Some("spicetify auto"));
        assert_eq!(alias_command(&config, "spotify"), Some("spicetify auto"));
        assert_eq!(alias_command(&config, "SPOTIFY"), Some("spicetify auto"));
        assert_eq!(alias_command(&config, "Music"), None);
        assert_eq!(alias_command(&MofiConfig::default(), "Spotify"), None);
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

//! Built-in macOS system actions exposed via the `:` command mode and inline search.
//!
//! Includes display lock, system sleep, Dark Mode toggling, creating/opening
//! `~/.config/mofi/mofi.toml`, and cleanly exiting the background agent.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Starter configuration written when the user runs "Open Config" without an
/// existing `~/.config/mofi/mofi.toml` file.
const DEFAULT_CONFIG_TEMPLATE: &str = r##"# mofi configuration

# Global toggle shortcut (default: Alt+R)
# shortcut = "Alt+R"

# Default fallback search engine key
# default_search = "g"

[colors]
background = "#1e1e2e"
border = "#fab387"
text = "#fab387"
selected_bg = "#fab387"
selected_text = "#1e1e2e"

[aliases]
# Spotify = "spicetify auto"

[searches]
# crates = "https://crates.io/search?q={query}"
"##;

/// Ensures `<home_dir>/.config/mofi/mofi.toml` exists, creating a commented
/// default template only when missing so existing user configs are never overwritten.
pub fn ensure_config_file_in(home_dir: &Path) -> Result<PathBuf, String> {
    let config_dir = home_dir.join(".config/mofi");
    let config_path = config_dir.join("mofi.toml");

    if !config_path.exists() {
        fs::create_dir_all(&config_dir)
            .map_err(|e| format!("Failed to create config directory: {}", e))?;
        fs::write(&config_path, DEFAULT_CONFIG_TEMPLATE)
            .map_err(|e| format!("Failed to create default config file: {}", e))?;
    }

    Ok(config_path)
}

/// Executes a named system action (`lock`, `sleep`, `dark-mode`, `open-config`, or `quit`).
pub fn run_system_action(action: &str, app: &tauri::AppHandle) -> Result<String, String> {
    match action {
        "lock" => run_command("pmset", &["displaysleepnow"]),
        "sleep" => run_command("pmset", &["sleepnow"]),
        "dark-mode" => run_command(
            "osascript",
            &[
                "-e",
                r#"tell application "System Events" to tell appearance preferences to set dark mode to not dark mode"#,
            ],
        ),
        "open-config" => {
            let home = std::env::var("HOME")
                .map(PathBuf::from)
                .map_err(|_| "HOME directory is not set".to_string())?;
            let path = ensure_config_file_in(&home)?;
            let path_str = path.to_string_lossy().to_string();
            run_command("open", &["-t", &path_str])
        }
        "quit" => {
            app.exit(0);
            Ok("Quitting mofi".to_string())
        }
        _ => Err(format!("Unknown system action: '{}'", action)),
    }
}

fn run_command(program: &str, args: &[&str]) -> Result<String, String> {
    let status = Command::new(program)
        .args(args)
        .status()
        .map_err(|e| format!("Failed to run '{}': {}", program, e))?;

    if status.success() {
        Ok(format!("Executed {}", program))
    } else {
        Err(format!("'{}' exited with non-zero status", program))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            static NEXT_ID: AtomicUsize = AtomicUsize::new(0);
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "mofi-system-test-{}-{}-{}",
                std::process::id(),
                name,
                id
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn creates_default_config_only_when_missing() {
        let home = TempDir::new("config");
        let created = ensure_config_file_in(&home.0).unwrap();
        assert!(created.exists());

        let contents = fs::read_to_string(&created).unwrap();
        assert!(contents.contains("[colors]"));
        assert!(contents.contains("[aliases]"));
        assert!(contents.contains("[searches]"));

        // Preserves existing config without overwriting
        fs::write(&created, "shortcut = \"Alt+Space\"\n").unwrap();
        let existing = ensure_config_file_in(&home.0).unwrap();
        assert_eq!(
            fs::read_to_string(&existing).unwrap(),
            "shortcut = \"Alt+Space\"\n"
        );
    }
}

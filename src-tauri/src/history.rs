//! Persistent launch history used to compute frecency rankings in the UI.
//!
//! Records are stored as a JSON map at `~/.config/mofi/history.json`, keyed by
//! normalized item identifier (for example `app:spotify`, `alias:dotfiles`, or
//! `sys:dark-mode`).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Frequency and recency metadata tracked for a single launcher item.
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq, Eq)]
pub struct LaunchEntry {
    /// Total number of times the item has been launched.
    pub count: u32,
    /// Unix timestamp (seconds since epoch) of the most recent launch.
    pub last_used: u64,
}

/// Map of item history keys to their recorded launch stats.
pub type LaunchHistory = HashMap<String, LaunchEntry>;

fn history_file_path(home_dir: &Path) -> PathBuf {
    home_dir.join(".config/mofi/history.json")
}

/// Returns the current wall-clock time as seconds since the Unix epoch.
pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Loads launch history from `<home_dir>/.config/mofi/history.json`.
///
/// Missing or unreadable/corrupt files safely fall back to an empty map so
/// history issues never prevent the launcher from starting.
pub fn load_history_from(home_dir: &Path) -> LaunchHistory {
    let path = history_file_path(home_dir);
    fs::read_to_string(path)
        .ok()
        .and_then(|contents| serde_json::from_str::<LaunchHistory>(&contents).ok())
        .unwrap_or_default()
}

/// Loads launch history for the current `$HOME` directory.
pub fn load_history() -> LaunchHistory {
    match std::env::var("HOME") {
        Ok(home) => load_history_from(Path::new(&home)),
        Err(_) => HashMap::new(),
    }
}

/// Increments the launch count and updates `last_used` for `key` under `home_dir`.
///
/// Creates `~/.config/mofi` automatically if it does not yet exist. Blank keys
/// are ignored as a no-op.
pub fn record_launch_in(home_dir: &Path, key: &str, now_secs: u64) -> Result<(), String> {
    let normalized = key.trim();
    if normalized.is_empty() {
        return Ok(());
    }

    let mut history = load_history_from(home_dir);
    let entry = history
        .entry(normalized.to_string())
        .or_insert(LaunchEntry {
            count: 0,
            last_used: now_secs,
        });
    entry.count = entry.count.saturating_add(1);
    entry.last_used = now_secs;

    let path = history_file_path(home_dir);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create mofi config directory: {}", e))?;
    }

    let serialized = serde_json::to_string_pretty(&history)
        .map_err(|e| format!("Failed to serialize launch history: {}", e))?;
    fs::write(&path, serialized).map_err(|e| format!("Failed to write launch history: {}", e))?;

    Ok(())
}

/// Records a launch for `key` using the current `$HOME` directory and timestamp.
pub fn record_launch(key: &str) -> Result<(), String> {
    match std::env::var("HOME") {
        Ok(home) => record_launch_in(Path::new(&home), key, now_unix_secs()),
        Err(_) => Ok(()),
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
                "mofi-history-test-{}-{}-{}",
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
    fn missing_or_corrupt_history_returns_empty() {
        let home = TempDir::new("empty");
        assert!(load_history_from(&home.0).is_empty());

        let config_dir = home.0.join(".config/mofi");
        fs::create_dir_all(&config_dir).unwrap();
        fs::write(config_dir.join("history.json"), "{invalid json").unwrap();
        assert!(load_history_from(&home.0).is_empty());
    }

    #[test]
    fn records_and_increments_launches() {
        let home = TempDir::new("record");
        record_launch_in(&home.0, "app:spotify", 1_000).unwrap();
        record_launch_in(&home.0, "app:spotify", 2_500).unwrap();
        record_launch_in(&home.0, "app:safari", 2_000).unwrap();

        let history = load_history_from(&home.0);
        assert_eq!(
            history.get("app:spotify"),
            Some(&LaunchEntry {
                count: 2,
                last_used: 2_500
            })
        );
        assert_eq!(
            history.get("app:safari"),
            Some(&LaunchEntry {
                count: 1,
                last_used: 2_000
            })
        );
    }

    #[test]
    fn ignores_empty_launch_keys() {
        let home = TempDir::new("blank");
        record_launch_in(&home.0, "   ", 1_000).unwrap();
        assert!(load_history_from(&home.0).is_empty());
    }
}

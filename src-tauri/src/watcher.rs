//! Lightweight background watcher that detects installed, removed, or renamed
//! macOS `.app` bundles and `~/.config/mofi` edits without external dependencies.
//!
//! Uses shallow directory modification timestamps (`mtime`) so idle polling
//! consumes negligible CPU while keeping an in-memory app cache always up to
//! date and pushing live `mofi://apps-updated` / `mofi://reload` events to the UI.

use crate::{list_apps_in_dirs, AppInfo};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, UNIX_EPOCH};
use tauri::{Emitter, Manager};

/// Interval between lightweight directory metadata checks in the background watcher.
const POLL_INTERVAL: Duration = Duration::from_secs(2);

/// Compact metadata snapshot used to detect directory or file changes.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct DirFingerprint {
    entries: Vec<(PathBuf, u128, u64)>,
}

fn modified_nanos(meta: &fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

/// Computes a deterministic metadata fingerprint across application directories
/// and their immediate non-hidden subdirectories.
pub fn compute_apps_fingerprint(app_dirs: &[PathBuf]) -> DirFingerprint {
    let mut entries = Vec::new();

    for dir in app_dirs {
        let Ok(meta) = fs::metadata(dir) else {
            continue;
        };
        entries.push((dir.clone(), modified_nanos(&meta), 0));

        let Ok(read_dir) = fs::read_dir(dir) else {
            continue;
        };
        for entry in read_dir.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            if let Ok(child_meta) = entry.metadata() {
                // Track `.app` bundles and non-hidden subfolders (e.g. Utilities/)
                if name.ends_with(".app") || child_meta.is_dir() {
                    entries.push((path, modified_nanos(&child_meta), child_meta.len()));
                }
            }
        }
    }

    entries.sort_by(|a, b| a.0.cmp(&b.0));
    DirFingerprint { entries }
}

/// Computes a metadata fingerprint for `~/.config/mofi/mofi.toml` and `colors.toml`.
pub fn compute_config_fingerprint(home_dir: &Path) -> DirFingerprint {
    let paths = [
        home_dir.join(".config/mofi/mofi.toml"),
        home_dir.join(".config/mofi/colors.toml"),
    ];
    let mut entries = Vec::new();
    for path in paths {
        if let Ok(meta) = fs::metadata(&path) {
            entries.push((path, modified_nanos(&meta), meta.len()));
        }
    }
    DirFingerprint { entries }
}

struct RegistryInner {
    app_dirs: Vec<PathBuf>,
    fingerprint: DirFingerprint,
    apps: Vec<AppInfo>,
}

/// Thread-safe cached application registry backed by directory fingerprinting.
#[derive(Clone)]
pub struct AppRegistry {
    inner: Arc<Mutex<RegistryInner>>,
}

impl AppRegistry {
    /// Creates a new registry pre-populated with all `.app` bundles in `app_dirs`.
    pub fn new(app_dirs: Vec<PathBuf>) -> Self {
        let fingerprint = compute_apps_fingerprint(&app_dirs);
        let apps = list_apps_in_dirs(&app_dirs);
        Self {
            inner: Arc::new(Mutex::new(RegistryInner {
                app_dirs,
                fingerprint,
                apps,
            })),
        }
    }

    /// Returns the latest app list, rescanning immediately if any watched
    /// directory's fingerprint changed since the last scan.
    pub fn get_or_refresh(&self) -> Vec<AppInfo> {
        let dirs = {
            let guard = self.inner.lock().expect("app registry lock poisoned");
            guard.app_dirs.clone()
        };

        let next_fp = compute_apps_fingerprint(&dirs);
        let mut guard = self.inner.lock().expect("app registry lock poisoned");
        if next_fp != guard.fingerprint {
            guard.apps = list_apps_in_dirs(&guard.app_dirs);
            guard.fingerprint = next_fp;
        }
        guard.apps.clone()
    }

    /// Checks whether any watched directory changed; if so, updates the cache
    /// and returns `Some(updated_apps)`. Returns `None` when nothing changed.
    pub fn refresh_if_changed(&self) -> Option<Vec<AppInfo>> {
        let dirs = {
            let guard = self.inner.lock().expect("app registry lock poisoned");
            guard.app_dirs.clone()
        };

        let next_fp = compute_apps_fingerprint(&dirs);
        let mut guard = self.inner.lock().expect("app registry lock poisoned");
        if next_fp == guard.fingerprint {
            return None;
        }

        let updated = list_apps_in_dirs(&guard.app_dirs);
        guard.apps = updated.clone();
        guard.fingerprint = next_fp;
        Some(updated)
    }
}

/// Spawns a daemon thread that watches installed application directories and
/// `~/.config/mofi`, emitting `mofi://apps-updated` or `mofi://reload` to the
/// main window whenever changes occur.
pub fn spawn_background_watcher(app: tauri::AppHandle, registry: AppRegistry) {
    let home_dir = std::env::var("HOME").ok().map(PathBuf::from);
    let mut last_config_fp = home_dir
        .as_deref()
        .map(compute_config_fingerprint)
        .unwrap_or_default();

    thread::spawn(move || loop {
        thread::sleep(POLL_INTERVAL);

        if let Some(updated_apps) = registry.refresh_if_changed() {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.emit("mofi://apps-updated", &updated_apps);
            }
        }

        if let Some(ref home) = home_dir {
            let next_config_fp = compute_config_fingerprint(home);
            if next_config_fp != last_config_fp {
                last_config_fp = next_config_fp;
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.emit("mofi://reload", ());
                }
            }
        }
    });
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
                "mofi-watcher-test-{}-{}-{}",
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

    fn create_app(base: &Path, rel: &str) {
        fs::create_dir_all(base.join(rel).join("Contents")).unwrap();
    }

    #[test]
    fn detects_newly_installed_and_removed_apps() {
        let dir = TempDir::new("apps");
        create_app(&dir.0, "Alpha.app");

        let registry = AppRegistry::new(vec![dir.0.clone()]);
        assert_eq!(registry.get_or_refresh().len(), 1);
        assert!(registry.refresh_if_changed().is_none());

        // Install a new app bundle
        create_app(&dir.0, "Beta.app");
        let updated = registry
            .refresh_if_changed()
            .expect("should detect new app");
        let names: Vec<&str> = updated.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "Beta"]);
        assert!(registry.refresh_if_changed().is_none());

        // Remove an app bundle
        fs::remove_dir_all(dir.0.join("Alpha.app")).unwrap();
        let after_remove = registry
            .refresh_if_changed()
            .expect("should detect removed app");
        let names: Vec<&str> = after_remove.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, vec!["Beta"]);
    }

    #[test]
    fn detects_apps_added_in_nested_folder_or_newly_created_user_dir() {
        let root = TempDir::new("nested");
        let user_apps = root.0.join("UserApplications");
        let sys_apps = root.0.join("SystemApps");
        fs::create_dir_all(sys_apps.join("Utilities")).unwrap();

        let registry = AppRegistry::new(vec![sys_apps.clone(), user_apps.clone()]);
        assert!(registry.get_or_refresh().is_empty());

        // Create previously missing ~/Applications and install an app
        create_app(&user_apps, "HomebrewApp.app");
        let updated = registry
            .refresh_if_changed()
            .expect("should detect newly created user apps dir");
        assert_eq!(updated.len(), 1);
        assert_eq!(updated[0].name, "HomebrewApp");

        // Install an app inside an existing nested folder
        create_app(&sys_apps, "Utilities/HelperTool.app");
        let updated2 = registry
            .refresh_if_changed()
            .expect("should detect app in nested folder");
        let names: Vec<&str> = updated2.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, vec!["HelperTool", "HomebrewApp"]);
    }

    #[test]
    fn detects_config_file_creation_and_modification() {
        let home = TempDir::new("cfg");
        let fp1 = compute_config_fingerprint(&home.0);
        assert!(fp1.entries.is_empty());

        let cfg_dir = home.0.join(".config/mofi");
        fs::create_dir_all(&cfg_dir).unwrap();
        fs::write(cfg_dir.join("mofi.toml"), "shortcut = \"Alt+R\"\n").unwrap();
        let fp2 = compute_config_fingerprint(&home.0);
        assert_ne!(fp1, fp2);

        fs::write(
            cfg_dir.join("mofi.toml"),
            "shortcut = \"Alt+Space\"\n[aliases]\nfoo = \"bar\"\n",
        )
        .unwrap();
        let fp3 = compute_config_fingerprint(&home.0);
        assert_ne!(fp2, fp3);
    }
}

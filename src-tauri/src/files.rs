//! Filesystem browsing, Spotlight (`mdfind`) file search, and macOS `open` helpers.
//!
//! Supports two complementary workflows:
//! - Direct path navigation when queries start with `/` or `~`, with hidden
//!   dotfile filtering and directory-first sorting.
//! - Fast home-scoped file search via macOS `mdfind` for `f <query>` lookups.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// A filesystem entry returned to the frontend for path browsing or file search.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct FileEntry {
    /// Final file or directory name (without parent path).
    pub name: String,
    /// Absolute filesystem path passed to macOS `open` or copied to clipboard.
    pub path: String,
    /// Compact display path with `$HOME` collapsed to `~` (and trailing `/` for dirs).
    pub display_path: String,
    /// Whether this entry is a directory.
    pub is_dir: bool,
}

/// Replaces a leading `home_dir` prefix with `~` for compact display.
pub fn shorten_home(path: &Path, home_dir: &Path) -> String {
    if let Ok(rel) = path.strip_prefix(home_dir) {
        if rel.as_os_str().is_empty() {
            "~".to_string()
        } else {
            format!("~/{}", rel.to_string_lossy())
        }
    } else {
        path.to_string_lossy().to_string()
    }
}

fn expand_tilde(raw: &str, home_dir: &Path) -> PathBuf {
    if raw == "~" {
        home_dir.to_path_buf()
    } else if let Some(rest) = raw.strip_prefix("~/") {
        home_dir.join(rest)
    } else {
        PathBuf::from(raw)
    }
}

/// Lists filesystem entries matching a path query starting with `/` or `~`.
///
/// Splitting on the last `/` directly (instead of `Path::parent`) preserves
/// dotfile prefixes like `~/.` that `Path` normalization would otherwise strip.
/// Hidden files are excluded unless the partial filename starts with `.`.
pub fn list_path_entries_in(raw_query: &str, home_dir: &Path, limit: usize) -> Vec<FileEntry> {
    let trimmed = raw_query.trim();
    if !(trimmed.starts_with('/') || trimmed.starts_with('~')) {
        return Vec::new();
    }

    let (dir, prefix) = if trimmed == "~" {
        (home_dir.to_path_buf(), String::new())
    } else if trimmed.ends_with('/') {
        (expand_tilde(trimmed, home_dir), String::new())
    } else if let Some(slash_idx) = trimmed.rfind('/') {
        let raw_dir = &trimmed[..=slash_idx];
        let file_prefix = &trimmed[slash_idx + 1..];
        (expand_tilde(raw_dir, home_dir), file_prefix.to_string())
    } else {
        return Vec::new();
    };

    let Ok(read_dir) = fs::read_dir(&dir) else {
        return Vec::new();
    };

    let show_hidden = prefix.starts_with('.');
    let prefix_lower = prefix.to_lowercase();

    let mut entries = Vec::new();
    for entry in read_dir.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };

        if !show_hidden && name.starts_with('.') {
            continue;
        }

        let name_lower = name.to_lowercase();
        if !prefix_lower.is_empty() {
            let matched = if show_hidden {
                name_lower.starts_with(&prefix_lower)
            } else {
                name_lower.contains(&prefix_lower)
            };
            if !matched {
                continue;
            }
        }

        let is_dir = path.is_dir();
        let mut display_path = shorten_home(&path, home_dir);
        if is_dir && !display_path.ends_with('/') {
            display_path.push('/');
        }

        entries.push(FileEntry {
            name: name.to_string(),
            path: path.to_string_lossy().to_string(),
            display_path,
            is_dir,
        });
    }

    entries.sort_by(|a, b| {
        let a_starts = !prefix_lower.is_empty() && a.name.to_lowercase().starts_with(&prefix_lower);
        let b_starts = !prefix_lower.is_empty() && b.name.to_lowercase().starts_with(&prefix_lower);

        b_starts
            .cmp(&a_starts)
            .then_with(|| b.is_dir.cmp(&a.is_dir))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    entries.truncate(limit);
    entries
}

/// Lists filesystem entries relative to the current `$HOME` directory.
pub fn list_path_entries(raw_query: &str, limit: usize) -> Vec<FileEntry> {
    let home = std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/"));
    list_path_entries_in(raw_query, &home, limit)
}

/// Returns `true` for high-noise system, cache, or build directories that
/// rarely contain user-intended Spotlight search results.
fn is_noisy_path(path: &Path) -> bool {
    path.components().any(|component| {
        let s = component.as_os_str().to_string_lossy();
        matches!(
            s.as_ref(),
            "Library" | "node_modules" | ".git" | "target" | ".Trash" | "Caches"
        )
    })
}

/// Searches the user's home directory using macOS Spotlight (`mdfind -name`).
///
/// Results are filtered to exclude noisy directories (`Library`, `node_modules`,
/// `.git`, `target`, etc.) and ranked by exact match, prefix match, and shorter
/// path depth before truncating to `limit`.
pub fn search_files(query: &str, limit: usize) -> Vec<FileEntry> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let Ok(home_str) = std::env::var("HOME") else {
        return Vec::new();
    };
    let home_dir = PathBuf::from(&home_str);

    let Ok(output) = Command::new("mdfind")
        .arg("-onlyin")
        .arg(&home_dir)
        .arg("-name")
        .arg(trimmed)
        .output()
    else {
        return Vec::new();
    };

    if !output.status.success() {
        return Vec::new();
    }

    let query_lower = trimmed.to_lowercase();
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut results = Vec::new();

    for line in stdout.lines() {
        let path = PathBuf::from(line);
        if is_noisy_path(&path) || !path.exists() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') && !trimmed.starts_with('.') {
            continue;
        }

        let is_dir = path.is_dir();
        let mut display_path = shorten_home(&path, &home_dir);
        if is_dir && !display_path.ends_with('/') {
            display_path.push('/');
        }

        results.push(FileEntry {
            name: name.to_string(),
            path: line.to_string(),
            display_path,
            is_dir,
        });
    }

    results.sort_by(|a, b| {
        let a_exact = a.name.to_lowercase() == query_lower;
        let b_exact = b.name.to_lowercase() == query_lower;
        let a_prefix = a.name.to_lowercase().starts_with(&query_lower);
        let b_prefix = b.name.to_lowercase().starts_with(&query_lower);

        b_exact
            .cmp(&a_exact)
            .then_with(|| b_prefix.cmp(&a_prefix))
            .then_with(|| a.display_path.len().cmp(&b.display_path.len()))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    results.truncate(limit);
    results
}

/// Opens a file or directory using macOS `open`, or reveals it in Finder when
/// `reveal` is `true` (`open -R`). Expands a leading `~` against `$HOME`.
pub fn open_path(path: &str, reveal: bool) -> Result<String, String> {
    let trimmed = path.trim();
    let expanded = if trimmed == "~" || trimmed.starts_with("~/") {
        let home = std::env::var("HOME")
            .map(PathBuf::from)
            .map_err(|_| "HOME directory is not set".to_string())?;
        expand_tilde(trimmed, &home)
    } else {
        PathBuf::from(trimmed)
    };

    if !expanded.exists() {
        return Err(format!("Path not found: '{}'", expanded.display()));
    }

    let mut cmd = Command::new("open");
    if reveal {
        cmd.arg("-R");
    }
    cmd.arg(&expanded);

    let status = cmd
        .status()
        .map_err(|e| format!("Failed to open path: {}", e))?;

    if status.success() {
        Ok("Path opened successfully".to_string())
    } else {
        Err("Failed to open path: exited with non-zero code".to_string())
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
                "mofi-files-test-{}-{}-{}",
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
    fn lists_home_entries_dirs_first_and_skips_hidden_by_default() {
        let home = TempDir::new("browse");
        fs::create_dir(home.0.join("Projects")).unwrap();
        fs::create_dir(home.0.join("Downloads")).unwrap();
        fs::write(home.0.join("notes.txt"), "hi").unwrap();
        fs::write(home.0.join(".zshrc"), "export PATH").unwrap();

        let entries = list_path_entries_in("~/", &home.0, 20);
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["Downloads", "Projects", "notes.txt"]);
        assert_eq!(entries[0].display_path, "~/Downloads/");
        assert!(entries[0].is_dir);
        assert_eq!(entries[2].display_path, "~/notes.txt");
        assert!(!entries[2].is_dir);
    }

    #[test]
    fn filters_entries_and_reveals_hidden_when_dot_prefixed() {
        let home = TempDir::new("filter");
        fs::create_dir(home.0.join(".config")).unwrap();
        fs::write(home.0.join(".zshrc"), "").unwrap();
        fs::write(home.0.join("readme.md"), "").unwrap();

        let hidden = list_path_entries_in("~/.", &home.0, 20);
        let names: Vec<&str> = hidden.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec![".config", ".zshrc"]);

        let partial = list_path_entries_in("~/read", &home.0, 20);
        assert_eq!(partial.len(), 1);
        assert_eq!(partial[0].name, "readme.md");
    }

    #[test]
    fn detects_noisy_paths() {
        assert!(is_noisy_path(Path::new("/Users/a/Library/Caches/foo")));
        assert!(is_noisy_path(Path::new("/Users/a/proj/node_modules/pkg")));
        assert!(!is_noisy_path(Path::new("/Users/a/Documents/report.pdf")));
    }
}

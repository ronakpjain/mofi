//! Safe, format-preserving edits to `~/.config/mofi/mofi.toml`.
//!
//! Updating TOML line-by-line (with full `toml::from_str` validation before
//! writing) lets mofi add, update, or remove `[aliases]` entries directly from
//! the launcher without stripping user comments, key ordering, or other sections.

use crate::system::ensure_config_file_in;
use crate::MofiConfig;
use std::fs;
use std::path::{Path, PathBuf};

/// Formats a TOML key as bare when valid (`[A-Za-z0-9_-]+`), otherwise as a
/// quoted basic string.
fn format_toml_key(key: &str) -> String {
    let is_bare = !key.is_empty()
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if is_bare {
        key.to_string()
    } else {
        serde_json::to_string(key).unwrap_or_else(|_| format!("\"{}\"", key))
    }
}

/// Formats a TOML string value using JSON-compatible basic string escaping.
fn format_toml_string(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| format!("\"{}\"", value))
}

/// Extracts the unquoted key name from a TOML key-value assignment line, if any.
fn parse_line_key(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('[') {
        return None;
    }

    if let Some(rest) = trimmed.strip_prefix('"') {
        // Parse quoted basic string key up to the unescaped closing quote
        let mut escaped = false;
        let mut end = None;
        for (i, ch) in rest.char_indices() {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                end = Some(i);
                break;
            }
        }
        let end_idx = end?;
        let raw_quoted = &trimmed[..=end_idx + 1];
        let after = trimmed[end_idx + 2..].trim_start();
        if !after.starts_with('=') {
            return None;
        }
        serde_json::from_str::<String>(raw_quoted).ok()
    } else if let Some(rest) = trimmed.strip_prefix('\'') {
        let end_idx = rest.find('\'')?;
        let after = rest[end_idx + 1..].trim_start();
        if !after.starts_with('=') {
            return None;
        }
        Some(rest[..end_idx].to_string())
    } else {
        let eq_idx = trimmed.find('=')?;
        let key = trimmed[..eq_idx].trim();
        if key.is_empty() {
            None
        } else {
            Some(key.to_string())
        }
    }
}

/// Returns the section name when a line is a TOML table header (e.g. `[aliases]`).
fn parse_section_header(line: &str) -> Option<&str> {
    let trimmed = line.trim();
    let without_comment = trimmed.split('#').next()?.trim();
    if without_comment.starts_with('[')
        && !without_comment.starts_with("[[")
        && without_comment.ends_with(']')
    {
        Some(without_comment[1..without_comment.len() - 1].trim())
    } else {
        None
    }
}

/// Returns the updated `mofi.toml` contents with `name = command` inserted or
/// updated under `[aliases]`, preserving comments and all other sections.
pub fn upsert_alias_in_toml(contents: &str, name: &str, command: &str) -> Result<String, String> {
    let name = name.trim();
    let command = command.trim();
    if name.is_empty() {
        return Err("Alias name cannot be empty".to_string());
    }
    if command.is_empty() {
        return Err("Alias command cannot be empty".to_string());
    }

    let entry_line = format!(
        "{} = {}",
        format_toml_key(name),
        format_toml_string(command)
    );

    let mut lines: Vec<String> = contents.lines().map(String::from).collect();
    let mut aliases_header_idx: Option<usize> = None;
    let mut aliases_end_idx: usize = lines.len();
    let mut existing_idx: Option<usize> = None;

    let mut in_aliases = false;
    for (idx, line) in lines.iter().enumerate() {
        if let Some(section) = parse_section_header(line) {
            if in_aliases {
                aliases_end_idx = idx;
                break;
            }
            if section == "aliases" {
                in_aliases = true;
                aliases_header_idx = Some(idx);
            }
            continue;
        }

        if in_aliases {
            if let Some(key) = parse_line_key(line) {
                if key.eq_ignore_ascii_case(name) {
                    existing_idx = Some(idx);
                }
            }
        }
    }

    if let Some(idx) = existing_idx {
        lines[idx] = entry_line;
    } else if let Some(header_idx) = aliases_header_idx {
        // Insert right after the last non-empty line inside [aliases]
        let mut insert_at = aliases_end_idx;
        while insert_at > header_idx + 1 && lines[insert_at - 1].trim().is_empty() {
            insert_at -= 1;
        }
        lines.insert(insert_at, entry_line);
    } else {
        // No [aliases] section yet: append one cleanly
        if !lines.is_empty() && !lines.last().unwrap().trim().is_empty() {
            lines.push(String::new());
        }
        lines.push("[aliases]".to_string());
        lines.push(entry_line);
    }

    let mut updated = lines.join("\n");
    if !updated.ends_with('\n') {
        updated.push('\n');
    }

    // Validate resulting TOML before persisting to disk
    toml::from_str::<MofiConfig>(&updated)
        .map_err(|e| format!("Generated invalid mofi.toml: {}", e))?;

    Ok(updated)
}

/// Returns updated `mofi.toml` contents with `name` removed from `[aliases]`.
pub fn remove_alias_in_toml(contents: &str, name: &str) -> Result<(String, bool), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Alias name cannot be empty".to_string());
    }

    let mut lines: Vec<String> = contents.lines().map(String::from).collect();
    let mut in_aliases = false;
    let mut remove_idx: Option<usize> = None;

    for (idx, line) in lines.iter().enumerate() {
        if let Some(section) = parse_section_header(line) {
            if in_aliases {
                break;
            }
            if section == "aliases" {
                in_aliases = true;
            }
            continue;
        }

        if in_aliases {
            if let Some(key) = parse_line_key(line) {
                if key.eq_ignore_ascii_case(name) {
                    remove_idx = Some(idx);
                    break;
                }
            }
        }
    }

    let Some(idx) = remove_idx else {
        return Ok((contents.to_string(), false));
    };

    lines.remove(idx);
    let mut updated = lines.join("\n");
    if !updated.ends_with('\n') && !updated.is_empty() {
        updated.push('\n');
    }

    toml::from_str::<MofiConfig>(&updated)
        .map_err(|e| format!("Generated invalid mofi.toml: {}", e))?;

    Ok((updated, true))
}

/// Adds or updates an alias in `<home_dir>/.config/mofi/mofi.toml`, creating a
/// starter config file if it does not yet exist.
pub fn save_alias_in(home_dir: &Path, name: &str, command: &str) -> Result<PathBuf, String> {
    let config_path = ensure_config_file_in(home_dir)?;
    let contents =
        fs::read_to_string(&config_path).map_err(|e| format!("Failed to read mofi.toml: {}", e))?;
    let updated = upsert_alias_in_toml(&contents, name, command)?;
    fs::write(&config_path, updated).map_err(|e| format!("Failed to write mofi.toml: {}", e))?;
    Ok(config_path)
}

/// Removes an alias from `<home_dir>/.config/mofi/mofi.toml` if present.
pub fn delete_alias_in(home_dir: &Path, name: &str) -> Result<bool, String> {
    let config_path = home_dir.join(".config/mofi/mofi.toml");
    if !config_path.exists() {
        return Ok(false);
    }
    let contents =
        fs::read_to_string(&config_path).map_err(|e| format!("Failed to read mofi.toml: {}", e))?;
    let (updated, removed) = remove_alias_in_toml(&contents, name)?;
    if removed {
        fs::write(&config_path, updated)
            .map_err(|e| format!("Failed to write mofi.toml: {}", e))?;
    }
    Ok(removed)
}

/// Adds or updates an alias in the active `$HOME/.config/mofi/mofi.toml`.
pub fn save_alias(name: &str, command: &str) -> Result<String, String> {
    let home = std::env::var("HOME")
        .map(PathBuf::from)
        .map_err(|_| "HOME directory is not set".to_string())?;
    let path = save_alias_in(&home, name, command)?;
    Ok(path.to_string_lossy().to_string())
}

/// Removes an alias from the active `$HOME/.config/mofi/mofi.toml`.
pub fn delete_alias(name: &str) -> Result<bool, String> {
    let home = std::env::var("HOME")
        .map(PathBuf::from)
        .map_err(|_| "HOME directory is not set".to_string())?;
    delete_alias_in(&home, name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::load_mofi_config_from;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            static NEXT_ID: AtomicUsize = AtomicUsize::new(0);
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "mofi-config-edit-test-{}-{}-{}",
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
    fn creates_mofi_toml_and_adds_alias_when_missing() {
        let home = TempDir::new("create");
        let path = save_alias_in(&home.0, "dotfiles", "open ~/.config").unwrap();
        assert!(path.exists());

        let config = load_mofi_config_from(&home.0);
        assert_eq!(
            config.aliases.unwrap().get("dotfiles").map(String::as_str),
            Some("open ~/.config")
        );
    }

    #[test]
    fn inserts_updates_and_preserves_comments_and_other_sections() {
        let initial = r##"# My custom config
shortcut = "Alt+Space"

[colors]
background = "#11111b"

[aliases]
# Existing alias
Spotify = "spicetify auto"

[searches]
crates = "https://crates.io/search?q={query}"
"##;

        let added = upsert_alias_in_toml(initial, "My Work", r#"open "My Folder""#).unwrap();
        assert!(added.contains("# My custom config"));
        assert!(added.contains("# Existing alias"));
        assert!(added.contains(r#""My Work" = "open \"My Folder\"""#));

        let parsed: MofiConfig = toml::from_str(&added).unwrap();
        let aliases = parsed.aliases.unwrap();
        assert_eq!(
            aliases.get("Spotify").map(String::as_str),
            Some("spicetify auto")
        );
        assert_eq!(
            aliases.get("My Work").map(String::as_str),
            Some(r#"open "My Folder""#)
        );

        // Case-insensitive update replaces existing entry cleanly
        let updated = upsert_alias_in_toml(&added, "spotify", "open -a Spotify").unwrap();
        let parsed2: MofiConfig = toml::from_str(&updated).unwrap();
        let aliases2 = parsed2.aliases.unwrap();
        assert_eq!(aliases2.len(), 2);
        assert_eq!(
            aliases2.get("spotify").map(String::as_str),
            Some("open -a Spotify")
        );
    }

    #[test]
    fn appends_aliases_section_when_absent() {
        let initial = "shortcut = \"Alt+R\"\n\n[colors]\nborder = \"#fab387\"\n";
        let updated = upsert_alias_in_toml(initial, "notes", "open -a Notes").unwrap();
        let parsed: MofiConfig = toml::from_str(&updated).unwrap();
        assert_eq!(
            parsed.aliases.unwrap().get("notes").map(String::as_str),
            Some("open -a Notes")
        );
    }

    #[test]
    fn deletes_alias_case_insensitively() {
        let home = TempDir::new("delete");
        save_alias_in(&home.0, "Dotfiles", "open ~/.config").unwrap();
        save_alias_in(&home.0, "Music", "open -a Music").unwrap();

        assert!(delete_alias_in(&home.0, "dotfiles").unwrap());
        assert!(!delete_alias_in(&home.0, "nonexistent").unwrap());

        let config = load_mofi_config_from(&home.0);
        let aliases = config.aliases.unwrap();
        assert!(!aliases.contains_key("Dotfiles"));
        assert_eq!(
            aliases.get("Music").map(String::as_str),
            Some("open -a Music")
        );
    }
}

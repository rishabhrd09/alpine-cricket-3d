//! Saved games: one small JSON file per profile in the app's own data folder.
//!
//! A plain file, rather than the web view's `localStorage`, so that a save can be found, backed up and carried to another
//! computer.

use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::{de::IgnoredAny, Serialize};
use tauri::{AppHandle, Manager};

/// Generous for a five-day match with every ball in it. Anything bigger is a mistake in the page.
const MAX_BYTES: usize = 4 * 1024 * 1024;
const MAX_NAME: usize = 40;

/// Two saves in flight would share one draft file, so they take turns.
static WRITING: Mutex<()> = Mutex::new(());

/// Reaches the page as `{ code: 'bad-name' | 'too-large' | 'not-json' }` or `{ code: 'storage', message }`.
#[derive(Debug, Serialize)]
#[serde(tag = "code", content = "message", rename_all = "kebab-case")]
pub enum ProfileError {
    BadName,
    TooLarge,
    NotJson,
    Storage(String),
}

impl From<io::Error> for ProfileError {
    fn from(error: io::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

/// Writes `json` as the profile `name`, replacing an earlier one.
#[tauri::command(async)]
pub fn save_profile(app: AppHandle, name: String, json: String) -> Result<(), ProfileError> {
    save_to(&folder(&app)?, &name, &json)
}

/// Returns the profile `name`, or nothing if it was never saved.
#[tauri::command(async)]
pub fn load_profile(app: AppHandle, name: String) -> Result<Option<String>, ProfileError> {
    load_from(&folder(&app)?, &name)
}

fn folder(app: &AppHandle) -> Result<PathBuf, ProfileError> {
    match app.path().app_data_dir() {
        Ok(data) => Ok(data.join("profiles")),
        Err(error) => Err(ProfileError::Storage(error.to_string())),
    }
}

fn save_to(folder: &Path, name: &str, json: &str) -> Result<(), ProfileError> {
    let path = file_of(folder, name)?;
    if json.len() > MAX_BYTES {
        return Err(ProfileError::TooLarge);
    }
    if serde_json::from_str::<IgnoredAny>(json).is_err() {
        return Err(ProfileError::NotJson);
    }
    let _turn = WRITING
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    fs::create_dir_all(folder)?;
    // Written beside the old file and then swapped in: a crash or a full disk half way leaves the last save intact.
    let draft = path.with_extension("tmp");
    let mut file = File::create(&draft)?;
    file.write_all(json.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&draft, &path)?;
    Ok(())
}

fn load_from(folder: &Path, name: &str) -> Result<Option<String>, ProfileError> {
    let file = match File::open(file_of(folder, name)?) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let mut json = String::new();
    file.take(MAX_BYTES as u64 + 1).read_to_string(&mut json)?;
    if json.len() > MAX_BYTES {
        return Err(ProfileError::TooLarge);
    }
    Ok(Some(json))
}

/// The name comes from the page and becomes a file name, so nothing in it may mean anything to a file system. Capitals
/// are out because `Kiwi` and `kiwi` would be one file on Windows and macOS and two on Linux.
fn file_of(folder: &Path, name: &str) -> Result<PathBuf, ProfileError> {
    let plain = |c: char| matches!(c, 'a'..='z' | '0'..='9' | '-' | '_');
    if name.is_empty() || name.len() > MAX_NAME || !name.chars().all(plain) || is_device(name) {
        return Err(ProfileError::BadName);
    }
    Ok(folder.join(name).with_extension("json"))
}

/// Windows keeps these names for devices whatever extension follows them.
fn is_device(name: &str) -> bool {
    matches!(name, "con" | "prn" | "aux" | "nul")
        || name
            .strip_prefix("com")
            .or_else(|| name.strip_prefix("lpt"))
            .is_some_and(|port| port.len() == 1 && port.as_bytes()[0].is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder of its own for each test, removed again when the test ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(test: &str) -> Self {
            let id = std::process::id();
            let path = std::env::temp_dir().join(format!("alpine-cricket-{test}-{id}"));
            let _ = fs::remove_dir_all(&path);
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_profile_comes_back_as_it_was_saved() {
        let scratch = Scratch::new("round-trip");
        assert!(load_from(&scratch.0, "kiwi").unwrap().is_none());
        save_to(&scratch.0, "kiwi", r#"{"runs":12}"#).unwrap();
        save_to(&scratch.0, "kiwi", r#"{"runs":47,"name":"Mānuka"}"#).unwrap();
        let back = load_from(&scratch.0, "kiwi").unwrap();
        assert_eq!(back.as_deref(), Some(r#"{"runs":47,"name":"Mānuka"}"#));
        let files = fs::read_dir(&scratch.0).unwrap().count();
        assert_eq!(files, 1, "a draft was left behind");
    }

    #[test]
    fn names_that_mean_something_to_a_file_system_are_refused() {
        let scratch = Scratch::new("names");
        let long = "a".repeat(MAX_NAME + 1);
        let bad = [
            "",
            ".",
            "..",
            "../kiwi",
            "a/b",
            "a\\b",
            "c:kiwi",
            "/etc/passwd",
            "kiwi.json",
            "Kiwi",
            "ki wi",
            "kiwi\0",
            "māori",
            "con",
            "nul",
            "com1",
            "lpt9",
            &long,
        ];
        for name in bad {
            let saved = save_to(&scratch.0, name, "{}");
            assert!(
                matches!(saved, Err(ProfileError::BadName)),
                "saved {name:?}"
            );
            let loaded = load_from(&scratch.0, name);
            assert!(
                matches!(loaded, Err(ProfileError::BadName)),
                "loaded {name:?}"
            );
        }
        for name in ["kiwi", "season-2", "slot_3", "7", "com", "com10", "console"] {
            save_to(&scratch.0, name, "{}").unwrap();
        }
    }

    #[test]
    fn a_bad_save_leaves_the_last_good_one_alone() {
        let scratch = Scratch::new("limits");
        save_to(&scratch.0, "kiwi", "[1]").unwrap();
        let huge = format!("\"{}\"", "x".repeat(MAX_BYTES));
        assert!(matches!(
            save_to(&scratch.0, "kiwi", &huge),
            Err(ProfileError::TooLarge)
        ));
        assert!(matches!(
            save_to(&scratch.0, "kiwi", "{\"runs\":"),
            Err(ProfileError::NotJson)
        ));
        assert_eq!(
            load_from(&scratch.0, "kiwi").unwrap().as_deref(),
            Some("[1]")
        );
        fs::write(scratch.0.join("kiwi.json"), huge).unwrap();
        assert!(matches!(
            load_from(&scratch.0, "kiwi"),
            Err(ProfileError::TooLarge)
        ));
    }

    #[test]
    fn the_page_gets_an_error_it_can_switch_on() {
        let json = |error| serde_json::to_string(&error).unwrap();
        assert_eq!(json(ProfileError::BadName), r#"{"code":"bad-name"}"#);
        let storage = json(ProfileError::Storage("disk full".into()));
        assert_eq!(storage, r#"{"code":"storage","message":"disk full"}"#);
    }
}

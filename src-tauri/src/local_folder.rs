use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_fs::FsExt;

const STATE_FILE_NAME: &str = "last-local-folder.json";

#[cfg(target_os = "windows")]
fn normalize_explorer_path(path: &Path) -> String {
  path.to_string_lossy().replace('/', "\\")
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
struct SavedLocalFolder {
  path: String,
}

fn state_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  app
    .path()
    .app_data_dir()
    .map(|dir| dir.join(STATE_FILE_NAME))
    .map_err(|e| format!("Failed to resolve app data directory: {e}"))
}

fn write_saved_folder(file_path: &Path, folder_path: &str) -> Result<(), String> {
  if let Some(parent) = file_path.parent() {
    std::fs::create_dir_all(parent)
      .map_err(|e| format!("Failed to create app data directory: {e}"))?;
  }
  let payload = SavedLocalFolder {
    path: folder_path.to_string(),
  };
  let json = serde_json::to_string_pretty(&payload)
    .map_err(|e| format!("Failed to serialize remembered folder: {e}"))?;
  std::fs::write(file_path, json)
    .map_err(|e| format!("Failed to persist remembered folder: {e}"))
}

fn read_saved_folder(file_path: &Path) -> Option<String> {
  let raw = std::fs::read_to_string(file_path).ok()?;
  let parsed: SavedLocalFolder = serde_json::from_str(&raw).ok()?;
  let trimmed = parsed.path.trim();
  if trimmed.is_empty() {
    return None;
  }
  Some(trimmed.to_string())
}

fn remove_saved_folder(file_path: &Path) -> Result<(), String> {
  match std::fs::remove_file(file_path) {
    Ok(()) => Ok(()),
    Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(err) => Err(format!("Failed to clear remembered folder: {err}")),
  }
}

#[tauri::command]
pub fn remember_local_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
  let trimmed = path.trim();
  if trimmed.is_empty() {
    return Err("Folder path is empty.".to_string());
  }
  let folder = PathBuf::from(trimmed);
  if !folder.is_dir() {
    return Err("Selected folder does not exist.".to_string());
  }

  let is_allowed = app
    .try_fs_scope()
    .map(|scope| scope.is_allowed(&folder))
    .unwrap_or(false);
  if !is_allowed {
    return Err("Folder is not authorized in filesystem scope.".to_string());
  }

  let file_path = state_file_path(&app)?;
  write_saved_folder(&file_path, trimmed)
}

#[tauri::command]
pub fn restore_remembered_local_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
  let file_path = state_file_path(&app)?;
  let Some(saved_path) = read_saved_folder(&file_path) else {
    return Ok(None);
  };

  let folder = PathBuf::from(&saved_path);
  if !folder.is_dir() {
    return Ok(None);
  }

  if let Some(scope) = app.try_fs_scope() {
    scope
      .allow_directory(&folder, true)
      .map_err(|e| format!("Failed to restore folder access: {e}"))?;
  }
  if let Some(scopes) = app.try_state::<tauri::scope::Scopes>() {
    let _ = scopes.allow_directory(&folder, true);
  }

  Ok(Some(saved_path))
}

#[tauri::command]
pub fn clear_remembered_local_folder(app: tauri::AppHandle) -> Result<(), String> {
  let file_path = state_file_path(&app)?;
  remove_saved_folder(&file_path)
}

#[tauri::command]
pub fn reveal_in_file_explorer(app: tauri::AppHandle, path: String) -> Result<(), String> {
  let trimmed = path.trim();
  if trimmed.is_empty() {
    return Err("File path is empty.".to_string());
  }
  let target = PathBuf::from(trimmed);
  if !target.exists() {
    return Err("File does not exist on disk.".to_string());
  }

  let is_allowed = app
    .try_fs_scope()
    .map(|scope| scope.is_allowed(&target))
    .unwrap_or(false);
  if !is_allowed {
    return Err("File is not authorized in filesystem scope.".to_string());
  }

  #[cfg(target_os = "macos")]
  {
    std::process::Command::new("/usr/bin/open")
      .arg("-R")
      .arg(&target)
      .spawn()
      .map_err(|e| format!("Failed to reveal file in Finder: {e}"))?;
    return Ok(());
  }

  #[cfg(target_os = "windows")]
  {
    std::process::Command::new("explorer.exe")
      .arg("/select,")
      .arg(normalize_explorer_path(&target))
      .spawn()
      .map_err(|e| format!("Failed to reveal file in Explorer: {e}"))?;
    return Ok(());
  }

  #[cfg(all(unix, not(target_os = "macos")))]
  {
    let dir = target.parent().unwrap_or(&target);
    std::process::Command::new("xdg-open")
      .arg(dir)
      .spawn()
      .map_err(|e| format!("Failed to open file manager: {e}"))?;
    return Ok(());
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::time::{SystemTime, UNIX_EPOCH};

  #[cfg(target_os = "windows")]
  #[test]
  fn explorer_path_uses_windows_separators() {
    let path = Path::new(r"C:\Notes/Projects/Meeting.md");
    assert_eq!(
      normalize_explorer_path(path),
      r"C:\Notes\Projects\Meeting.md"
    );
  }

  fn temp_state_path(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
      .duration_since(UNIX_EPOCH)
      .unwrap()
      .as_nanos();
    std::env::temp_dir()
      .join(format!("antler-local-folder-test-{label}-{nanos}"))
      .join(STATE_FILE_NAME)
  }

  #[test]
  fn round_trip_write_read_remove() {
    let path = temp_state_path("roundtrip");
    assert_eq!(read_saved_folder(&path), None);

    write_saved_folder(&path, "/Users/example/Notes").unwrap();
    assert_eq!(
      read_saved_folder(&path),
      Some("/Users/example/Notes".to_string())
    );

    remove_saved_folder(&path).unwrap();
    assert_eq!(read_saved_folder(&path), None);

    // Removing again should still succeed cleanly.
    remove_saved_folder(&path).unwrap();

    if let Some(parent) = path.parent() {
      let _ = std::fs::remove_dir_all(parent);
    }
  }

  #[test]
  fn malformed_or_empty_json_returns_none() {
    let path = temp_state_path("malformed");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();

    std::fs::write(&path, "not valid json").unwrap();
    assert_eq!(read_saved_folder(&path), None);

    std::fs::write(&path, r#"{"path":"   "}"#).unwrap();
    assert_eq!(read_saved_folder(&path), None);

    if let Some(parent) = path.parent() {
      let _ = std::fs::remove_dir_all(parent);
    }
  }
}

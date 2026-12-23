//! Updates from a folder on this computer. Nothing is downloaded: the reader
//! picks the folder that new installers land in, and `npm run installer` leaves
//! a checksum beside each finished one. The webview never names a file to run.

use std::{
  fs,
  io::Read,
  path::{Path, PathBuf},
  process::Command,
};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

type Version = (u64, u64, u64);

/// Mirrored in `app/src/lib/updates.ts`.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
  version: String,
  folder: Option<String>,
  /// The newest version in the folder, when it is newer than this one.
  available: Option<String>,
  /// The chosen folder cannot be read.
  missing: bool,
}

fn parse_version(text: &str) -> Option<Version> {
  let mut parts = text.split('.').map(|part| part.parse::<u64>().ok());
  let version = (parts.next()??, parts.next()??, parts.next()??);
  parts.next().is_none().then_some(version)
}

fn show(version: Version) -> String {
  format!("{}.{}.{}", version.0, version.1, version.2)
}

fn checksum_path(installer: &Path) -> PathBuf {
  let mut name = installer.as_os_str().to_owned();
  name.push(".sha256");
  name.into()
}

/// The newest finished installer above `current`. One without a checksum is
/// still being written.
fn newest(folder: &Path, current: Version) -> std::io::Result<Option<(Version, PathBuf)>> {
  let mut best: Option<(Version, PathBuf)> = None;
  for entry in fs::read_dir(folder)?.flatten() {
    let name = entry.file_name();
    let Some(version) = name
      .to_str()
      .and_then(|name| name.strip_prefix("Fovica_")?.strip_suffix("_x64-setup.exe"))
      .and_then(parse_version)
    else {
      continue;
    };
    let path = entry.path();
    if version > current
      && best.as_ref().is_none_or(|(found, _)| version > *found)
      && checksum_path(&path).is_file()
    {
      best = Some((version, path));
    }
  }
  Ok(best)
}

fn verify(installer: &Path) -> Result<(), String> {
  let expected = fs::read_to_string(checksum_path(installer)).map_err(|error| error.to_string())?;
  let mut file = fs::File::open(installer).map_err(|error| error.to_string())?;
  let mut hasher = Sha256::new();
  let mut buffer = vec![0u8; 1 << 20];
  loop {
    let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
    if read == 0 {
      break;
    }
    hasher.update(&buffer[..read]);
  }
  let actual: String = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
  if expected.split_whitespace().next() == Some(actual.as_str()) {
    Ok(())
  } else {
    Err("The installer is damaged or incomplete. Build or copy it again.".into())
  }
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  let data = app.path().app_data_dir().map_err(|error| error.to_string())?;
  Ok(data.join("updates.json"))
}

fn chosen_folder(app: &tauri::AppHandle) -> Option<PathBuf> {
  let text = fs::read_to_string(settings_path(app).ok()?).ok()?;
  let value: serde_json::Value = serde_json::from_str(&text).ok()?;
  value.get("folder")?.as_str().map(PathBuf::from)
}

fn current(app: &tauri::AppHandle) -> Version {
  let version = &app.package_info().version;
  (version.major, version.minor, version.patch)
}

fn state(app: &tauri::AppHandle) -> UpdateState {
  let folder = chosen_folder(app);
  let found = folder.as_deref().map(|folder| newest(folder, current(app)));
  UpdateState {
    version: show(current(app)),
    folder: folder.map(|folder| folder.display().to_string()),
    missing: matches!(found, Some(Err(_))),
    available: match found {
      Some(Ok(Some((version, _)))) => Some(show(version)),
      _ => None,
    },
  }
}

#[tauri::command(async)]
pub fn update_state(app: tauri::AppHandle) -> UpdateState {
  state(&app)
}

#[tauri::command(async)]
pub fn choose_update_folder(app: tauri::AppHandle) -> Result<UpdateState, String> {
  let picked = app.dialog().file().set_title("Folder with new Fovica installers").blocking_pick_folder();
  if let Some(folder) = picked.and_then(|path| path.into_path().ok()) {
    let text = serde_json::json!({ "folder": folder }).to_string();
    fs::write(settings_path(&app)?, text).map_err(|error| error.to_string())?;
  }
  Ok(state(&app))
}

/// Check the installer, start it, and leave. It replaces the app and opens the
/// new one by itself.
#[tauri::command(async)]
pub fn install_update(app: tauri::AppHandle) -> Result<(), String> {
  let folder = chosen_folder(&app).ok_or("Choose the update folder first.")?;
  let (_, installer) = newest(&folder, current(&app))
    .map_err(|error| error.to_string())?
    .ok_or("There is no newer version in the folder.")?;
  verify(&installer)?;
  Command::new(&installer)
    .args(["/P", "/UPDATE", "/R"])
    .spawn()
    .map_err(|error| format!("The installer did not start: {error}"))?;
  app.exit(0);
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn put(folder: &Path, version: &str, body: &str, checksum: Option<&str>) -> PathBuf {
    let path = folder.join(format!("Fovica_{version}_x64-setup.exe"));
    fs::write(&path, body).unwrap();
    if let Some(text) = checksum {
      fs::write(checksum_path(&path), text).unwrap();
    }
    path
  }

  #[test]
  fn picks_the_newest_finished_installer() {
    let folder = std::env::temp_dir().join(format!("fovica-updates-{}", std::process::id()));
    fs::create_dir_all(&folder).unwrap();
    put(&folder, "0.1.0", "old", Some("x"));
    put(&folder, "0.9.0", "a", Some("x"));
    let ten = put(&folder, "0.10.0", "b", Some("x"));
    put(&folder, "0.11.0", "still being written", None);
    put(&folder, "1.0", "not a version", Some("x"));
    fs::write(folder.join("Other_9.9.9_x64-setup.exe"), "x").unwrap();

    assert_eq!(newest(&folder, (0, 1, 0)).unwrap(), Some(((0, 10, 0), ten.clone())));
    assert_eq!(newest(&folder, (0, 10, 0)).unwrap(), None);
    assert!(newest(&folder.join("gone"), (0, 1, 0)).is_err());

    assert!(verify(&ten).is_err());
    // sha256("b")
    fs::write(
      checksum_path(&ten),
      "3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d  Fovica\n",
    )
    .unwrap();
    assert!(verify(&ten).is_ok());
    fs::remove_dir_all(&folder).unwrap();
  }
}

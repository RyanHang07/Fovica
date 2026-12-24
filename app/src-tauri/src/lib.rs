mod updates;

use std::{
  env,
  io::{BufRead, BufReader},
  path::{Path, PathBuf},
  process::{Child, Command, Stdio},
  sync::{
    Arc, LazyLock, Mutex,
    atomic::{AtomicBool, Ordering},
  },
  thread,
  time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{Emitter, Manager, RunEvent};

const STATUS_EVENT: &str = "sidecar://status";
/// One automatic restart, then the user decides. A crash this long after the
/// last one counts as new.
const AUTO_RESTART_WINDOW: Duration = Duration::from_secs(10 * 60);
/// The sidecar needs up to 3 s to finish a request once its pipe closes.
const STOP_GRACE: Duration = Duration::from_secs(4);

/// A new secret per launch, so knowing Fovica is not enough to call its API.
static TOKEN: LazyLock<String> = LazyLock::new(|| {
  let mut bytes = [0u8; 32];
  getrandom::fill(&mut bytes).expect("the system has no random source");
  bytes.iter().map(|byte| format!("{byte:02x}")).collect()
});

/// What the webview needs to talk to the sidecar. Mirrored in
/// `app/src/lib/sidecar.ts`.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SidecarInfo {
  status: String,
  base: String,
  token: String,
  port: Option<u16>,
  db: String,
  library: String,
  error: Option<String>,
  pid: Option<u32>,
}

/// The locator `fovica-mcp` reads on every call. Kept next to the database in
/// `%APPDATA%\com.fovica.app`.
#[derive(Serialize)]
struct RuntimeFile<'a> {
  host: &'a str,
  port: u16,
  token: &'a str,
  pid: u32,
}

impl SidecarInfo {
  fn starting(db: String, library: String) -> Self {
    Self {
      status: "starting".into(),
      base: String::new(),
      token: TOKEN.clone(),
      port: None,
      db,
      library,
      error: None,
      pid: None,
    }
  }
}

#[derive(Default)]
struct SidecarState {
  info: Mutex<Option<SidecarInfo>>,
  child: Mutex<Option<Child>>,
  /// Held while a sidecar is being replaced, so restarts cannot overlap.
  lifecycle: Mutex<()>,
  last_auto_restart: Mutex<Option<Instant>>,
  closing: AtomicBool,
}

fn publish(app: &tauri::AppHandle, next: SidecarInfo) {
  {
    let state = app.state::<SidecarState>();
    let mut info = state.info.lock().expect("sidecar info lock poisoned");
    *info = Some(next.clone());
  }
  let _ = app.emit(STATUS_EVENT, next);
}

fn update(app: &tauri::AppHandle, change: impl FnOnce(&mut SidecarInfo)) {
  let state = app.state::<SidecarState>();
  let mut guard = state.info.lock().expect("sidecar info lock poisoned");
  if let Some(info) = guard.as_mut() {
    change(info);
    let snapshot = info.clone();
    drop(guard);
    let _ = app.emit(STATUS_EVENT, snapshot);
  }
}

/// `%APPDATA%\com.fovica.app` on Windows. `FOVICA_DB` and `FOVICA_LIBRARY`
/// override the two files for a throwaway library.
fn resolve_paths(app: &tauri::AppHandle) -> Result<(PathBuf, PathBuf), String> {
  let data = app
    .path()
    .app_data_dir()
    .map_err(|error| format!("could not resolve the app data directory: {error}"))?;
  std::fs::create_dir_all(&data).map_err(|error| format!("could not create {}: {error}", data.display()))?;

  let db = env::var("FOVICA_DB")
    .map(PathBuf::from)
    .unwrap_or_else(|_| data.join("fovica.db"));
  let library = env::var("FOVICA_LIBRARY")
    .map(PathBuf::from)
    .unwrap_or_else(|_| data.join("library"));
  std::fs::create_dir_all(&library)
    .map_err(|error| format!("could not create {}: {error}", library.display()))?;
  Ok((db, library))
}

fn runtime_path(app: &tauri::AppHandle) -> Option<PathBuf> {
  app
    .path()
    .app_data_dir()
    .ok()
    .map(|dir| dir.join("runtime.json"))
}

fn write_runtime(app: &tauri::AppHandle, host: &str, port: u16, pid: u32) {
  let Some(path) = runtime_path(app) else {
    return;
  };
  if let Some(parent) = path.parent() {
    let _ = std::fs::create_dir_all(parent);
  }
  let payload = RuntimeFile {
    host,
    port,
    token: &TOKEN,
    pid,
  };
  match serde_json::to_string_pretty(&payload) {
    Ok(text) => {
      if let Err(error) = std::fs::write(&path, text) {
        log::warn!(target: "fovica::sidecar", "could not write {}: {error}", path.display());
        return;
      }
      #[cfg(unix)]
      {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
      }
    }
    Err(error) => log::warn!(target: "fovica::sidecar", "could not serialise runtime: {error}"),
  }
}

fn remove_runtime(app: &tauri::AppHandle) {
  if let Some(path) = runtime_path(app) {
    let _ = std::fs::remove_file(path);
  }
}

/// The stdout thread outlives a restart; only remove the locator it wrote.
fn remove_runtime_for(app: &tauri::AppHandle, pid: u32) {
  let Some(path) = runtime_path(app) else {
    return;
  };
  let ours = std::fs::read_to_string(&path)
    .ok()
    .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
    .and_then(|value| value.get("pid").and_then(|pid| pid.as_u64()))
    == Some(pid as u64);
  if ours {
    let _ = std::fs::remove_file(path);
  }
}

/// A development build runs the package straight from the repository. A release
/// build only knows the packed service beside it (`sidecar/tools/pack.py`), so
/// it behaves the same on every computer. `FOVICA_SIDECAR_DIR` wins in both.
fn resolve_sidecar_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
  if let Ok(value) = env::var("FOVICA_SIDECAR_DIR") {
    let candidate = PathBuf::from(value);
    if candidate.join("fovica").is_dir() {
      return Some(candidate);
    }
  }

  #[cfg(debug_assertions)]
  {
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
      .join("..")
      .join("..")
      .join("sidecar");
    if dev.join("fovica").is_dir() {
      return Some(dev);
    }
  }

  app
    .path()
    .resource_dir()
    .ok()
    .map(|dir| dir.join("service").join("sidecar"))
    .filter(|dir| dir.join("fovica").is_dir())
}

fn resolve_corpus() -> Option<PathBuf> {
  if let Ok(value) = env::var("FOVICA_CORPUS") {
    let candidate = PathBuf::from(value);
    if candidate.join("manifest.jsonl").is_file() {
      return Some(candidate);
    }
  }
  #[cfg(debug_assertions)]
  {
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
      .join("..")
      .join("..")
      .join("corpus");
    if dev.join("manifest.jsonl").is_file() {
      return Some(dev);
    }
  }
  None
}

fn stop_child(app: &tauri::AppHandle) {
  remove_runtime(app);
  let state = app.state::<SidecarState>();
  let child = state.child.lock().expect("sidecar child lock poisoned").take();
  if let Some(mut child) = child {
    // Closing its stdin asks it to finish and leave.
    drop(child.stdin.take());
    let deadline = Instant::now() + STOP_GRACE;
    while Instant::now() < deadline {
      if !matches!(child.try_wait(), Ok(None)) {
        return;
      }
      thread::sleep(Duration::from_millis(25));
    }
    let _ = child.kill();
    let _ = child.wait();
  }
}

/// `FOVICA_PYTHON`, then the Python packed with the service, then the project's
/// own environment, then PATH.
fn resolve_python(sidecar_dir: &Path) -> PathBuf {
  if let Ok(python) = env::var("FOVICA_PYTHON") {
    return python.into();
  }
  let packed = sidecar_dir.join("../python/python.exe");
  if packed.is_file() {
    return packed;
  }
  let local = if cfg!(windows) { ".venv/Scripts/python.exe" } else { ".venv/bin/python" };
  let local = sidecar_dir.join(local);
  if local.is_file() { local } else { "python".into() }
}

/// The sidecar's output closed. If nobody asked it to stop, restart it once.
fn on_sidecar_exit(app: &tauri::AppHandle, pid: u32, last_error: &str) {
  remove_runtime_for(app, pid);
  let state = app.state::<SidecarState>();
  let child = {
    let mut guard = state.child.lock().expect("sidecar child lock poisoned");
    // A stop or a restart takes the child first, so a mismatch means intended.
    if guard.as_ref().map(Child::id) == Some(pid) { guard.take() } else { None }
  };
  let Some(mut child) = child else {
    return;
  };
  let _ = child.kill();
  let _ = child.wait();
  if state.closing.load(Ordering::SeqCst) {
    return;
  }

  let was_ready = state
    .info
    .lock()
    .expect("sidecar info lock poisoned")
    .as_ref()
    .is_some_and(|info| info.status == "ready");
  if was_ready {
    let mut last = state.last_auto_restart.lock().expect("restart lock poisoned");
    if last.is_none_or(|at| at.elapsed() > AUTO_RESTART_WINDOW) {
      *last = Some(Instant::now());
      drop(last);
      log::warn!(target: "fovica::sidecar", "sidecar stopped unexpectedly; restarting it once");
      spawn_sidecar(app.clone());
      return;
    }
  }
  let summary = if was_ready { "It stopped twice." } else { "It could not start." };
  update(app, |info| {
    info.status = "failed".into();
    info.base = String::new();
    info.port = None;
    info.pid = None;
    info.error = Some(format!("{summary} {last_error}").trim().to_string());
  });
}

fn spawn_sidecar(app: tauri::AppHandle) {
  let state = app.state::<SidecarState>();
  let _lifecycle = state.lifecycle.lock().expect("sidecar lifecycle lock poisoned");
  if state.closing.load(Ordering::SeqCst) {
    return;
  }
  stop_child(&app);

  let (db, library) = match resolve_paths(&app) {
    Ok(paths) => paths,
    Err(error) => {
      publish(
        &app,
        SidecarInfo {
          status: "failed".into(),
          base: String::new(),
          token: TOKEN.clone(),
          port: None,
          db: String::new(),
          library: String::new(),
          error: Some(error),
          pid: None,
        },
      );
      return;
    }
  };

  let db_label = db.display().to_string();
  let library_label = library.display().to_string();

  let Some(sidecar_dir) = resolve_sidecar_dir(&app) else {
    publish(
      &app,
      SidecarInfo {
        status: "failed".into(),
        base: String::new(),
        token: TOKEN.clone(),
        port: None,
        db: db_label,
        library: library_label,
        error: Some(
          "sidecar package not found; set FOVICA_SIDECAR_DIR to the sidecar folder".into(),
        ),
        pid: None,
      },
    );
    return;
  };

  publish(&app, SidecarInfo::starting(db_label, library_label));

  let python = resolve_python(&sidecar_dir);
  let mut command = Command::new(&python);
  command
    .current_dir(&sidecar_dir)
    .env("PYTHONUNBUFFERED", "1")
    // The environment, not an argument: command lines show in the process list.
    .env("FOVICA_TOKEN", TOKEN.as_str())
    // Output is read as UTF-8. Without this a name with an accent would end the
    // reader below, which looks the same as the sidecar stopping.
    .args(["-X", "utf8"])
    .arg("-m")
    .arg("fovica")
    .arg("--host")
    .arg("127.0.0.1")
    .arg("--port")
    .arg("0")
    .arg("--db")
    .arg(&db)
    .arg("--library")
    .arg(&library)
    // Held open for as long as the app lives. See `_stop_with_parent`.
    .env("FOVICA_PARENT_PIPE", "1")
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

  if cfg!(debug_assertions) {
    command.arg("--dev");
  }

  let seed = env::var("FOVICA_SEED_CORPUS")
    .map(|value| matches!(value.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
    .unwrap_or(false);
  if seed {
    if let Some(corpus) = resolve_corpus() {
      command.arg("--corpus").arg(corpus);
    }
  }

  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    // Keep the sidecar console hidden when the app runs without a terminal.
    command.creation_flags(0x0800_0000);
  }

  let mut child = match command.spawn() {
    Ok(child) => child,
    Err(error) => {
      update(&app, |info| {
        info.status = "failed".into();
        info.error = Some(format!("could not start {}: {error}", python.display()));
      });
      return;
    }
  };

  let pid = child.id();
  let stdout = child.stdout.take();
  let stderr = child.stderr.take();
  {
    let state = app.state::<SidecarState>();
    *state.child.lock().expect("sidecar child lock poisoned") = Some(child);
  }
  update(&app, |info| info.pid = Some(pid));

  // The last thing it said before stopping, for the error the user sees.
  let last_error = Arc::new(Mutex::new(String::new()));

  if let Some(stdout) = stdout {
    let app = app.clone();
    let sidecar_pid = pid;
    let last_error = last_error.clone();
    thread::spawn(move || {
      for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) else {
          log::info!(target: "fovica::sidecar", "{line}");
          continue;
        };
        if value.get("status").and_then(|value| value.as_str()) != Some("ready") {
          continue;
        }
        let port = value
          .get("port")
          .and_then(|value| value.as_u64())
          .map(|value| value as u16);
        let host = value
          .get("host")
          .and_then(|value| value.as_str())
          .unwrap_or("127.0.0.1")
          .to_string();
        let base = port
          .map(|port| format!("http://{host}:{port}"))
          .unwrap_or_default();
        update(&app, |info| {
          info.status = "ready".into();
          info.port = port;
          info.base = base;
          info.error = None;
        });
        // The shim reads this on every tool call. It must land only after the
        // socket is accepting requests, which is what "ready" means.
        if let Some(port) = port {
          write_runtime(&app, &host, port, sidecar_pid);
        }
      }
      let said = last_error.lock().map(|text| text.clone()).unwrap_or_default();
      on_sidecar_exit(&app, sidecar_pid, &said);
    });
  }

  if let Some(stderr) = stderr {
    thread::spawn(move || {
      for line in BufReader::new(stderr).lines().map_while(Result::ok) {
        log::warn!(target: "fovica::sidecar", "{line}");
        if !line.trim().is_empty() && !line.starts_with("INFO") {
          if let Ok(mut text) = last_error.lock() {
            *text = line.trim().chars().take(300).collect();
          }
        }
      }
    });
  }
}

/// How an agent starts the MCP server of the packed service, which has no
/// `fovica-mcp` on PATH. `None` in a development build.
#[tauri::command]
fn mcp_command(app: tauri::AppHandle) -> Option<String> {
  let python = resolve_sidecar_dir(&app)?.parent()?.join("python").join("python.exe");
  if !python.is_file() {
    return None;
  }
  // Tauri returns `\\?\C:\...`, which shells and many programs refuse.
  let path = python.display().to_string();
  let path = path
    .strip_prefix(r"\\?\")
    .filter(|rest| rest.as_bytes().get(1) == Some(&b':'))
    .unwrap_or(&path);
  Some(format!("\"{path}\" -m fovica.mcp.server"))
}

#[tauri::command]
fn sidecar_info(state: tauri::State<SidecarState>) -> SidecarInfo {
  state
    .info
    .lock()
    .expect("sidecar info lock poisoned")
    .clone()
    .unwrap_or_else(|| SidecarInfo::starting(String::new(), String::new()))
}

#[tauri::command]
fn sidecar_restart(app: tauri::AppHandle) {
  thread::spawn(move || spawn_sidecar(app));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let app = tauri::Builder::default()
    // First, so a second launch ends before it touches the library.
    .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
      if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
      }
    }))
    .manage(SidecarState::default())
    .invoke_handler(tauri::generate_handler![
      sidecar_info,
      sidecar_restart,
      mcp_command,
      updates::update_state,
      updates::choose_update_folder,
      updates::install_update,
    ])
    .plugin(tauri_plugin_dialog::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      let handle = app.handle().clone();
      thread::spawn(move || spawn_sidecar(handle));
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application");

  app.run(|app_handle, event| {
    if let RunEvent::Exit = event {
      app_handle.state::<SidecarState>().closing.store(true, Ordering::SeqCst);
      stop_child(app_handle);
    }
  });
}

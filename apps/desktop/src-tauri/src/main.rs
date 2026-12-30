#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::Read;
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, RunEvent};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SidecarConfig {
    api_url: String,
    ipc_secret: String,
}

struct SidecarState {
    child: Mutex<Option<Child>>,
    config: SidecarConfig,
}

fn pick_ephemeral_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .map(|addr| addr.port())
        .unwrap_or(4310)
}

fn generate_ipc_secret() -> String {
    let mut bytes = [0u8; 32];
    let filled = std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .is_ok();
    if !filled {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = std::process::id() as u128;
        for (idx, chunk) in bytes.chunks_mut(8).enumerate() {
            let mut hasher = RandomState::new().build_hasher();
            hasher.write_u128(now ^ (pid << 32) ^ (idx as u128));
            chunk.copy_from_slice(&hasher.finish().to_le_bytes());
        }
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn locate_sidecar_binary(app: &tauri::AppHandle) -> Option<PathBuf> {
    let bin_name = if cfg!(windows) {
        "libreconta-server.exe"
    } else {
        "libreconta-server"
    };

    // 1. Next to the packaged executable (macOS .app/Contents/MacOS/libreconta-server or Linux/Windows)
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let direct = dir.join(bin_name);
            if direct.exists() {
                return Some(direct);
            }
        }
    }
    // 2. Bundled resource directory fallback
    if let Ok(res_dir) = app.path().resource_dir() {
        let candidate = res_dir.join("binaries").join(bin_name);
        if candidate.exists() {
            return Some(candidate);
        }
    }
    // 3. Development fallback inside src-tauri/binaries/
    let target_triple = option_env!("TAURI_ENV_TARGET_TRIPLE").unwrap_or("aarch64-apple-darwin");
    let dev_ext = if cfg!(windows) { ".exe" } else { "" };
    let dev_bin = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(format!("libreconta-server-{target_triple}{dev_ext}"));
    if dev_bin.exists() {
        return Some(dev_bin);
    }
    None
}

fn spawn_sidecar(app: &tauri::AppHandle, port: u16, ipc_secret: &str) -> Option<Child> {
    let data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("./data"))
        .join("data");
    let _ = std::fs::create_dir_all(&data_dir);

    let bin = locate_sidecar_binary(app)?;
    let mut cmd = Command::new(bin);
    cmd.env("LIBRECONTA_DATA_DIR", data_dir)
        .env("LIBRECONTA_PORT", port.to_string())
        .env("LIBRECONTA_IPC_SECRET", ipc_secret);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn().ok()
}

#[tauri::command]
fn get_sidecar_config(state: tauri::State<'_, SidecarState>) -> SidecarConfig {
    state.config.clone()
}

fn main() {
    let port = pick_ephemeral_port();
    let ipc_secret = generate_ipc_secret();
    let config = SidecarConfig {
        api_url: format!("http://127.0.0.1:{port}"),
        ipc_secret: ipc_secret.clone(),
    };

    let app = tauri::Builder::default()
        .manage(SidecarState {
            child: Mutex::new(None),
            config,
        })
        .invoke_handler(tauri::generate_handler![get_sidecar_config])
        .setup(move |app| {
            let child = spawn_sidecar(app.handle(), port, &ipc_secret);
            if let Ok(mut guard) = app.state::<SidecarState>().child.lock() {
                *guard = child;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building LibreConta Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Ok(mut guard) = app_handle.state::<SidecarState>().child.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    });
}

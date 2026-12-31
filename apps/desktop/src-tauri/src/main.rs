#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use lettre::message::{header::ContentType, Mailbox, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Message, SmtpTransport, Transport};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::Manager;

fn data_root(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("./data"))
        .join("data")
}

fn backup_root(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("./data"))
        .join("backups")
}

fn is_safe_token(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn resolve_db_key_path(root: &Path, key: &str) -> Result<PathBuf, String> {
    match key {
        "/config.db" => Ok(root.join("config.db")),
        "/freetab.db" => Ok(root.join("freetab.db")),
        _ => {
            if let Some(rest) = key.strip_prefix("/company-") {
                if let Some(cod) = rest.strip_suffix(".db") {
                    if is_safe_token(cod) {
                        return Ok(root.join("companies").join(cod).join("company.db"));
                    }
                }
            }
            Err(format!("Invalid database key: {key}"))
        }
    }
}

fn extract_raw_body(body: &InvokeBody) -> Result<Vec<u8>, String> {
    match body {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(val) => serde_json::from_value::<Vec<u8>>(val.clone())
            .map_err(|e| format!("Expected raw binary payload: {e}")),
    }
}

fn atomic_write_file(target: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {e}"))?;
    }
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid target filename".to_string())?;
    let tmp_path = target.with_file_name(format!(".{file_name}.tmp"));
    {
        let mut f = File::create(&tmp_path).map_err(|e| format!("create tmp failed: {e}"))?;
        f.write_all(bytes)
            .map_err(|e| format!("write tmp failed: {e}"))?;
        f.sync_all().map_err(|e| format!("fsync tmp failed: {e}"))?;
    }
    fs::rename(&tmp_path, target).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("atomic rename failed: {e}")
    })
}

#[tauri::command]
fn storage_list_dbs(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let root = data_root(&app);
    let mut keys = Vec::new();
    if root.join("config.db").is_file() {
        keys.push("/config.db".to_string());
    }
    if root.join("freetab.db").is_file() {
        keys.push("/freetab.db".to_string());
    }
    let companies_dir = root.join("companies");
    if let Ok(entries) = fs::read_dir(&companies_dir) {
        for entry in entries.flatten() {
            if let Some(cod) = entry.file_name().to_str() {
                if is_safe_token(cod) && entry.path().join("company.db").is_file() {
                    keys.push(format!("/company-{cod}.db"));
                }
            }
        }
    }
    keys.sort();
    Ok(keys)
}

#[tauri::command]
fn storage_read_db(app: tauri::AppHandle, key: String) -> Result<Response, String> {
    let path = resolve_db_key_path(&data_root(&app), &key)?;
    if !path.is_file() {
        return Ok(Response::new(Vec::<u8>::new()));
    }
    let bytes = fs::read(&path).map_err(|e| format!("Failed reading {key}: {e}"))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn storage_write_db(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
    let key = request
        .headers()
        .get("x-db-key")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-db-key header".to_string())?;
    let path = resolve_db_key_path(&data_root(&app), key)?;
    let bytes = extract_raw_body(request.body())?;
    atomic_write_file(&path, &bytes)?;
    // Clean up any stale WAL/SHM sidecar files left behind by older WAL-mode builds
    let mut wal = path.as_os_str().to_os_string();
    wal.push("-wal");
    let mut shm = path.as_os_str().to_os_string();
    shm.push("-shm");
    let _ = fs::remove_file(wal);
    let _ = fs::remove_file(shm);
    Ok(())
}

#[tauri::command]
fn storage_delete_db(app: tauri::AppHandle, key: String) -> Result<bool, String> {
    if key == "/config.db" || key == "/freetab.db" {
        return Err("Refusing to delete shared workspace database".to_string());
    }
    let path = resolve_db_key_path(&data_root(&app), &key)?;
    if !path.exists() {
        return Ok(false);
    }
    fs::remove_file(&path).map_err(|e| format!("Failed removing {key}: {e}"))?;
    if let Some(parent) = path.parent() {
        let _ = fs::remove_dir(parent);
    }
    Ok(true)
}

#[tauri::command]
fn storage_backup_db(app: tauri::AppHandle, request: Request<'_>) -> Result<String, String> {
    let filename = request
        .headers()
        .get("x-backup-filename")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-backup-filename header".to_string())?;
    let valid_name = !filename.is_empty()
        && filename.len() <= 128
        && filename.ends_with(".db")
        && filename
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.');
    if !valid_name || filename.contains("..") {
        return Err(format!("Invalid backup filename: {filename}"));
    }
    let bytes = extract_raw_body(request.body())?;
    let target = backup_root(&app).join(filename);
    atomic_write_file(&target, &bytes)?;
    Ok(target.to_string_lossy().into_owned())
}

#[derive(Deserialize)]
struct NativeFetchRequest {
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
}

#[derive(Serialize)]
struct NativeFetchResponse {
    status: u16,
    headers: HashMap<String, String>,
    body: String,
}

#[tauri::command]
async fn native_fetch(req: NativeFetchRequest) -> Result<NativeFetchResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let url = req.url.trim().to_string();
        if !url.starts_with("https://") && !url.starts_with("http://") {
            return Err("Only http:// and https:// URLs are allowed".to_string());
        }
        let method = req
            .method
            .unwrap_or_else(|| "GET".to_string())
            .to_uppercase();
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(30))
            .build();
        let mut request = agent.request(&method, &url);
        if let Some(hdrs) = &req.headers {
            for (k, v) in hdrs {
                request = request.set(k, v);
            }
        }
        let result = if let Some(body) = req.body {
            request.send_string(&body)
        } else {
            request.call()
        };

        let read_resp = |resp: ureq::Response| -> Result<NativeFetchResponse, String> {
            let status = resp.status();
            let mut headers = HashMap::new();
            for name in resp.headers_names() {
                if let Some(val) = resp.header(&name) {
                    headers.insert(name.to_lowercase(), val.to_string());
                }
            }
            let mut raw = Vec::new();
            resp.into_reader()
                .take(32 * 1024 * 1024)
                .read_to_end(&mut raw)
                .map_err(|e| format!("Failed reading HTTP response: {e}"))?;
            let body = String::from_utf8_lossy(&raw).into_owned();
            Ok(NativeFetchResponse {
                status,
                headers,
                body,
            })
        };

        match result {
            Ok(resp) => read_resp(resp),
            Err(ureq::Error::Status(_code, resp)) => read_resp(resp),
            Err(ureq::Error::Transport(t)) => Err(format!("Network error: {t}")),
        }
    })
    .await
    .map_err(|e| format!("Fetch task join error: {e}"))?
}

#[derive(Serialize)]
struct DbfFilePair {
    table_name: String,
    dbf_name: String,
    fpt_name: Option<String>,
}

#[derive(Serialize)]
struct DbfInspectResult {
    exists: bool,
    abs_path: String,
    files: Vec<DbfFilePair>,
}

#[tauri::command]
fn dbf_inspect_dir(source_path: String) -> Result<DbfInspectResult, String> {
    let p = PathBuf::from(source_path.trim());
    let abs = fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
    let abs_str = abs.to_string_lossy().into_owned();
    if !abs.is_dir() {
        return Ok(DbfInspectResult {
            exists: false,
            abs_path: abs_str,
            files: Vec::new(),
        });
    }

    let mut all_names: Vec<String> = Vec::new();
    let entries = fs::read_dir(&abs).map_err(|e| format!("Failed reading directory: {e}"))?;
    for entry in entries.flatten() {
        if entry.path().is_file() {
            if let Some(name) = entry.file_name().to_str() {
                all_names.push(name.to_string());
            }
        }
    }

    let mut fpt_by_lower_stem: HashMap<String, String> = HashMap::new();
    for name in &all_names {
        if name.len() > 4 && name[name.len() - 4..].eq_ignore_ascii_case(".fpt") {
            let stem = name[..name.len() - 4].to_lowercase();
            fpt_by_lower_stem.insert(stem, name.clone());
        }
    }

    let mut files: Vec<DbfFilePair> = Vec::new();
    for name in &all_names {
        if name.len() > 4 && name[name.len() - 4..].eq_ignore_ascii_case(".dbf") {
            let stem = name[..name.len() - 4].to_lowercase();
            let fpt_name = fpt_by_lower_stem.get(&stem).cloned();
            files.push(DbfFilePair {
                table_name: stem,
                dbf_name: name.clone(),
                fpt_name,
            });
        }
    }
    files.sort_by(|a, b| a.table_name.cmp(&b.table_name));

    Ok(DbfInspectResult {
        exists: true,
        abs_path: abs_str,
        files,
    })
}

#[tauri::command]
fn dbf_read_file(dir_path: String, file_name: String) -> Result<Response, String> {
    let fname_path = Path::new(&file_name);
    let mut comps = fname_path.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => {}
        _ => return Err(format!("Invalid file name: {file_name}")),
    }
    let full = Path::new(&dir_path).join(fname_path);
    let bytes = fs::read(&full).map_err(|e| format!("Failed reading {}: {e}", full.display()))?;
    Ok(Response::new(bytes))
}

#[derive(Deserialize)]
struct SmtpConfigInput {
    host: String,
    port: u16,
    secure: Option<bool>,
    username: Option<String>,
    password: Option<String>,
    from_email: String,
    from_name: Option<String>,
}

#[derive(Deserialize)]
struct SmtpMessageInput {
    to_email: String,
    subject: String,
    body: String,
    html_body: Option<String>,
}

#[derive(Serialize)]
struct SmtpSendResult {
    ok: bool,
    response: String,
}

#[tauri::command]
async fn send_smtp(cfg: SmtpConfigInput, msg: SmtpMessageInput) -> Result<SmtpSendResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let host = cfg.host.trim();
        if host.is_empty() {
            return Err("SMTP host is empty".to_string());
        }
        let port = if cfg.port == 0 { 587 } else { cfg.port };
        let implicit_tls = cfg.secure.unwrap_or(false) || port == 465;

        let from_addr = if cfg.from_email.trim().is_empty() {
            cfg.username
                .as_deref()
                .unwrap_or("noreply@libreconta.local")
                .trim()
        } else {
            cfg.from_email.trim()
        };
        let from_mailbox = Mailbox::new(
            cfg.from_name
                .as_ref()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
            from_addr
                .parse()
                .map_err(|e| format!("Invalid sender email '{from_addr}': {e}"))?,
        );
        let to_mailbox: Mailbox = msg
            .to_email
            .trim()
            .parse()
            .map_err(|e| format!("Invalid recipient email '{}': {e}", msg.to_email))?;

        let is_html = msg
            .html_body
            .as_ref()
            .map(|h| !h.trim().is_empty())
            .unwrap_or(false);
        let body_text = if is_html {
            msg.html_body.unwrap_or_default()
        } else {
            msg.body
        };

        let email = Message::builder()
            .from(from_mailbox)
            .to(to_mailbox)
            .subject(msg.subject)
            .singlepart(
                SinglePart::builder()
                    .header(if is_html {
                        ContentType::TEXT_HTML
                    } else {
                        ContentType::TEXT_PLAIN
                    })
                    .body(body_text),
            )
            .map_err(|e| format!("Failed building email: {e}"))?;

        let mut builder = if implicit_tls {
            SmtpTransport::relay(host)
                .map_err(|e| format!("SMTP TLS relay error: {e}"))?
                .port(port)
        } else {
            SmtpTransport::starttls_relay(host)
                .map_err(|e| format!("SMTP STARTTLS relay error: {e}"))?
                .port(port)
        };

        if let Some(user) = cfg.username.as_ref().map(|u| u.trim()).filter(|u| !u.is_empty()) {
            let creds = Credentials::new(
                user.to_string(),
                cfg.password.unwrap_or_default(),
            );
            builder = builder.credentials(creds);
        }

        let mailer = builder.timeout(Some(Duration::from_secs(20))).build();
        let resp = mailer
            .send(&email)
            .map_err(|e| format!("SMTP send failed: {e}"))?;
        let text = resp.message().collect::<Vec<_>>().join(" ");
        Ok(SmtpSendResult {
            ok: true,
            response: format!("{} {}", resp.code(), text).trim().to_string(),
        })
    })
    .await
    .map_err(|e| format!("SMTP task join error: {e}"))?
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            storage_list_dbs,
            storage_read_db,
            storage_write_db,
            storage_delete_db,
            storage_backup_db,
            native_fetch,
            dbf_inspect_dir,
            dbf_read_file,
            send_smtp,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LibreConta Tauri application");
}

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::UpdaterExt;

/// The app config directory, created on first use. Holds `last_file.txt`, `recent.json` and
/// the `working.novel` autosave. Falls back to the current directory if the OS reports none.
fn config_dir(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let _ = fs::create_dir_all(&dir);
    dir
}

fn last_file_ptr(app: &tauri::AppHandle) -> PathBuf {
    config_dir(app).join("last_file.txt")
}

// Keep each running instance's recovery copy private. The OS releases its
// lock after a crash. Prefer an abandoned snapshot over an empty slot.
struct RecoverySlot {
    path: PathBuf,
    _lock: fs::File,
}

fn claim_recovery(dir: &Path) -> std::io::Result<RecoverySlot> {
    let path_for = |n: u32| {
        dir.join(if n == 0 {
            "working.novel".into()
        } else {
            format!("working-{n}.novel")
        })
    };
    let mut existing = Vec::new();
    for entry in fs::read_dir(dir)? {
        let name = entry?.file_name();
        let name = name.to_string_lossy();
        if name == "working.novel" {
            existing.push(0);
        } else if let Some(n) = name
            .strip_prefix("working-")
            .and_then(|s| s.strip_suffix(".novel"))
            .and_then(|s| s.parse::<u32>().ok())
        {
            existing.push(n);
        }
    }
    existing.sort_unstable();
    for n in existing.into_iter().chain(0..u32::MAX) {
        let path = path_for(n);
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path.with_extension("lock"))?;
        match lock.try_lock() {
            Ok(()) => return Ok(RecoverySlot { path, _lock: lock }),
            Err(std::fs::TryLockError::WouldBlock) => continue,
            Err(std::fs::TryLockError::Error(e)) => return Err(e),
        }
    }
    Err(std::io::Error::other("no recovery slots available"))
}

fn working_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let slot = app.state::<Result<RecoverySlot, String>>();
    slot.inner()
        .as_ref()
        .map(|slot| slot.path.clone())
        .map_err(Clone::clone)
}

fn recent_path(app: &tauri::AppHandle) -> PathBuf {
    config_dir(app).join("recent.json")
}

fn read_recent(app: &tauri::AppHandle) -> Vec<String> {
    fs::read_to_string(recent_path(app))
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|p| PathBuf::from(p).exists())
        .collect()
}

fn last_file(app: &tauri::AppHandle) -> Option<String> {
    let path = fs::read_to_string(last_file_ptr(app)).ok()?;
    let path = path.trim().to_string();
    if path.is_empty() || !PathBuf::from(&path).exists() {
        return None;
    }
    Some(path)
}

/* ---------------- file access allowlist ---------------- */

/// Paths chosen by the user in a native dialog, the file manager or an OS drop.
///
/// The file commands below take a path from the webview, and the webview renders content
/// from `.novel` files that may come from anyone. So that a script smuggled in through such a
/// file cannot read or overwrite arbitrary files, every path-taking command only accepts a
/// path the user chose via the OS, or one they opened in an earlier session (the recent
/// list and the last file, which only ever receive paths that passed this check).
#[derive(Default)]
struct GrantedPaths(Mutex<HashSet<PathBuf>>);

// The lock ignores poisoning: a panic elsewhere must not turn every later file command into
// a panic too, and a set of paths has no invariant a half-finished insert could break.
impl GrantedPaths {
    fn grant(&self, path: &Path) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(path_key(path));
    }

    fn contains(&self, key: &Path) -> bool {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(key)
    }
}

/// Comparison key for a path: the canonical path, or for a file that does not exist yet (a
/// Save-As target) its canonical parent joined with the file name. `..` segments and
/// symlinked directories therefore cannot dress up a different file as a granted one.
///
/// Only ever compare keys with keys: on Windows `canonicalize` yields a `\\?\` verbatim path
/// that never equals the plain spelling the dialog returned.
fn path_key(path: &Path) -> PathBuf {
    if let Ok(p) = path.canonicalize() {
        return p;
    }
    match (path.parent(), path.file_name()) {
        (Some(dir), Some(name)) => {
            let dir = if dir.as_os_str().is_empty() {
                Path::new(".")
            } else {
                dir
            };
            dir.canonicalize()
                .unwrap_or_else(|_| dir.to_path_buf())
                .join(name)
        }
        _ => path.to_path_buf(),
    }
}

/// Whether `key` (see `path_key`) may be read or written: granted in this session, or one
/// of the paths remembered from earlier sessions.
fn is_allowed(granted: &GrantedPaths, key: &Path, remembered: &[String]) -> bool {
    granted.contains(key) || remembered.iter().any(|p| path_key(Path::new(p)) == key)
}

/// The gate every command that takes a path from the webview must pass through. Accepts a
/// path granted in this session or remembered from an earlier one (which is then granted, so
/// `recent.json` is read only once per path).
///
/// Returns the path that was authorised — the canonical `path_key` — and callers do their
/// I/O on exactly that path. Writing through a symlinked `.novel` therefore updates the link's
/// target and keeps the link (renaming over the literal link path would replace the link
/// with a regular file whose key no longer matches, locking the user out of their own file).
fn check_path(
    app: &tauri::AppHandle,
    granted: &GrantedPaths,
    path: &str,
) -> Result<PathBuf, String> {
    if path.is_empty() {
        return Err("no path given".into());
    }
    let p = PathBuf::from(path);
    let key = path_key(&p);
    if granted.contains(&key) {
        return Ok(key);
    }
    let mut remembered = read_recent(app);
    remembered.extend(last_file(app));
    if is_allowed(granted, &key, &remembered) {
        granted.grant(&p);
        return Ok(key);
    }
    Err(format!(
        "access denied: {path} was not chosen in a file dialog"
    ))
}

/// File name for a menu label. Splits on `/` and `\` alike: Windows paths may use either.
fn base_name(path: &str) -> String {
    path.replace('\\', "/")
        .rsplit('/')
        .next()
        .unwrap_or(path)
        .to_string()
}

/* ---------------- commands ---------------- */

// The dialogs are async commands: synchronous commands run on the main thread, where the
// dialog plugin's blocking_* calls must not be used (they wait for the event loop that the
// main thread is supposed to be running). The blocking call happens on a worker thread.
// Each dialog is parented to the window exactly as the plugin's own `open`/`save` commands
// do it (open: Windows and macOS only; save: every desktop OS), so it stays modal (Windows)
// or a sheet (macOS) instead of leaving the editor usable underneath. On Linux it cannot be
// made modal, so the frontend shields the window while a dialog is pending (pickPath in
// src/js/bridge.js). Granting the returned path is what lets the file commands below touch it.
#[tauri::command]
async fn pick_open(
    manuscript: Option<bool>,
    theme: Option<bool>,
    app: tauri::AppHandle,
    window: tauri::Window,
    granted: State<'_, GrantedPaths>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        #[allow(unused_mut)]
        let mut dialog = app.dialog().file();
        #[cfg(any(windows, target_os = "macos"))]
        {
            dialog = dialog.set_parent(&window);
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        let _ = &window;
        let dialog = if theme.unwrap_or(false) {
            dialog.add_filter("NovelCraft theme", &["json"])
        } else if manuscript.unwrap_or(false) {
            dialog.add_filter("DOCX, Markdown, TXT", &["docx", "md", "markdown", "txt"])
        } else {
            dialog.add_filter("NovelCraft project", &["novel"])
        };
        dialog
            .add_filter("All files", &["*"])
            .blocking_pick_file()
            .and_then(|f| f.into_path().ok())
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(p) = &picked {
        granted.grant(p);
    }
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn pick_save(
    app: tauri::AppHandle,
    window: tauri::Window,
    granted: State<'_, GrantedPaths>,
    default_name: String,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let ext = default_name
            .rsplit('.')
            .next()
            .unwrap_or("novel")
            .to_string();
        app.dialog()
            .file()
            .set_parent(&window)
            .set_file_name(&default_name)
            .add_filter("File", &[ext.as_str()])
            .add_filter("All files", &["*"])
            .blocking_save_file()
            .and_then(|f| f.into_path().ok())
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(p) = &picked {
        granted.grant(p);
    }
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

// The read/write commands stay synchronous on purpose: running on the main thread keeps
// them in call order, and the frontend relies on a later save never being overtaken by an
// earlier one.
#[tauri::command]
fn read_manuscript(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    let path = check_path(&app, &granted, &path)?;
    read_bounded(path, 32 * 1024 * 1024).map(tauri::ipc::Response::new)
}

#[tauri::command]
fn read_theme(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<String, String> {
    let path = check_path(&app, &granted, &path)?;
    String::from_utf8(read_bounded(path, 16 * 1024)?).map_err(|e| e.to_string())
}

// Keep legacy files with large embedded attachments readable. Admission of
// new materials has a much smaller budget in the editor. Recovery also holds
// the source path, revision and timestamp alongside the book.
const BOOK_BYTES: u64 = 128 * 1024 * 1024;
const RECOVERY_BYTES: u64 = BOOK_BYTES + 1024 * 1024;
const SIZE_ERROR: &str = "novel-too-large";

fn check_size(size: u64, max: u64) -> std::io::Result<()> {
    if size > max {
        return Err(std::io::Error::other(SIZE_ERROR));
    }
    Ok(())
}

fn read_bytes(path: &Path, max: u64) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let file = fs::File::open(path)?;
    check_size(file.metadata()?.len(), max)?;
    // The file can grow between stat and read.
    let mut bytes = Vec::new();
    file.take(max + 1).read_to_end(&mut bytes)?;
    check_size(bytes.len() as u64, max)?;
    Ok(bytes)
}

fn read_bounded(path: PathBuf, max: u64) -> Result<Vec<u8>, String> {
    read_bytes(&path, max).map_err(|error| {
        if error.to_string() == SIZE_ERROR {
            "too large".into()
        } else {
            error.to_string()
        }
    })
}

fn read_book(path: &Path, max: u64) -> std::io::Result<String> {
    String::from_utf8(read_bytes(path, max)?)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
}

#[tauri::command]
fn read_text(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<String, String> {
    let path = check_path(&app, &granted, &path)?;
    read_book(&path, BOOK_BYTES).map_err(|e| e.to_string())
}

/// Write via a temporary file in the same directory, flushed to disk, then renamed over the
/// target: a crash or power loss leaves either the old file or the new one, never a torn
/// or empty one. The temporary file is removed if anything fails.
///
/// Same directory because a rename is only atomic within one file system. The directory
/// itself is not fsynced, so a power loss right after the rename may bring back the old
/// version, but never a partial one.
fn atomic_write(target: &Path, contents: impl AsRef<[u8]>) -> std::io::Result<()> {
    checked_write(target, contents, || Ok(()))
}

fn checked_write(
    target: &Path,
    contents: impl AsRef<[u8]>,
    before_commit: impl FnOnce() -> std::io::Result<()>,
) -> std::io::Result<()> {
    let dir = target.parent().unwrap_or_else(|| Path::new(""));
    let epoch = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let temp_path = dir.join(format!(
        ".~tmp_{}_{}_{}.tmp",
        std::process::id(),
        epoch.as_secs(),
        epoch.subsec_nanos()
    ));

    let mut f = fs::File::create_new(&temp_path)?;
    let written = (move || {
        #[cfg(unix)]
        if let Ok(meta) = fs::metadata(target) {
            f.set_permissions(meta.permissions())?;
        }
        f.write_all(contents.as_ref())?;
        f.sync_all()
    })();
    if let Err(e) = written
        .and_then(|_| before_commit())
        .and_then(|_| fs::rename(&temp_path, target))
    {
        let _ = fs::remove_file(&temp_path);
        return Err(e);
    }
    Ok(())
}

fn check_export_target(path: &Path) -> Result<(), String> {
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("novel"))
    {
        return Err("cannot export over a manuscript".into());
    }
    Ok(())
}

#[tauri::command]
fn write_text(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
    content: String,
) -> Result<(), String> {
    let path = check_path(&app, &granted, &path)?;
    check_export_target(&path)?;
    atomic_write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_last_file(app: tauri::AppHandle) -> Option<String> {
    last_file(&app)
}

#[tauri::command]
fn set_last_file(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<(), String> {
    check_path(&app, &granted, &path)?;
    atomic_write(&last_file_ptr(&app), path).map_err(|e| e.to_string())
}

/// Crash-recovery snapshot of unsaved work (`localBackup` in src/js/autosave.js). Takes no path: it always
/// writes to the assigned recovery slot in the config dir, so it needs no allowlist check.
#[tauri::command]
fn autosave(app: tauri::AppHandle, content: String) -> Result<(), String> {
    check_size(content.len() as u64, RECOVERY_BYTES).map_err(|e| e.to_string())?;
    atomic_write(&working_file(&app)?, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_autosave(app: tauri::AppHandle) -> Result<Option<String>, String> {
    match read_book(&working_file(&app)?, RECOVERY_BYTES) {
        Ok(content) => Ok(Some(content)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn clear_autosave(app: tauri::AppHandle) -> Result<(), String> {
    let p = working_file(&app)?;
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())
    } else {
        Ok(())
    }
}

/// Write a binary file (EPUB / DOCX / images) from a base64-encoded payload.
#[tauri::command]
fn write_binary(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
    base64: String,
) -> Result<(), String> {
    let path = check_path(&app, &granted, &path)?;
    check_export_target(&path)?;
    let bytes = b64_decode(&base64).ok_or_else(|| "invalid base64".to_string())?;
    atomic_write(&path, bytes).map_err(|e| e.to_string())
}

fn b64_decode(s: &str) -> Option<Vec<u8>> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    STANDARD.decode(s).ok()
}

/* ---------------- backups ---------------- */

// Every save of a .novel file first copies the version on disk into
// <app local data>/backups/<fnv64 of the canonical path>/<unix seconds>.novel, at most once
// per BACKUP_INTERVAL_SECS per file (autosave runs every 30 s). The directory keeps the
// newest BACKUP_KEEP_RECENT copies plus, for the last BACKUP_KEEP_DAYS days, the newest copy
// of each day. "Restore from Backup…" in the app lists and loads them.
const BACKUP_KEEP_RECENT: usize = 20;
const BACKUP_KEEP_DAYS: u64 = 30;
const BACKUP_INTERVAL_SECS: u64 = 600;

/// The minimum time between two backups of one file. NOVELCRAFT_BACKUP_INTERVAL_SECS
/// overrides it (the desktop e2e suite sets 0).
fn backup_interval() -> u64 {
    std::env::var("NOVELCRAFT_BACKUP_INTERVAL_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(BACKUP_INTERVAL_SECS)
}

fn backups_root(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| config_dir(app))
        .join("backups")
}

/// FNV-1a, 64-bit: a stable, dependency-free name for a file's backup directory.
fn fnv1a64(s: &str) -> u64 {
    s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

/// Backup directory of the file whose canonical path (see `path_key`) is `key`. Every spelling
/// of one file therefore shares a directory, while a moved or renamed file starts a new one.
fn backup_dir(root: &Path, key: &Path) -> PathBuf {
    root.join(format!("{:016x}", fnv1a64(&key.to_string_lossy())))
}

/// The creation time encoded in a backup's file name, if it is one (`<unix seconds>.novel`).
/// Anything else — including path tricks like `../x` — is not a backup name. The explicit
/// ASCII-digit check matters: `u64::parse` alone would accept `+1`, a name that maps to a
/// different file than `1.novel`.
fn backup_time(name: &str) -> Option<u64> {
    let secs = name.strip_suffix(".novel")?;
    if secs.is_empty() || secs.len() > 20 || !secs.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    secs.parse().ok()
}

/// Backup times found in `dir`, newest first.
fn backup_times(dir: &Path) -> Vec<u64> {
    let mut times: Vec<u64> = fs::read_dir(dir)
        .map(|it| {
            it.filter_map(|e| e.ok())
                .filter_map(|e| backup_time(&e.file_name().to_string_lossy()))
                .collect()
        })
        .unwrap_or_default();
    times.sort_unstable_by(|a, b| b.cmp(a));
    times
}

/// Which backups to delete: all but the newest `BACKUP_KEEP_RECENT`, except that the newest
/// backup of each of the last `BACKUP_KEEP_DAYS` days (UTC) is kept too.
fn backups_to_prune(times_newest_first: &[u64], now: u64) -> Vec<u64> {
    let cutoff_day = (now / 86_400).saturating_sub(BACKUP_KEEP_DAYS);
    let mut seen_days = HashSet::new();
    let mut doomed = Vec::new();
    for (i, &t) in times_newest_first.iter().enumerate() {
        let day = t / 86_400;
        let newest_of_day = seen_days.insert(day);
        if i < BACKUP_KEEP_RECENT || (newest_of_day && day >= cutoff_day) {
            continue;
        }
        doomed.push(t);
    }
    doomed
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default()
}

/// Copy the current on-disk version of `file` (a canonical path) into its backup directory,
/// unless a backup younger than `interval` exists (and `force` is off) or one already holds
/// the same bytes. Then prune. Returns whether a new backup was written.
///
/// Backups dated after `now` (the clock was set back) don't hold automatic backups off, and a
/// name already taken moves on to the next free second: a kept version is never overwritten.
fn backup_file(
    root: &Path,
    file: &Path,
    now: u64,
    interval: u64,
    force: bool,
) -> std::io::Result<bool> {
    if !file.is_file() {
        return Ok(false);
    }
    let dir = backup_dir(root, file);
    fs::create_dir_all(&dir)?;
    let times = backup_times(&dir);
    if !force && times.iter().any(|&t| t <= now && now - t < interval) {
        return Ok(false);
    }
    backup_contents(&dir, file, now, times, &read_bytes(file, BOOK_BYTES)?)
}

fn backup_contents(
    dir: &Path,
    file: &Path,
    now: u64,
    mut times: Vec<u64>,
    current: &[u8],
) -> std::io::Result<bool> {
    check_size(current.len() as u64, BOOK_BYTES)?;
    // Any copy, not just the newest: a restored old version that was saved again is kept already.
    let kept = times.iter().any(|t| {
        let f = dir.join(format!("{t}.novel"));
        fs::metadata(&f).is_ok_and(|m| m.len() == current.len() as u64)
            && read_bytes(&f, BOOK_BYTES).is_ok_and(|b| b == current)
    });
    if kept {
        return Ok(false);
    }
    let mut name = now;
    while times.contains(&name) {
        name += 1;
    }
    atomic_write(&dir.join(format!("{name}.novel")), current)?;
    // For people browsing the backups folder (the hashed directory name says nothing); the
    // app never reads it.
    let _ = atomic_write(&dir.join("source.txt"), file.to_string_lossy().as_bytes());
    times.push(name);
    times.sort_unstable_by(|a, b| b.cmp(a));
    for t in backups_to_prune(&times, now) {
        let _ = fs::remove_file(dir.join(format!("{t}.novel")));
    }
    Ok(true)
}

#[derive(serde::Serialize)]
struct BackupInfo {
    name: String,
    created: u64,
    size: u64,
}

fn digest(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

fn revision(path: &Path) -> std::io::Result<String> {
    use sha2::{Digest, Sha256};
    match fs::File::open(path) {
        Ok(file) => {
            use std::io::Read;
            check_size(file.metadata()?.len(), BOOK_BYTES)?;
            let mut hash = Sha256::new();
            let n = std::io::copy(&mut file.take(BOOK_BYTES + 1), &mut hash)?;
            check_size(n, BOOK_BYTES)?;
            Ok(format!("{:x}", hash.finalize()))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("missing".into()),
        Err(e) => Err(e),
    }
}

#[tauri::command]
async fn file_revision(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<String, String> {
    let path = check_path(&app, &granted, &path)?;
    tauri::async_runtime::spawn_blocking(move || revision(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn read_novel(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<serde_json::Value, String> {
    let content = read_text(app, granted, path)?;
    // The fingerprint must describe the very bytes sent to the editor.
    Ok(serde_json::json!({"revision":digest(content.as_bytes()), "content":content}))
}

// Lock a stable entry outside the synced directory. Renaming the novel replaces
// its inode, so locking the manuscript itself would leave a race between windows.
fn lock_book(root: &Path, path: &Path) -> std::io::Result<fs::File> {
    let dir = backup_dir(root, path);
    fs::create_dir_all(&dir)?;
    let file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join(".lock"))?;
    file.lock()?;
    Ok(file)
}

#[tauri::command]
fn backup_snapshot(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
    content: String,
) -> Result<bool, String> {
    let path = check_path(&app, &granted, &path)?;
    let root = backups_root(&app);
    let _lock = lock_book(&root, &path).map_err(|e| e.to_string())?;
    let dir = backup_dir(&root, &path);
    backup_contents(
        &dir,
        &path,
        now_secs(),
        backup_times(&dir),
        content.as_bytes(),
    )
    .map_err(|e| e.to_string())
}

fn ensure_revision(path: &Path, expected: &str) -> std::io::Result<()> {
    let actual = revision(path)?;
    if actual != expected {
        return Err(std::io::Error::other(format!("conflict:{actual}")));
    }
    Ok(())
}

fn save_checked(
    root: &Path,
    path: &Path,
    content: &[u8],
    expected: &str,
    resolving: bool,
) -> std::io::Result<String> {
    check_size(content.len() as u64, BOOK_BYTES)?;
    let _lock = lock_book(root, path)?;
    let next = digest(content);
    ensure_revision(path, expected)?;
    if expected == next {
        return Ok(next);
    }
    // A user-approved overwrite must preserve exactly the version they accepted.
    if resolving && expected != "missing" {
        let bytes = read_bytes(path, BOOK_BYTES)?;
        let actual = digest(&bytes);
        if actual != expected {
            return Err(std::io::Error::other(format!("conflict:{actual}")));
        }
        let dir = backup_dir(root, path);
        backup_contents(&dir, path, now_secs(), backup_times(&dir), &bytes)?;
    } else if let Err(e) = backup_file(root, path, now_secs(), backup_interval(), false) {
        eprintln!("backup of {} failed: {e}", path.display());
    }
    // Sync clients do not take our lock. Recheck after the potentially slow backup and fsync.
    checked_write(path, content, || ensure_revision(path, expected))?;
    Ok(next)
}

#[tauri::command]
async fn save_novel(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
    content: String,
    expected: Option<String>,
    resolving: Option<bool>,
) -> Result<String, String> {
    let path = check_path(&app, &granted, &path)?;
    let root = backups_root(&app);
    tauri::async_runtime::spawn_blocking(move || {
        save_checked(
            &root,
            &path,
            content.as_bytes(),
            expected.as_deref().unwrap_or("missing"),
            resolving.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

/// Back up the current on-disk version right now (ignoring the interval) — used before a
/// restore replaces the editor content with an older version.
#[tauri::command]
fn backup_now(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<bool, String> {
    let path = check_path(&app, &granted, &path)?;
    let _lock = lock_book(&backups_root(&app), &path).map_err(|e| e.to_string())?;
    backup_file(
        &backups_root(&app),
        &path,
        now_secs(),
        backup_interval(),
        true,
    )
    .map_err(|e| e.to_string())
}

/// The backups of a file the app may access, newest first.
#[tauri::command]
fn list_backups(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<Vec<BackupInfo>, String> {
    let path = check_path(&app, &granted, &path)?;
    let dir = backup_dir(&backups_root(&app), &path);
    Ok(backup_times(&dir)
        .into_iter()
        .map(|t| {
            let name = format!("{t}.novel");
            let size = fs::metadata(dir.join(&name)).map(|m| m.len()).unwrap_or(0);
            BackupInfo {
                name,
                created: t,
                size,
            }
        })
        .collect())
}

/// The content of one backup of a file the app may access.
#[tauri::command]
fn read_backup(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
    name: String,
) -> Result<String, String> {
    let path = check_path(&app, &granted, &path)?;
    if backup_time(&name).is_none() {
        return Err(format!("not a backup: {name}"));
    }
    read_book(
        &backup_dir(&backups_root(&app), &path).join(name),
        BOOK_BYTES,
    )
    .map_err(|e| e.to_string())
}

/* ---------------- window controls ---------------- */

#[tauri::command]
fn minimize_window(window: tauri::Window) {
    let _ = window.minimize();
}

#[tauri::command]
fn maximize_window(window: tauri::Window) {
    let _ = window.maximize();
}

#[tauri::command]
fn unmaximize_window(window: tauri::Window) {
    let _ = window.unmaximize();
}

/// Destroy the window without re-emitting a CloseRequested event
/// (the frontend has already handled the unsaved-changes dialog).
#[tauri::command]
fn close_window(window: tauri::Window) {
    let _ = window.destroy();
}

#[tauri::command]
fn is_maximized(window: tauri::Window) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
fn set_decorations(window: tauri::Window, on: bool) -> Result<(), String> {
    fit_window(&window, on).map_err(|e| e.to_string())
}

// Restored window dimensions may have been saved on a larger monitor.
// Work area, position and frame sizes here are all in physical pixels.
fn fit_window(window: &tauri::Window, on: bool) -> tauri::Result<()> {
    window.set_decorations(on)?;
    if window.is_maximized()? || window.is_fullscreen()? {
        return Ok(());
    }
    let Some(monitor) = window.current_monitor()? else {
        return Ok(());
    };
    let area = monitor.work_area();
    let outer = window.outer_size()?;
    let inner = window.inner_size()?;
    if outer.width > area.size.width || outer.height > area.size.height {
        let w = outer.width.min(area.size.width);
        let h = outer.height.min(area.size.height);
        let pos = window.outer_position()?;
        window.set_size(tauri::PhysicalSize::new(
            inner.width.saturating_sub(outer.width - w).max(1),
            inner.height.saturating_sub(outer.height - h).max(1),
        ))?;
        window.set_position(tauri::PhysicalPosition::new(
            pos.x.clamp(
                area.position.x,
                area.position.x + (area.size.width - w) as i32,
            ),
            pos.y.clamp(
                area.position.y,
                area.position.y + (area.size.height - h) as i32,
            ),
        ))?;
    }
    Ok(())
}

#[tauri::command]
fn set_window_title(window: tauri::Window, title: String) {
    let _ = window.set_title(&format!("NovelCraft · {}", title));
}

/* ---------------- recent files ---------------- */

#[tauri::command]
fn get_recent_files(app: tauri::AppHandle) -> Vec<String> {
    read_recent(&app)
}

#[tauri::command]
fn add_recent_file(
    app: tauri::AppHandle,
    granted: State<'_, GrantedPaths>,
    path: String,
) -> Result<(), String> {
    check_path(&app, &granted, &path)?;
    let mut list = read_recent(&app);
    list.retain(|p| p != &path);
    list.insert(0, path);
    list.truncate(5);
    fs::write(
        recent_path(&app),
        serde_json::to_string(&list).unwrap_or_else(|_| "[]".into()),
    )
    .map_err(|e| e.to_string())
}

/* ---------------- menu ---------------- */

/// The native menu. Item ids are the payload of the `menu` event (see `on_menu_event`) that
/// src/js/menu.js dispatches on; keep the two in sync. `labels` maps an item id (or a submenu
/// key: file, edit, view, help, open_recent, recent_none, quit, cut, copy, paste, select_all) to
/// its text in the interface language; anything missing keeps its English label. At launch the
/// map is empty, and the frontend replaces the menu with translated labels via set_menu_labels.
fn build_menu(
    app: &tauri::AppHandle,
    labels: &HashMap<String, String>,
) -> tauri::Result<Menu<tauri::Wry>> {
    let l = |key: &str, english: &str| labels.get(key).cloned().unwrap_or_else(|| english.into());
    let item = |id: &str, english: &str, accel: Option<&str>| {
        MenuItem::with_id(app, id, l(id, english), true, accel)
    };
    // The recent list as it is when the menu is built. Every path in recent.json is granted:
    // those at launch in `run`, later ones by add_recent_file, which only takes granted paths.
    let recent = read_recent(app);
    let recent_items: Vec<MenuItem<tauri::Wry>> = if recent.is_empty() {
        vec![MenuItem::with_id(
            app,
            "recent_none",
            l("recent_none", "No recent files"),
            false,
            None::<&str>,
        )?]
    } else {
        recent
            .iter()
            .map(|p| {
                MenuItem::with_id(
                    app,
                    format!("recent:{}", p),
                    base_name(p),
                    true,
                    None::<&str>,
                )
            })
            .collect::<tauri::Result<Vec<_>>>()?
    };
    let recent_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = recent_items
        .iter()
        .map(|i| i as &dyn tauri::menu::IsMenuItem<tauri::Wry>)
        .collect();
    let open_recent =
        Submenu::with_items(app, l("open_recent", "Open Recent"), true, &recent_refs)?;

    let file = Submenu::with_items(
        app,
        l("file", "File"),
        true,
        &[
            &item("new", "New Novel", None)?,
            &item("open", "Open…", Some("CmdOrCtrl+O"))?,
            &item("import", "Import manuscript…", None)?,
            &open_recent,
            &item("save", "Save", Some("CmdOrCtrl+S"))?,
            &item("save_as", "Save As…", Some("CmdOrCtrl+Shift+S"))?,
            &item("restore_backup", "Restore from Backup…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item("compile", "Compile Novel…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item("export_txt", "Export as TXT", None)?,
            &item("export_html", "Export as HTML", None)?,
            &item("export_md", "Export as Markdown", None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some(&l("quit", "Quit")))?,
        ],
    )?;

    let edit = Submenu::with_items(
        app,
        l("edit", "Edit"),
        true,
        // Undo/Redo are plain items, not predefined ones: those are unsupported on Linux.
        // src/js/menu.js runs document.execCommand for these ids.
        &[
            &item("undo", "Undo", Some("CmdOrCtrl+Z"))?,
            &item("redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some(&l("cut", "Cut")))?,
            &PredefinedMenuItem::copy(app, Some(&l("copy", "Copy")))?,
            &PredefinedMenuItem::paste(app, Some(&l("paste", "Paste")))?,
            &PredefinedMenuItem::select_all(app, Some(&l("select_all", "Select All")))?,
        ],
    )?;

    let view = Submenu::with_items(
        app,
        l("view", "View"),
        true,
        &[
            &item(
                "toggle_focus",
                "Toggle Focus Mode",
                Some("CmdOrCtrl+Shift+F"),
            )?,
            &item("toggle_panels", "Toggle Side Panels", None)?,
        ],
    )?;

    let help = Submenu::with_items(
        app,
        l("help", "Help"),
        true,
        &[
            &item("check_updates", "Check for Updates…", None)?,
            &item("about", "About NovelCraft", None)?,
        ],
    )?;

    Menu::with_items(app, &[&file, &edit, &view, &help])
}

/// Rebuild the native menu in the interface language (see `build_menu` for the keys). Called by
/// the frontend at startup and whenever the user switches the language.
#[tauri::command]
fn set_menu_labels(app: tauri::AppHandle, labels: HashMap<String, String>) -> Result<(), String> {
    let menu = build_menu(&app, &labels).map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}

/* ---------------- updates ---------------- */

/// The update the last `check_update` found, kept here for `install_update`: the frontend only
/// says "install it", it never hands the backend a download URL of its own.
#[derive(Default)]
struct PendingUpdate(Mutex<Option<tauri_plugin_updater::Update>>);

#[derive(serde::Serialize)]
struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
}

/// Ask the release endpoint (tauri.conf.json → plugins.updater) whether a newer version exists.
/// `None` means up to date; being offline or a release without an update manifest is an error.
#[tauri::command]
async fn check_update(
    app: tauri::AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<Option<UpdateInfo>, String> {
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        current: u.current_version.clone(),
        notes: u.body.clone(),
    });
    *pending.0.lock().unwrap() = update;
    Ok(info)
}

/// Download the update the last check found, verify its signature against the public key in
/// tauri.conf.json, install it and restart. The frontend saves the open novel first.
#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let update = pending
        .0
        .lock()
        .unwrap()
        .take()
        .ok_or("no update to install")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}

// The renderer can only consume a request. No IPC call or event payload can
// choose a path to grant. Store the latest request even before JS is listening.
#[derive(Default)]
struct RequestedBook(Mutex<Option<PathBuf>>);

fn novel_file(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("novel"))
        && path.is_file()
}

fn launch_path(args: impl IntoIterator<Item = std::ffi::OsString>, cwd: &Path) -> Option<PathBuf> {
    let mut args = args.into_iter().skip(1);
    let path = PathBuf::from(args.next()?);
    if args.next().is_some() || path.as_os_str().to_string_lossy().starts_with('-') {
        return None;
    }
    let path = cwd.join(path);
    (path.is_absolute() && novel_file(&path)).then_some(path)
}

fn request_book(app: &tauri::AppHandle, path: PathBuf) {
    if !novel_file(&path) {
        return;
    }
    let pending = app.state::<RequestedBook>();
    *pending.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(path);
    let _ = app.emit("book-requested", ());
}

#[tauri::command]
fn take_requested_book(
    pending: State<'_, RequestedBook>,
    granted: State<'_, GrantedPaths>,
) -> Option<PathBuf> {
    let path = pending.0.lock().unwrap_or_else(|e| e.into_inner()).take()?;
    // Check the resolved target too. A link named book.novel cannot
    // authorize some other kind of file.
    let target = dunce::canonicalize(path).ok()?;
    if !novel_file(&target) || target.to_str().is_none() {
        return None;
    }
    granted.grant(&target);
    Some(target)
}

/* ---------------- run ---------------- */

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let book = launch_path(
        std::env::args_os(),
        &std::env::current_dir().unwrap_or_default(),
    );
    tauri::Builder::default()
        .manage(RequestedBook(Mutex::new(book)))
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            if let Some(path) = launch_path(args.into_iter().map(Into::into), Path::new(&cwd)) {
                request_book(app, path);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Restores size, position and maximized state between launches; the 1400x900 in
        // tauri.conf.json only applies to the very first one.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(GrantedPaths::default())
        .manage(PendingUpdate::default())
        .setup(|app| {
            let handle = app.handle();
            app.manage(claim_recovery(&config_dir(handle)).map_err(|e| e.to_string()));
            // The native "Open Recent" submenu is built once, from the recent list as it is
            // now; its entries must stay openable even after newer files push them out of
            // recent.json. (Menu event payloads themselves are never trusted for this.)
            let granted = app.state::<GrantedPaths>();
            for p in read_recent(handle).into_iter().chain(last_file(handle)) {
                granted.grant(Path::new(&p));
            }
            let menu = build_menu(handle, &HashMap::new())?;
            app.set_menu(menu)?;
            Ok(())
        })
        // Grant only a path delivered by the OS, never one supplied in a renderer event.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if let [path] = paths.as_slice() {
                    request_book(window.app_handle(), path.clone());
                }
            }
        })
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().0.as_str());
        })
        .invoke_handler(tauri::generate_handler![
            take_requested_book,
            pick_open,
            read_manuscript,
            read_theme,
            pick_save,
            read_text,
            read_novel,
            file_revision,
            backup_snapshot,
            write_text,
            write_binary,
            save_novel,
            backup_now,
            list_backups,
            read_backup,
            get_last_file,
            set_last_file,
            autosave,
            read_autosave,
            clear_autosave,
            minimize_window,
            maximize_window,
            unmaximize_window,
            close_window,
            is_maximized,
            set_decorations,
            set_window_title,
            get_recent_files,
            add_recent_file,
            set_menu_labels,
            check_update,
            install_update
        ])
        .build(tauri::generate_context!())
        .expect("error while building NovelCraft")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                if let Some(path) = urls
                    .iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .find(|p| novel_file(p))
                {
                    request_book(_app, path);
                }
            }
        });
}

#[cfg(test)]
mod tests;

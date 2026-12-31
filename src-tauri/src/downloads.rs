use super::*;
use sha2::{Digest, Sha256};
use std::{io, path::Path, time::Instant};
use tauri::ipc::Channel;
use tokio::{
    fs,
    io::AsyncWriteExt,
    sync::{Mutex, oneshot},
};
use tower_http::services::ServeFile;

pub(super) type Job = Mutex<Option<(String, Option<oneshot::Sender<()>>)>>;
fn digest(v: &str) -> String {
    Sha256::digest(v.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn catalog(b: &Backend, l: &Login) -> PathBuf {
    b.file
        .with_file_name("offline")
        .join(digest(&format!("{}\n{}", l.server, l.user)))
}
fn disk(e: io::Error) -> String {
    format!("Download storage: {e}")
}
async fn account(b: &Backend, device: &str) -> Result<Login> {
    b.login
        .read()
        .await
        .clone()
        .filter(|l| l.device == device)
        .ok_or("Sign in again.".into())
}
async fn folder(dir: &Path) -> Result<PathBuf> {
    match fs::read(dir.join("location")).await {
        Ok(bytes) => {
            serde_json::from_slice(&bytes).map_err(|_| "Invalid download location.".into())
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(dir.join("media")),
        Err(e) => Err(disk(e)),
    }
}
#[derive(Serialize, Deserialize)]
struct Record {
    item: Value,
    root: PathBuf,
    size: u64,
    mime: String,
    cover: bool,
    subtitles: Vec<u32>,
}
impl Record {
    fn path(&self, id: &str) -> PathBuf {
        self.root.join(digest(id))
    }
}
fn index(dir: &Path, id: &str) -> PathBuf {
    dir.join(digest(id)).with_extension("json")
}
async fn record(dir: &Path, id: &str) -> Result<Record> {
    serde_json::from_slice(&fs::read(index(dir, id)).await.map_err(disk)?)
        .map_err(|_| "Invalid download record".into())
}
#[tauri::command]
pub(super) async fn downloads(
    state: tauri::State<'_, Shared>,
    device: String,
    location: Option<String>,
) -> Result<Value> {
    let l = account(&state, &device).await?;
    let dir = catalog(&state, &l);
    fs::create_dir_all(&dir).await.map_err(disk)?;
    let default = dir.join("media");
    if let Some(action) = location {
        let selected = match action.as_str() {
            "reset" => Some(default.clone()),
            "choose" if state.fixture => Some(
                dir.join("fixture-drive")
                    .join("Lumora")
                    .join(dir.file_name().unwrap()),
            ),
            #[cfg(target_os = "android")]
            "choose" => phone::call("storageVolume", json!({}))?["path"]
                .as_str()
                .map(|p| Path::new(p).join("Lumora").join(dir.file_name().unwrap())),
            #[cfg(windows)]
            "choose" => rfd::AsyncFileDialog::new()
                .set_title("Choose a folder for Lumora downloads")
                .pick_folder()
                .await
                .map(|p| p.path().join("Lumora").join(dir.file_name().unwrap())),
            _ => return Err("Unknown location".into()),
        };
        if let Some(target) = selected {
            fs::create_dir_all(&target).await.map_err(disk)?;
            fs::write(
                dir.join("location"),
                serde_json::to_vec(&target).map_err(|e| e.to_string())?,
            )
            .await
            .map_err(disk)?;
        }
    }
    let root = folder(&dir).await?;
    let mut list = vec![];
    let mut files = fs::read_dir(&dir).await.map_err(disk)?;
    while let Some(file) = files.next_entry().await.map_err(disk)? {
        if file.path().extension().is_none_or(|x| x != "json") {
            continue;
        }
        let Ok(bytes) = fs::read(file.path()).await else {
            continue;
        };
        let Ok(r) = serde_json::from_slice::<Record>(&bytes) else {
            continue;
        };
        let Some(id) = r.item["Id"].as_str() else {
            continue;
        };
        let available = fs::metadata(r.path(id).join("video"))
            .await
            .is_ok_and(|f| f.len() == r.size);
        list.push(json!({"item":r.item,"size":r.size,"cover":r.cover,"subtitles":r.subtitles,"available":available}));
    }
    Ok(json!({"folder":root,"custom":root!=default,"list":list}))
}
#[tauri::command]
pub(super) async fn remove_download(
    state: tauri::State<'_, Shared>,
    device: String,
    id: String,
) -> Result<()> {
    let dir = catalog(&state, &account(&state, &device).await?);
    let r = record(&dir, &id).await?;
    let path = r.path(&id);
    if !r.root.is_dir() {
        return Err("Reconnect the download drive before removing this title.".into());
    }
    for name in ["video".into(), "cover".into()]
        .into_iter()
        .chain(r.subtitles.iter().map(|n| format!("{n}.vtt")))
    {
        if let Err(e) = fs::remove_file(path.join(name)).await
            && e.kind() != io::ErrorKind::NotFound
        {
            return Err(disk(e));
        }
    }
    let _ = fs::remove_dir(path).await;
    fs::remove_file(index(&dir, &id)).await.map_err(disk)
}
#[tauri::command]
pub(super) async fn cancel_download(state: tauri::State<'_, Shared>, id: String) -> Result<()> {
    cancel(&state, Some(id)).await;
    Ok(())
}
pub(super) async fn cancel(state: &Backend, id: Option<String>) {
    let mut lock = state.job.lock().await;
    if let Some((key, sender)) = lock.as_mut()
        && id.is_none_or(|v| v == *key)
        && let Some(tx) = sender.take()
    {
        let _ = tx.send(());
    }
}

async fn sidecar(b: &Backend, l: &Login, url: String, path: PathBuf) -> bool {
    let Ok(mut r) = b
        .http
        .get(url)
        .header("Authorization", l.auth())
        .timeout(Duration::from_secs(12))
        .send()
        .await
    else {
        return false;
    };
    if r.status() != 200 {
        return false;
    }
    let mut bytes = Vec::new();
    loop {
        match r.chunk().await {
            Ok(Some(chunk)) if bytes.len() + chunk.len() <= 8 * 1024 * 1024 => {
                bytes.extend_from_slice(&chunk)
            }
            Ok(None) => break,
            _ => return false,
        }
    }
    !bytes.is_empty() && fs::write(path, bytes).await.is_ok()
}

#[tauri::command]
pub(super) async fn download(
    state: tauri::State<'_, Shared>,
    device: String,
    item: Value,
    progress: Channel<Value>,
) -> Result<()> {
    let l = account(&state, &device).await?;
    let id = item["Id"]
        .as_str()
        .filter(|id| valid(id))
        .ok_or("Invalid media ID")?
        .to_owned();
    if !matches!(item["Type"].as_str(), Some("Movie" | "Episode" | "Audio")) {
        return Err("Select a movie, episode or song.".into());
    }
    let dir = catalog(&state, &l);
    let root = folder(&dir).await?;
    let dest = root.join(digest(&id));
    let manifest = index(&dir, &id);
    if manifest.exists() {
        return Err("Already downloaded.".into());
    }
    fs::create_dir_all(&dest).await.map_err(disk)?;
    let (tx, rx) = oneshot::channel();
    let mut lock = state.job.lock().await;
    if lock.is_some() {
        return Err("Another download is running.".into());
    }
    *lock = Some((id.clone(), Some(tx)));
    drop(lock);
    let part = dest.join("video.part");
    let transfer = async {
        let mut r = state
            .http
            .get(format!("{}/Items/{id}/Download", l.server))
            .header("Authorization", l.auth())
            .send()
            .await
            .map_err(error)?;
        match r.status().as_u16() {
            200 => (),
            401 | 403 => {
                return Err(
                    "Jellyfin denied this download. Check your account permissions.".to_string(),
                );
            }
            n => return Err(format!("Jellyfin could not download this file ({n}).")),
        }
        let mime = r
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .split(';')
            .next()
            .unwrap()
            .to_owned();
        let audio = item["Type"] == "Audio";
        if !(if audio {
            mime.starts_with("audio/") || mime == "application/ogg"
        } else {
            mime.starts_with("video/")
        }) && !matches!(
            mime.as_str(),
            "application/octet-stream" | "application/x-matroska"
        ) {
            return Err("Jellyfin did not return a media file.".into());
        }
        let total = r.content_length();
        let mut file = fs::File::create(&part).await.map_err(disk)?;
        #[cfg(target_os = "android")]
        if let Some(length) = total {
            use std::os::unix::ffi::OsStrExt;
            let path =
                std::ffi::CString::new(dest.as_os_str().as_bytes()).map_err(|_| "Invalid path")?;
            let mut stats = std::mem::MaybeUninit::uninit();
            // The path is null terminated and statvfs initializes stats on success.
            if unsafe { libc::statvfs(path.as_ptr(), stats.as_mut_ptr()) } == 0 {
                let stats = unsafe { stats.assume_init() };
                if length > (stats.f_bavail as u64).saturating_mul(stats.f_frsize as u64) {
                    return Err("Not enough storage space.".into());
                }
            }
        }
        #[cfg(windows)]
        if let Some(length) = total {
            let path: Vec<u16> = std::os::windows::ffi::OsStrExt::encode_wide(dest.as_os_str())
                .chain([0])
                .collect();
            let mut free = 0;
            // Windows writes the available byte count into free during this call.
            let ok = unsafe {
                windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
                    path.as_ptr(),
                    &mut free,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            };
            if ok != 0 && length > free {
                return Err("Not enough disk space. Choose another folder in Settings.".into());
            }
        }
        let mut size = 0u64;
        let mut last = Instant::now();
        while let Some(chunk) = r.chunk().await.map_err(error)? {
            file.write_all(&chunk).await.map_err(disk)?;
            size += chunk.len() as u64;
            if last.elapsed().as_millis() >= 250 {
                let _ = progress.send(json!({"size":size,"total":total}));
                last = Instant::now();
            }
        }
        if size == 0 || total.is_some_and(|n| n != size) {
            return Err("Incomplete media download.".into());
        }
        file.sync_all().await.map_err(disk)?;
        drop(file);
        let _ = progress.send(json!({"size":size,"total":size}));
        let cover = sidecar(
            &state,
            &l,
            format!(
                "{}/Items/{}/Images/Primary?maxWidth=560&format=jpg",
                l.server,
                if audio && item["ImageTags"]["Primary"].is_null() {
                    item["AlbumId"].as_str().filter(|v| valid(v)).unwrap_or(&id)
                } else {
                    &id
                }
            ),
            dest.join("cover"),
        )
        .await;
        let mut subtitles = vec![];
        if let Some(tracks) = item["MediaStreams"].as_array() {
            for track in tracks
                .iter()
                .filter(|t| t["Type"] == "Subtitle" && t["IsTextSubtitleStream"] == true)
            {
                if let Some(n) = track["Index"].as_u64().and_then(|n| u32::try_from(n).ok())
                    && sidecar(
                        &state,
                        &l,
                        format!("{}/Videos/{id}/{id}/Subtitles/{n}/Stream.vtt", l.server),
                        dest.join(format!("{n}.vtt")),
                    )
                    .await
                {
                    subtitles.push(n)
                }
            }
        }
        Ok(Record {
            item,
            root,
            size,
            mime,
            cover,
            subtitles,
        })
    };
    let result = tokio::select! { _=rx=>Err("Cancelled".into()), r=transfer=>r };
    let result = async {
        let record = result?;
        if state
            .login
            .read()
            .await
            .as_ref()
            .is_none_or(|current| current.secret != l.secret)
        {
            return Err("Account changed".into());
        }
        fs::rename(&part, dest.join("video")).await.map_err(disk)?;
        let temp = manifest.with_extension("tmp");
        fs::write(&temp, serde_json::to_vec(&record).unwrap())
            .await
            .map_err(disk)?;
        fs::rename(temp, manifest).await.map_err(disk)
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(&part).await;
        let _ = fs::remove_file(dest.join("video")).await;
    }
    *state.job.lock().await = None;
    result
}

pub(super) async fn local(
    b: &Backend,
    l: &Login,
    path: &str,
    headers: HeaderMap,
) -> Option<Response> {
    let (id, file) = path.split_once('/')?;
    if !valid(id) {
        return None;
    }
    let r = record(&catalog(b, l), id).await.ok()?;
    let mime = match file {
        "video" => r.mime.as_str(),
        "cover" if r.cover => "image/jpeg",
        _ if r.subtitles.iter().any(|n| file == format!("{n}.vtt")) => "text/vtt",
        _ => return None,
    };
    let mut req = axum::http::Request::new(());
    *req.headers_mut() = headers;
    let mut response = ServeFile::new(r.path(id).join(file))
        .try_call(req)
        .await
        .ok()?
        .into_response();
    for (k, v) in [
        ("access-control-allow-origin", "*"),
        ("content-type", mime),
        ("cache-control", "private, no-store"),
        ("content-security-policy", "default-src 'none'"),
        ("x-content-type-options", "nosniff"),
    ] {
        response.headers_mut().insert(k, v.parse().ok()?);
    }
    Some(response)
}

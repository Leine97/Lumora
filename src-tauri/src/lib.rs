mod artwork;
mod casting;
mod downloads;
#[cfg(target_os = "android")]
mod phone;
mod syncplay;
mod updates;
#[cfg(windows)]
mod vault;
use axum::{
    Router,
    body::Body,
    extract::State,
    http::{HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::get,
};
#[cfg(target_os = "android")]
use phone as vault;
use reqwest::{Client, Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::Arc, time::Duration};
use tauri::Manager;
use tokio::sync::RwLock;
use uuid::Uuid;
type Result<T> = std::result::Result<T, String>;
#[derive(Clone, Serialize, Deserialize)]
struct Login {
    server: String,
    user: String,
    name: String,
    token: String,
    device: String,
    #[serde(skip)]
    secret: String,
}
struct Backend {
    casting: casting::Casting,
    receiver: syncplay::Connection,
    sync: syncplay::Connection,
    fixture: bool,
    job: downloads::Job,
    http: Client,
    subtitle_search: Client,
    login: RwLock<Option<Login>>,
    file: PathBuf,
    port: u16,
}
type Shared = Arc<Backend>;
fn base(value: &str) -> Result<String> {
    let mut url = Url::parse(value.trim())
        .map_err(|_| "Enter the full Jellyfin URL, including http:// or https://.")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Use a server address without credentials or query parameters.".into());
    }
    let path = url
        .path()
        .trim_end_matches('/')
        .trim_end_matches("/web")
        .trim_end_matches('/')
        .to_owned();
    url.set_path(&path);
    Ok(url.as_str().trim_end_matches('/').into())
}
impl Login {
    fn auth(&self) -> String {
        let mut s = format!(
            "MediaBrowser Client=\"Lumora\", Device=\"{}\", DeviceId=\"{}\", Version=\"{}\"",
            if cfg!(target_os = "android") {
                "Android"
            } else {
                "Windows"
            },
            self.device,
            env!("CARGO_PKG_VERSION")
        );
        if !self.token.is_empty() {
            s.push_str(&format!(", Token=\"{}\"", self.token))
        }
        s
    }
    fn info(&self, port: u16, fixture: bool) -> Value {
        let native = !(fixture && std::env::var_os("LUMORA_TEST_WEB_VIDEO").is_some());
        json!({"vlc":native,"server":self.server,"user":self.user,"name":self.name,"device":self.device,"media":format!("http://127.0.0.1:{port}/{}",self.secret)})
    }
}
fn error(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "Jellyfin took too long to respond."
    } else {
        "Could not connect to Jellyfin. Check your address and connection."
    }
    .into()
}
fn valid(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
fn deletable(item: &Value, id: &str, expected: &Value) -> bool {
    item["Id"] == id
        && item["Name"].is_string()
        && item["Name"] == expected["Name"]
        && item["Type"] == expected["Type"]
        && item["CanDelete"] != false
        && match item["Type"].as_str() {
            Some("Series") => expected["EntireSeries"] == true,
            Some("Audio" | "Movie" | "Video" | "MusicVideo" | "Episode") => {
                item["IsFolder"] != true
            }
            _ => false,
        }
}
fn admin_route(path: &str, method: &Method) -> bool {
    let v = path.trim_start_matches('/').split('/').collect::<Vec<_>>();
    match v.as_slice() {
        ["AdminMedia", id] => method == Method::DELETE && Uuid::parse_str(id).is_ok() && valid(id),
        ["Library", "VirtualFolders"] => method == Method::GET || method == Method::POST,
        ["Library", "Refresh"] | ["Library", "VirtualFolders", "Name" | "Paths"] => {
            method == Method::POST
        }
        ["Items", id, "Refresh"] => valid(id) && method == Method::POST,
        ["Sessions", id, "Playing", "Pause" | "Unpause"] => valid(id) && method == Method::POST,
        ["Sessions"] | ["Users"] | ["ScheduledTasks"] => method == Method::GET,
        ["Users", "New"] => method == Method::POST,
        ["Users", id] if *id != "Me" => uuid::Uuid::parse_str(id).is_ok() && method == Method::GET,
        ["Users", id, "Policy"] => uuid::Uuid::parse_str(id).is_ok() && method == Method::POST,
        ["ScheduledTasks", "Running", id] => {
            valid(id) && (method == Method::POST || method == Method::DELETE)
        }
        _ => false,
    }
}
fn allowed(path: &str, method: &Method) -> bool {
    let v = path.trim_start_matches('/').split('/').collect::<Vec<_>>();
    match v.as_slice() {
        [
            "JellyfinEnhanced",
            "continue-watching" | "next-up",
            "hide",
            id,
        ] => valid(id) && method == Method::POST,
        ["JellyfinEnhanced", "jellyseerr", "user-status" | "search"]
        | ["JellyfinEnhanced", "jellyseerr", "discover", "trending"] => method == Method::GET,
        ["JellyfinEnhanced", "jellyseerr", "tv" | "movie", id] => {
            method == Method::GET && id.parse::<u32>().is_ok()
        }
        ["JellyfinEnhanced", "jellyseerr", "request"] => {
            method == Method::POST || method == Method::GET
        }
        ["Items", id, "RemoteSearch", "Subtitles", key] => {
            valid(id)
                && ((method == Method::GET
                    && key.len() == 3
                    && key.bytes().all(|b| b.is_ascii_lowercase()))
                    || (method == Method::POST
                        && !matches!(*key, "" | "." | "..")
                        && key.len() <= 4096
                        && key.bytes().all(|b| {
                            b.is_ascii_alphanumeric()
                                || b"-_.~:".contains(&b)
                                || b == b'='
                                || b == b'+'
                        })))
        }
        ["SyncPlay", "List"] | ["GetUtcTime"] | ["Shows", "Upcoming"] => method == Method::GET,
        [
            "SyncPlay",
            "New" | "Join" | "Leave" | "SetNewQueue" | "Pause" | "Unpause" | "Seek" | "Ping"
            | "Buffering" | "Ready" | "NextItem" | "Stop" | "SetIgnoreWait",
        ] => method == Method::POST,
        ["Items", id, "InstantMix"] | ["Audio", id, "Lyrics"] => valid(id) && method == Method::GET,
        ["Playlists", id] => valid(id) && matches!(*method, Method::GET | Method::POST),
        ["Playlists", id, "Items", entry, "Move", position] => {
            valid(id) && valid(entry) && position.parse::<u32>().is_ok() && method == Method::POST
        }
        ["Playlists"] => method == Method::POST,
        ["Playlists", id, "Items"] => {
            valid(id)
                && (method == Method::GET || method == Method::POST || method == Method::DELETE)
        }
        ["Artists"]
        | ["UserViews"]
        | ["MediaBarEnhanced", "Config"]
        | ["Items"]
        | ["Users", "Me"]
        | ["UserItems", "Resume"]
        | ["Items", "Latest"]
        | ["Shows", "NextUp"]
        | ["Genres"] => method == Method::GET,
        ["MediaSegments", id]
        | ["Items", id]
        | ["Items", id, "Similar" | "Ancestors"]
        | ["Shows", id, "Seasons" | "Episodes"] => valid(id) && method == Method::GET,
        ["Items", id, "PlaybackInfo"] => valid(id) && method == Method::POST,
        ["UserFavoriteItems" | "UserPlayedItems", id] => {
            valid(id) && (method == Method::POST || method == Method::DELETE)
        }
        ["Sessions", "Playing"] | ["Sessions", "Playing", "Progress" | "Stopped"] => {
            method == Method::POST
        }
        ["Videos", "ActiveEncodings"] => method == Method::DELETE,
        _ => false,
    }
}
#[tauri::command]
async fn connect(
    state: tauri::State<'_, Shared>,
    server: String,
    name: String,
    password: String,
    remember: bool,
) -> Result<Value> {
    let mut l = Login {
        server: base(&server)?,
        name: name.trim().to_owned(),
        secret: Uuid::new_v4().simple().to_string(),
        device: Uuid::new_v4().simple().to_string(),
        user: String::new(),
        token: String::new(),
    };
    let r = state
        .http
        .post(format!("{}/Users/AuthenticateByName", l.server))
        .header("Authorization", l.auth())
        .json(&json!({"Username":l.name,"Pw":password}))
        .timeout(Duration::from_secs(18))
        .send()
        .await
        .map_err(error)?;
    if !r.status().is_success() {
        return Err(match r.status().as_u16() {
            401 | 403 => "Jellyfin rejected your sign-in. Check your username and password.",
            301..=399 => "Use the final server address after redirects.",
            _ => "This address did not accept a Jellyfin sign-in.",
        }
        .into());
    }
    let data: Value = r.json().await.map_err(|_| "Invalid sign-in response.")?;
    l.user = data["User"]["Id"]
        .as_str()
        .filter(|v| valid(v))
        .ok_or("Missing user ID")?
        .to_owned();
    l.token = data["AccessToken"]
        .as_str()
        .filter(|v| valid(v))
        .ok_or("Missing session token")?
        .to_owned();
    if remember {
        vault::save(&state.file, &l)?
    } else if state.file.exists() {
        std::fs::remove_file(&state.file).map_err(|_| "Could not clear previous sign-in")?
    }
    let info = l.info(state.port, state.fixture);
    *state.login.write().await = Some(l);
    Ok(info)
}
#[tauri::command]
async fn restore(state: tauri::State<'_, Shared>) -> Result<Value> {
    if !state.file.exists() {
        return Ok(Value::Null);
    }
    let mut l = vault::load(&state.file).map_err(|_| "Please sign in again.")?;
    l.secret = Uuid::new_v4().simple().to_string();
    let info = l.info(state.port, state.fixture);
    *state.login.write().await = Some(l);
    Ok(info)
}
#[tauri::command]
async fn logout(state: tauri::State<'_, Shared>) -> Result<()> {
    if state.file.exists() {
        std::fs::remove_file(&state.file).map_err(|_| "Could not clear saved sign-in")?
    }
    downloads::cancel(&state, None).await;
    state.receiver.close().await;
    state.sync.close().await;
    state.casting.close().await;
    let previous = state.login.write().await.take();
    if let Some(l) = previous {
        let _ = state
            .http
            .post(format!("{}/Sessions/Logout", l.server))
            .header("Authorization", l.auth())
            .timeout(Duration::from_secs(3))
            .send()
            .await;
    }
    Ok(())
}
fn strip_token(s: &str, token: &str) -> String {
    s.replace(token, "")
}
#[tauri::command]
async fn api(
    state: tauri::State<'_, Shared>,
    device: String,
    path: String,
    method: String,
    body: Value,
) -> Result<Value> {
    let l = state
        .login
        .read()
        .await
        .clone()
        .filter(|l| l.device == device)
        .ok_or("Signed out")?;
    let m = Method::from_bytes(method.as_bytes()).map_err(|_| "Invalid request")?;
    let endpoint = path.split('?').next().unwrap_or("");
    // Keep media deletion outside the webview's API surface.
    if m == Method::DELETE {
        if let Some(id) = endpoint
            .strip_prefix("/MusicPlaylists/")
            .filter(|id| valid(id))
        {
            let url = format!("{}/Items/{id}", l.server);
            let item = state
                .http
                .get(&url)
                .query(&[("userId", &l.user)])
                .header("Authorization", l.auth())
                .send()
                .await
                .map_err(error)?
                .error_for_status()
                .map_err(error)?
                .json::<Value>()
                .await
                .map_err(error)?;
            if item["Type"] != "Playlist" || item["MediaType"] == "Video" || item["Id"] != id {
                return Err("Only music playlists can be deleted here.".into());
            }
            state
                .http
                .delete(url)
                .header("Authorization", l.auth())
                .send()
                .await
                .map_err(error)?
                .error_for_status()
                .map_err(error)?;
            return Ok(Value::Null);
        }
    }
    let admin = admin_route(endpoint, &m);
    if !path.starts_with('/') || (!allowed(endpoint, &m) && !admin) {
        return Err("Unsupported request".into());
    }
    if admin {
        let me = state
            .http
            .get(format!("{}/Users/Me", l.server))
            .header("Authorization", l.auth())
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(error)?
            .error_for_status()
            .map_err(|_| "Administrator access required.")?
            .json::<Value>()
            .await
            .map_err(|_| "Could not verify administrator access.")?;
        if me["Policy"]["IsAdministrator"] != true {
            return Err("Administrator access required.".into());
        }
    }
    if admin
        && m == Method::DELETE
        && let Some(id) = endpoint.strip_prefix("/AdminMedia/")
    {
        // Recheck the confirmed item before deleting it. Never forward a query or body.
        let url = format!("{}/Items/{id}", l.server);
        let item = state
            .http
            .get(&url)
            .query(&[("userId", &l.user)])
            .header("Authorization", l.auth())
            .send()
            .await
            .map_err(error)?
            .error_for_status()
            .map_err(error)?
            .json::<Value>()
            .await
            .map_err(error)?;
        if !deletable(&item, id, &body) {
            return Err("Deletion blocked. Refresh the item and check your permissions.".into());
        }
        let response = state
            .http
            .delete(url)
            .header("Authorization", l.auth())
            .send()
            .await
            .map_err(error)?;
        if !response.status().is_success() {
            return Err(format!(
                "Jellyfin could not delete this item ({}).",
                response.status()
            ));
        }
        return Ok(Value::Null);
    }
    // Jellyfin waits for remote subtitle providers before returning any
    // results. The normal client's 45s read limit would cut that short.
    let search_requests = m == Method::GET && endpoint == "/JellyfinEnhanced/jellyseerr/request";
    let search = m == Method::GET && endpoint.contains("/RemoteSearch/Subtitles/");
    let client = if search {
        &state.subtitle_search
    } else {
        &state.http
    };
    let mut req = client
        .request(m, format!("{}{path}", l.server))
        .header("Authorization", l.auth())
        .timeout(Duration::from_secs(if search { 90 } else { 25 }));
    if !body.is_null() {
        req = req.json(&body)
    }
    let request_error = |e: reqwest::Error| {
        if search && e.is_timeout() {
            "Subtitle search timed out. Try again later.".to_string()
        } else {
            error(e)
        }
    };
    let r = req.send().await.map_err(request_error)?;
    if !r.status().is_success() {
        return Err(match r.status().as_u16() {
            504 if search => "Subtitle search timed out. Try again later.".into(),
            404|405 if endpoint.starts_with("/JellyfinEnhanced/jellyseerr/")=>"Seerr is unavailable.".into(),
            404|405 if endpoint.starts_with("/JellyfinEnhanced/")=>"Row removal requires Jellyfin Enhanced with Continue Watching / Next Up removal enabled.".into(),
            401 => "Session expired. Sign out and sign in again.".into(),
            403 => "Your account does not have permission for this action.".into(),
            n => format!("Jellyfin returned {n} for {endpoint}."),
        });
    }
    let text = r.text().await.map_err(request_error)?;
    if text.is_empty() {
        return Ok(Value::Null);
    }
    let mut value: Value = serde_json::from_str(&strip_token(&text, &l.token))
        .map_err(|_| "Unexpected response from Jellyfin.")?;
    if search_requests {
        // Keep requester profiles, service credentials and server paths out of the webview.
        let requests = value["results"]
            .as_array()
            .ok_or("Missing Seerr requests")?;
        let results: Vec<_> = requests.iter().map(|r| {
            let seasons: Vec<_> = r["seasons"].as_array().into_iter().flatten()
                .map(|season| json!({"seasonNumber": season["seasonNumber"], "status": season["status"]}))
                .collect();
            let media = &r["media"];
            json!({
                "type": r["type"], "status": r["status"], "seasons": seasons,
                "media": {"tmdbId": media["tmdbId"], "status": media[if r["is4k"] == true { "status4k" } else { "status" }]}
            })
        }).collect();
        return Ok(
            json!({"results": results, "pageInfo": {"results": value["pageInfo"]["results"]}}),
        );
    }
    if endpoint == "/MediaBarEnhanced/Config" {
        // Only expose data needed for Spotlight. Never load the plugin's scripts or trailer links.
        value
            .as_object_mut()
            .ok_or("Missing plugin configuration")?
            .retain(|key, _| {
                matches!(
                    key.to_ascii_lowercase().as_str(),
                    "isenabled"
                        | "enablecustommediaids"
                        | "custommediaids"
                        | "shuffleinterval"
                        | "customplaylists"
                        | "enableseasonalcontent"
                        | "seasonalsections"
                )
            });
    }
    Ok(value)
}
fn media_path(path: &str) -> bool {
    let p = path.trim_start_matches('/').to_ascii_lowercase();
    let bits = p.split('/').collect::<Vec<_>>();
    if !bits.iter().all(|b| {
        !b.is_empty()
            && *b != ".."
            && *b != "."
            && b.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    }) {
        return false;
    }
    matches!(
        bits.as_slice(),
        ["userimage"]
            | ["audio", _, "stream" | "stream.mp3"]
            | ["items", _, "images", _]
            | ["items", _, "images", _, _]
            | ["videos", _, _, ..]
    )
}
fn local_url(l: &Login, source: &Url, part: &str) -> Option<String> {
    let next = source.join(part).ok()?;
    let root = Url::parse(&l.server).ok()?;
    if next.origin() != root.origin() {
        return None;
    }
    let path = next
        .path()
        .strip_prefix(root.path().trim_end_matches('/'))
        .unwrap_or(next.path());
    if !media_path(path) {
        return None;
    }
    let q = next
        .query_pairs()
        .filter(|(k, _)| {
            !k.eq_ignore_ascii_case("api_key") && !k.eq_ignore_ascii_case("access_token")
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect::<Vec<_>>();
    let mut clean = next.clone();
    clean.set_query(None);
    clean.query_pairs_mut().extend_pairs(q);
    let q = clean.query().unwrap_or("");
    Some(format!(
        "/{}{}{}",
        l.secret,
        path,
        if q.is_empty() {
            String::new()
        } else {
            format!("?{q}")
        }
    ))
}
fn playlist(l: &Login, source: &Url, text: &str) -> String {
    text.lines()
        .map(|line| {
            if line.starts_with('#') {
                if let Some((a, b)) = line.split_once("URI=\"") {
                    if let Some((url, c)) = b.split_once('"') {
                        return format!(
                            "{a}URI=\"{}\"{c}",
                            local_url(l, source, url).unwrap_or_default()
                        );
                    }
                }
                return line.to_owned();
            }
            if line.trim().is_empty() {
                return String::new();
            }
            local_url(l, source, line).unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join("\n")
        + "\n"
}
async fn stream(State(state): State<Shared>, uri: Uri, headers: HeaderMap) -> Response {
    let Some(l) = state.login.read().await.clone() else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let Some(path) = uri.path().strip_prefix(&format!("/{}/", l.secret)) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if let Some(local) = path.strip_prefix("offline/") {
        return downloads::local(&state, &l, local, headers)
            .await
            .unwrap_or_else(|| StatusCode::NOT_FOUND.into_response());
    }
    if !media_path(path) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Ok(mut url) = Url::parse(&format!("{}/{path}", l.server)) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    url.set_query(uri.query());
    let image = if headers.contains_key("range") {
        None
    } else {
        artwork::Artwork::new(&state.file.with_file_name("artwork"), &l, path, &url)
    };
    if let Some(ref entry) = image {
        if let Some(response) = entry.hit().await {
            return response;
        }
    }
    let mut req = state
        .http
        .get(url.clone())
        .header("Authorization", l.auth());
    if let Some(range) = headers.get("range") {
        req = req.header("range", range)
    }
    let Ok(r) = req.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    if let Some(entry) = image {
        return entry.response(r).await;
    }
    let mut out = Response::builder()
        .status(r.status())
        .header("access-control-allow-origin", "*")
        .header("cache-control", "private, no-store")
        .header("content-security-policy", "default-src 'none'")
        .header("x-content-type-options", "nosniff");
    if path.to_lowercase().ends_with(".m3u8") && r.status().is_success() {
        let Ok(data) = r.text().await else {
            return StatusCode::BAD_GATEWAY.into_response();
        };
        return out
            .header("content-type", "application/vnd.apple.mpegurl")
            .body(Body::from(playlist(
                &l,
                &url,
                &strip_token(&data, &l.token),
            )))
            .unwrap();
    }
    for k in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
    ] {
        if let Some(v) = r.headers().get(k) {
            out = out.header(k, v)
        }
    }
    out.body(Body::from_stream(r.bytes_stream())).unwrap()
}
#[tauri::command]
async fn open_project(source: bool) -> Result<()> {
    let url = if source {
        "https://github.com/Leine97/Lumora/tree/main"
    } else {
        "https://github.com/Leine97/Lumora"
    };
    #[cfg(target_os = "android")]
    phone::call("browse", json!({"url":url}))?;
    #[cfg(windows)]
    std::process::Command::new("explorer.exe")
        .arg(url)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
async fn tv_keyboard(payload: Value) -> Result<Value> {
    #[cfg(target_os = "android")]
    return phone::call("showKeyboard", payload);
    #[cfg(windows)]
    {
        let _ = payload;
        Err("Android TV only".into())
    }
}
#[cfg(target_os = "android")]
#[tauri::command]
async fn video_screen(full: bool, awake: bool) -> Result<()> {
    phone::call("screen", json!({"full":full,"awake":awake}))?;
    Ok(())
}

#[cfg(windows)]
fn video_power(awake: bool) -> u32 {
    use windows_sys::Win32::System::Power::{
        ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
    };
    let flags = if awake {
        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
    } else {
        ES_CONTINUOUS
    };
    unsafe { SetThreadExecutionState(flags) }
}

#[cfg(windows)]
#[tauri::command]
fn video_screen(window: tauri::WebviewWindow, awake: bool) -> Result<()> {
    // Execution state belongs to a thread. Set and clear it on the same
    // long-lived UI thread, never on an arbitrary async runtime worker.
    window
        .run_on_main_thread(move || {
            if video_power(awake) == 0 {
                eprintln!("Windows could not update the video power request");
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(all(test, windows))]
#[test]
fn video_power_releases_display_and_system() {
    use windows_sys::Win32::System::Power::{ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
    std::thread::spawn(|| {
        let mask = ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED;
        assert_ne!(video_power(true), 0);
        assert_eq!(video_power(false) & mask, mask);
        assert_eq!(video_power(false) & mask, 0);
    })
    .join()
    .unwrap();
}
#[cfg(windows)]
mod vlc;

#[tauri::command]
async fn vlc_video(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Shared>,
    payload: Value,
) -> Result<Value> {
    if payload["action"] == "open" {
        let lock = state.login.read().await;
        let login = lock.as_ref().ok_or("Not signed in")?;
        let base = format!("http://127.0.0.1:{}/{}/", state.port, login.secret);
        let path = payload["url"]
            .as_str()
            .and_then(|u| u.strip_prefix(&base))
            .and_then(|p| p.split('?').next())
            .ok_or("Invalid video")?;
        let music = cfg!(windows) && payload["music"] == true;
        match path
            .to_ascii_lowercase()
            .split('/')
            .collect::<Vec<_>>()
            .as_slice()
        {
            ["offline", id, "video"] if valid(id) => (),
            ["audio", id, "stream" | "stream.mp3"] if music && valid(id) => (),
            ["videos", id, file]
                if !music
                    && valid(id)
                    && (*file == "stream"
                        || (cfg!(windows) && file.strip_suffix(".m3u8").is_some_and(valid))) =>
            {
                ()
            }
            _ => return Err("Invalid media".into()),
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "android")]
        {
            let _ = window;
            phone::call("video", payload)
        }
        #[cfg(windows)]
        vlc::command(window, payload)
    })
    .await
    .map_err(|_| "Video engine unavailable")?
}

#[tauri::command]
async fn phone_audio(state: tauri::State<'_, Shared>, payload: Value) -> Result<Value> {
    #[cfg(target_os = "android")]
    {
        if matches!(payload["action"].as_str(), Some("load" | "play")) {
            let url = payload
                .get("url")
                .and_then(Value::as_str)
                .ok_or("Invalid media")?;
            let lock = state.login.read().await;
            let login = lock.as_ref().ok_or("Not signed in")?;
            let base = format!("http://127.0.0.1:{}/{}/", state.port, login.secret);
            let offline = |url: &str, file: &str| {
                url.strip_prefix(&format!("{base}offline/"))
                    .and_then(|v| v.strip_suffix(file))
                    .is_some_and(valid)
            };
            if (!url.starts_with(&format!("{base}Audio/")) && !offline(url, "/video"))
                || payload["cover"].as_str().is_some_and(|s| {
                    !s.is_empty()
                        && !s.starts_with(&format!("{base}Items/"))
                        && !offline(s, "/cover")
                })
            {
                return Err("Invalid media".into());
            }
        }
        phone::call("audio", payload)
    }
    #[cfg(windows)]
    {
        let _ = (state, payload);
        Err("Android only".into())
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    run_with_dir(None)
}
pub fn run_with_dir(dir: Option<PathBuf>) {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(phone::plugin());
    builder
        .invoke_handler(tauri::generate_handler![
            casting::cast_scan,
            casting::cast_jellyfin,
            casting::cast_google,
            syncplay::sync_close,
            syncplay::sync_socket,
            video_screen,
            tv_keyboard,
            phone_audio,
            vlc_video,
            connect,
            restore,
            logout,
            api,
            updates::check_update,
            updates::download_update,
            updates::install_update,
            open_project,
            downloads::download,
            downloads::downloads,
            downloads::cancel_download,
            downloads::remove_download
        ])
        .setup(move |app| {
            let fixture = dir.is_some();
            let dir = dir.unwrap_or(app.path().app_local_data_dir()?);
            std::fs::create_dir_all(&dir)?;
            let socket = std::net::TcpListener::bind("127.0.0.1:0")?;
            socket.set_nonblocking(true)?;
            let state = Arc::new(Backend {
                casting: Default::default(),
                receiver: Default::default(),
                sync: Default::default(),
                fixture,
                job: Default::default(),
                subtitle_search: Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .connect_timeout(Duration::from_secs(10))
                    .build()?,
                http: Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .connect_timeout(Duration::from_secs(10))
                    .read_timeout(Duration::from_secs(45))
                    .build()?,
                port: socket.local_addr()?.port(),
                login: RwLock::new(None),
                file: dir.join("session.bin"),
            });
            app.manage(state.clone());
            tauri::async_runtime::spawn(async move {
                let router = Router::new().fallback(get(stream)).with_state(state);
                if let Ok(listener) = tokio::net::TcpListener::from_std(socket) {
                    let _ = axum::serve(listener, router).await;
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Could not start Lumora");
    #[cfg(windows)]
    vlc::shutdown();
}

#[test]
fn deletion_is_limited_to_confirmed_items() {
    let id = "00000000000000000000000000000001";
    let path = format!("/AdminMedia/{id}");
    assert!(admin_route(&path, &Method::DELETE));
    assert!(!allowed(&path, &Method::DELETE));
    assert!(!admin_route("/AdminMedia/../Items", &Method::DELETE));
    assert!(!admin_route(&format!("/Items/{id}"), &Method::DELETE));
    let mut item = json!({"Name":"Pilot","Id":id,"Type":"Episode"});
    assert!(deletable(&item, id, &item));
    assert!(!deletable(
        &item,
        id,
        &json!({"Name":"Different","Type":"Episode"})
    ));
    item["Type"] = json!("Series");
    assert!(!deletable(&item, id, &item));
    item["IsFolder"] = json!(true);
    item["EntireSeries"] = json!(true);
    assert!(deletable(&item, id, &item));
    item["CanDelete"] = json!(false);
    assert!(!deletable(&item, id, &item));
    item["CanDelete"] = json!(true);
    for kind in ["Season", "CollectionFolder", "BoxSet", "Movie"] {
        item["Type"] = json!(kind);
        assert!(!deletable(&item, id, &item));
    }
    item["IsFolder"] = json!(false);
    item["Type"] = json!("Movie");
    item["CanDelete"] = json!(false);
    assert!(!deletable(&item, id, &item));
}
#[test]
fn routes_and_subfolders() {
    assert_eq!(
        base("https://example.org/jellyfin/web/").unwrap(),
        "https://example.org/jellyfin"
    );
    assert!(base("file:///C:/test").is_err());
    assert!(allowed("/Items/abc/Ancestors", &Method::GET));
    assert!(allowed("/MediaSegments/abc", &Method::GET));
    assert!(!allowed("/MediaSegments/abc", &Method::DELETE));
    assert!(!allowed("/Items/123", &Method::DELETE));
    for path in [
        "/Sessions",
        "/Users",
        "/Users/941bb0622364419fb00653e9a716caa4",
    ] {
        assert!(admin_route(path, &Method::GET));
        assert!(!allowed(path, &Method::GET));
        assert!(!admin_route(path, &Method::DELETE));
    }
    for command in ["Pause", "Unpause"] {
        let path = format!("/Sessions/abc/Playing/{command}");
        assert!(admin_route(&path, &Method::POST));
        assert!(!allowed(&path, &Method::POST));
        assert!(!admin_route(&path, &Method::GET));
    }
    assert!(!admin_route("/Sessions/abc/Playing/Stop", &Method::POST));
    assert!(!admin_route("/Sessions/../Playing/Pause", &Method::POST));
    assert!(admin_route("/Users/New", &Method::POST));
    assert!(admin_route(
        "/Users/941bb0622364419fb00653e9a716caa4/Policy",
        &Method::POST
    ));
    assert!(!admin_route("/Users/Me/Policy", &Method::POST));
    assert!(admin_route("/Items/abc/Refresh", &Method::POST));
    assert!(!allowed("/Items/abc/Refresh", &Method::POST));
    assert!(!admin_route("/Library/VirtualFolders", &Method::DELETE));
    for row in ["continue-watching", "next-up"] {
        let path = format!("/JellyfinEnhanced/{row}/hide/abc");
        assert!(allowed(&path, &Method::POST));
        assert!(!allowed(&path, &Method::DELETE));
    }
    assert!(!allowed("/JellyfinEnhanced/global/hide/abc", &Method::POST));
    assert!(!media_path("Videos/../Users"));
    assert!(media_path("UserImage"));
    assert!(!media_path("UserImage/extra"));
    assert!(!media_path("Users"));
    assert!(media_path("Audio/track/stream"));
    assert!(media_path("audio/track/stream.mp3"));
    assert!(!media_path("Audio/track/delete"));
    assert!(allowed("/Playlists/abc/Items", &Method::POST));
    assert!(allowed("/Playlists/abc/Items", &Method::DELETE));
    assert!(!allowed("/Playlists/abc", &Method::DELETE));
    assert!(allowed("/Playlists/abc/Items/def/Move/3", &Method::POST));
    assert!(!allowed("/Playlists/abc/Items/def/Move/bad", &Method::POST));
    assert!(allowed("/Audio/abc/Lyrics", &Method::GET));
    assert!(!allowed("/Audio/abc/Lyrics", &Method::POST));
    assert!(allowed("/Items/abc/InstantMix", &Method::GET));
    assert!(allowed("/Artists", &Method::GET));
    assert!(allowed("/SyncPlay/List", &Method::GET));
    assert!(allowed("/SyncPlay/Ready", &Method::POST));
    assert!(allowed("/SyncPlay/SetIgnoreWait", &Method::POST));
    assert!(!allowed("/SyncPlay/Ready", &Method::GET));
    assert!(!allowed("/SyncPlay/Kick", &Method::POST));
    assert!(allowed("/Shows/Upcoming", &Method::GET));
    assert!(allowed("/JellyfinEnhanced/jellyseerr/search", &Method::GET));
    assert!(allowed(
        "/JellyfinEnhanced/jellyseerr/request",
        &Method::GET
    ));
    assert!(!allowed(
        "/JellyfinEnhanced/jellyseerr/discover/tv/upcoming",
        &Method::GET
    ));
    assert!(!allowed(
        "/JellyfinEnhanced/jellyseerr/settings",
        &Method::GET
    ));
    assert!(allowed(
        "/JellyfinEnhanced/jellyseerr/request",
        &Method::POST
    ));
    assert!(!allowed(
        "/JellyfinEnhanced/jellyseerr/request",
        &Method::DELETE
    ));
    assert!(allowed(
        "/Items/abc/RemoteSearch/Subtitles/eng",
        &Method::GET
    ));
    assert!(allowed(
        "/Items/abc/RemoteSearch/Subtitles/abc_123",
        &Method::POST
    ));
    assert!(!allowed(
        "/Items/abc/RemoteSearch/Subtitles/..",
        &Method::POST
    ));
    let l = Login {
        server: "https://example.org/jellyfin".into(),
        user: "fake".into(),
        token: "fake".into(),
        name: "mock".into(),
        device: "id".into(),
        secret: "session".into(),
    };
    let source = Url::parse("https://example.org/jellyfin/videos/1/master.m3u8").unwrap();
    assert_eq!(
        local_url(&l, &source, "main.m3u8?DeviceId=123&api_key=fake").unwrap(),
        "/session/videos/1/main.m3u8?DeviceId=123"
    );
    assert!(local_url(&l, &source, "https://other.invalid/videos/2/master.m3u8").is_none());
}

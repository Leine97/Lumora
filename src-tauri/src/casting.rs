use super::*;
use axum::extract::ConnectInfo;
use mdns_sd::{ServiceDaemon, ServiceEvent};
use rust_cast::{
    CastDevice,
    channels::{
        media::{
            GenericMediaMetadata, IdleReason, LoadOptions, Media, Metadata, PlayerState, StreamType,
        },
        receiver::CastDeviceApp,
    },
};
use std::{
    collections::HashMap,
    net::{Ipv4Addr, SocketAddr},
    sync::mpsc,
};
use tokio::sync::{Mutex, oneshot};

#[derive(Default)]
pub struct Casting {
    devices: Mutex<HashMap<String, Ipv4Addr>>,
    active: Mutex<Option<Session>>,
}
type Reply = oneshot::Sender<Result<Value>>;
struct Session {
    _lifetime: Arc<()>,
    tx: mpsc::Sender<(String, f64, Reply)>,
    relay: tokio::task::JoinHandle<()>,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.relay.abort();
    }
}
impl Casting {
    pub async fn close(&self) {
        self.active.lock().await.take();
        self.devices.lock().await.clear();
    }
}
const LOST: &str = "The TV stopped responding.";
const FAILED: &str = "Could not start casting. Check that both devices are on the same network.";
async fn login(state: &Shared, device: &str) -> Result<Login> {
    state
        .login
        .read()
        .await
        .clone()
        .filter(|l| l.device == device)
        .ok_or("Signed out".into())
}

#[tauri::command]
pub async fn cast_scan(state: tauri::State<'_, Shared>, device: String) -> Result<Value> {
    login(&state, &device).await?;
    #[cfg(target_os = "android")]
    if phone::call("castDiscovery", json!({}))?["allowed"] != true {
        return Err("Allow local network access to find Chromecast devices.".into());
    }
    let mdns = ServiceDaemon::new().map_err(|_| FAILED)?;
    let events = mdns.browse("_googlecast._tcp.local.").map_err(|_| FAILED)?;
    let mut found = HashMap::new();
    let mut rows = Vec::new();
    let until = tokio::time::Instant::now() + Duration::from_secs(3);
    while let Ok(Ok(event)) = tokio::time::timeout_at(until, events.recv_async()).await {
        if let ServiceEvent::ServiceResolved(info) = event {
            if info.get_port() != 8009 {
                continue;
            }
            let Some(ip) = info.get_addresses_v4().into_iter().find(|i| i.is_private()) else {
                continue;
            };
            let id = ip.to_string();
            if found.insert(id.clone(), ip).is_none() {
                rows.push(json!({"id":id,"name":info.get_property_val_str("fn").unwrap_or("Chromecast"),"kind":"google"}));
            }
        }
    }
    let _ = mdns.shutdown();
    *state.casting.devices.lock().await = found;
    Ok(json!(rows))
}

// Jellyfin enforces the signed-in user's remote control policy. Never return
// unfiltered admin session data or trust a client-supplied controlling user.
#[tauri::command]
pub async fn cast_jellyfin(
    state: tauri::State<'_, Shared>,
    device: String,
    action: String,
    target: Option<String>,
    item: Option<String>,
    time: Option<f64>,
) -> Result<Value> {
    let l = login(&state, &device).await?;
    let sessions: Vec<Value> = state
        .http
        .get(format!("{}/Sessions", l.server))
        .query(&[("controllableByUserId", &l.user)])
        .header("Authorization", l.auth())
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(error)?
        .error_for_status()
        .map_err(error)?
        .json()
        .await
        .map_err(error)?;
    let devices: Vec<_> = sessions
        .iter()
        .filter(|v| {
            v["SupportsRemoteControl"] == true
                && v["DeviceId"] != l.device
                && v["IsActive"] != false
        })
        .map(|v| {
            json!({
            "kind":"jellyfin","id":v["Id"],"name":v["DeviceName"],"client":v["Client"],
            "types":v["PlayableMediaTypes"],"paused":v["PlayState"]["IsPaused"],
            "time":v["PlayState"]["PositionTicks"].as_f64().unwrap_or_default()/1e7,
            "current":v["NowPlayingItem"]["Id"]
            })
        })
        .collect();
    if action == "List" {
        return Ok(json!(devices));
    }
    let target = target.filter(|id| valid(id)).ok_or(LOST)?;
    let row = devices.iter().find(|v| v["id"] == target).ok_or(LOST)?;
    let path = format!("{}/Sessions/{target}/Playing", l.server);
    let ticks = (time.unwrap_or_default().max(0.) * 1e7) as u64;
    let id = item
        .filter(|id| valid(id) && Uuid::parse_str(id).is_ok())
        .ok_or("Invalid media")?;
    let req = if action == "Play" {
        state.http.post(path).query(&[
            ("playCommand", "PlayNow"),
            ("itemIds", &id),
            ("startPositionTicks", &ticks.to_string()),
        ])
    } else {
        if row["current"] != id {
            return Err(LOST.into());
        }
        match action.as_str() {
            "Pause" | "Unpause" | "Stop" => state.http.post(format!("{path}/{action}")),
            "Seek" => state
                .http
                .post(format!("{path}/Seek"))
                .query(&[("seekPositionTicks", ticks)]),
            _ => return Err("Unsupported command".into()),
        }
    };
    req.header("Authorization", l.auth())
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(error)?
        .error_for_status()
        .map_err(|_| "Jellyfin could not control this device.")?;
    Ok(Value::Null)
}

#[derive(Clone)]
struct Relay {
    lifetime: std::sync::Weak<()>,
    state: std::sync::Weak<Backend>,
    receiver: Ipv4Addr,
    device: String,
    secret: String,
    item: String,
    root: String,
    links: Arc<std::sync::RwLock<std::collections::HashSet<String>>>,
}
impl Relay {
    fn path(&self, uri: &Uri) -> Option<String> {
        let path = uri.path().strip_prefix(&format!("/{}/", self.secret))?;
        if matches!(path, "play.mp3" | "play.m3u8") && uri.query().is_none() {
            return Some(self.root.clone());
        }
        let link = match uri.query() {
            Some(q) => format!("{path}?{q}"),
            None => path.to_owned(),
        };
        self.links.read().ok()?.contains(&link).then_some(link)
    }

    // Only allow the exact segment URLs from this item's manifest. The
    // receiver has no direct access to Lumora's private loopback endpoint.
    fn rewrite(&self, manifest: &str, local: &str) -> String {
        let prefix = format!("/{local}/");
        let mut allowed = self.links.write().unwrap();
        let mut result = String::new();
        for line in manifest.lines() {
            let mut add = |value: &str| {
                let link = value.strip_prefix(&prefix)?;
                let path = link.split('?').next()?;
                let mut parts = path.split('/');
                if !parts.next()?.eq_ignore_ascii_case("videos")
                    || !parts
                        .next()?
                        .replace('-', "")
                        .eq_ignore_ascii_case(&self.item.replace('-', ""))
                    || !media_path(path)
                {
                    return None;
                }
                allowed.insert(link.to_owned());
                Some(format!("/{}/{link}", self.secret))
            };
            if line.starts_with('#') {
                if let Some((before, rest)) = line.split_once("URI=\"") {
                    if let Some((uri, after)) = rest.split_once('"')
                        && let Some(url) = add(uri)
                    {
                        result.push_str(&format!("{before}URI=\"{url}\"{after}"));
                    }
                } else {
                    result.push_str(line)
                }
            } else if let Some(url) = add(line) {
                result.push_str(&url)
            }
            result.push('\n');
        }
        result
    }
}
async fn relay(
    State(r): State<Relay>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if r.lifetime.upgrade().is_none() || peer.ip() != r.receiver {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(path) = r.path(&uri) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(state) = r.state.upgrade() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(l) = login(&state, &r.device).await else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let Ok(local) = format!("/{}/{path}", l.secret).parse::<Uri>() else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let mut response = stream(State(state), local, headers).await;
    if !response.status().is_success() {
        return response.status().into_response();
    }
    if path.split('?').next().unwrap_or("").ends_with(".m3u8") {
        let Ok(data) = axum::body::to_bytes(response.into_body(), 8 * 1024 * 1024).await else {
            return StatusCode::BAD_GATEWAY.into_response();
        };
        response = Response::builder()
            .header("content-type", "application/vnd.apple.mpegurl")
            .body(Body::from(
                r.rewrite(&String::from_utf8_lossy(&data), &l.secret),
            ))
            .unwrap();
    }
    response
        .headers_mut()
        .insert("access-control-allow-origin", "*".parse().unwrap());
    response
}

fn run_cast(
    ip: Ipv4Addr,
    url: String,
    title: String,
    audio: bool,
    time: f64,
    ready: Reply,
    rx: mpsc::Receiver<(String, f64, Reply)>,
) {
    let setup = || -> std::result::Result<_, rust_cast::errors::Error> {
        // Cast devices use self-signed certificates. Never send a server URL or
        // Jellyfin token here. The receiver only gets a one-item temporary URL.
        let cast = CastDevice::connect_without_host_verification(ip.to_string(), 8009)?;
        cast.connection.connect("receiver-0")?;
        cast.heartbeat.ping()?;
        let app = cast
            .receiver
            .launch_app(&CastDeviceApp::DefaultMediaReceiver)?;
        cast.connection.connect(app.transport_id.clone())?;
        let media = Media {
            content_id: url.clone(),
            stream_type: StreamType::Buffered,
            content_type: if audio {
                "audio/mpeg"
            } else {
                "application/x-mpegURL"
            }
            .into(),
            metadata: Some(Metadata::Generic(GenericMediaMetadata {
                title: Some(title),
                ..Default::default()
            })),
            duration: None,
        };
        let status = cast.media.load_with_opts(
            &app.transport_id,
            &app.session_id,
            &media,
            LoadOptions {
                current_time: time,
                autoplay: true,
            },
        )?;
        Ok((cast, app.transport_id, status))
    };
    let Ok((cast, dest, status)) = setup() else {
        let _ = ready.send(Err(FAILED.into()));
        return;
    };
    // LOAD can acknowledge a provisional session while the receiver still
    // reports the previous item. Wait for the requested media to be ready.
    let mut status = status;
    let deadline = std::time::Instant::now() + Duration::from_secs(22);
    let mut expected = None;
    let mut empty_polls = 0;
    let id = loop {
        // A rejected LOAD can disappear without ever sending an idle reason.
        if status.entries.is_empty() {
            empty_polls += 1;
            if empty_polls >= 3 {
                let _ = ready.send(Err("The TV could not play this item.".into()));
                return;
            }
        } else {
            empty_polls = 0;
        }
        for row in &status.entries {
            if let Some(ext) = &row.extended_status {
                if ext.media.as_ref().is_none_or(|m| m.content_id == url) {
                    expected = ext.media_session_id;
                }
                continue;
            }
            if row.media.as_ref().is_some_and(|m| m.content_id != url) {
                continue;
            }
            if row.media.is_none() && expected.is_some_and(|id| id != row.media_session_id) {
                continue;
            }
            if matches!(row.idle_reason, Some(IdleReason::Error)) {
                let _ = ready.send(Err("The TV could not play this item.".into()));
                return;
            }
        }
        if let Some(row) = status.entries.iter().find(|row| {
            row.extended_status.is_none()
                && matches!(row.player_state, PlayerState::Playing | PlayerState::Paused)
                && row.media.as_ref().map_or_else(
                    || expected.is_none_or(|id| id == row.media_session_id),
                    |m| m.content_id == url,
                )
        }) {
            break row.media_session_id;
        }
        if std::time::Instant::now() >= deadline {
            let _ = ready.send(Err("The TV could not play this item.".into()));
            return;
        }
        std::thread::sleep(Duration::from_millis(450));
        let _ = cast.heartbeat.pong();
        let Ok(next) = cast.media.get_status(&dest, None) else {
            let _ = ready.send(Err("The TV could not play this item.".into()));
            return;
        };
        status = next;
    };
    if ready.send(Ok(Value::Null)).is_ok() {
        loop {
            // WebView timers can be throttled while Lumora is minimized.
            // Keep the receiver connection alive independently of UI polling.
            let (action, at, reply) = match rx.recv_timeout(Duration::from_secs(5)) {
                Ok(command) => command,
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if cast.heartbeat.pong().is_err() || cast.heartbeat.ping().is_err() {
                        break;
                    }
                    continue;
                }
            };
            let _ = cast.heartbeat.pong();
            let response = match action.as_str() {
                "Pause" => cast.media.pause(&dest, id),
                "Unpause" => cast.media.play(&dest, id),
                "Stop" => cast.media.stop(&dest, id),
                "Seek" => cast.media.seek(&dest, id, Some(at as f32), None),
                _ => {
                    let _ = cast.heartbeat.ping();
                    let Ok(mut status) = cast.media.get_status(&dest, None) else {
                        break;
                    };
                    let Some(row) = status.entries.drain(..).find(|v| v.media_session_id == id)
                    else {
                        let _ = reply.send(Ok(json!({"ended":true})));
                        return;
                    };
                    Ok(row)
                }
            };
            let Ok(row) = response else {
                let _ = reply.send(Err(LOST.into()));
                break;
            };
            let ended = row.player_state == PlayerState::Idle && row.extended_status.is_none();
            let _ = reply.send(Ok(json!({
                "time": row.current_time,
                "paused": row.player_state == PlayerState::Paused,
                "ended": ended,
                "finished": matches!(row.idle_reason, Some(IdleReason::Finished)),
                "failed": matches!(row.idle_reason, Some(IdleReason::Error))
            })));
            if action == "Stop" || ended {
                return;
            }
        }
    }
    let _ = cast.media.stop(&dest, id);
}

#[tauri::command]
pub async fn cast_google(
    state: tauri::State<'_, Shared>,
    device: String,
    action: String,
    target: Option<String>,
    item: Option<String>,
    time: Option<f64>,
) -> Result<Value> {
    let state = state.inner();
    let l = login(state, &device).await?;
    let mut active = state.casting.active.lock().await;
    let (reply, rx) = oneshot::channel();
    let at = time.unwrap_or_default().max(0.);
    let mut receipt = Value::Null;
    if action == "Play" {
        let id = item
            .filter(|id| valid(id) && Uuid::parse_str(id).is_ok())
            .ok_or("Invalid media")?;
        let ip = *state
            .casting
            .devices
            .lock()
            .await
            .get(&target.unwrap_or_default())
            .ok_or(LOST)?;
        let info: Value = state
            .http
            .get(format!("{}/Items/{id}", l.server))
            .query(&[("userId", &l.user)])
            .header("Authorization", l.auth())
            .send()
            .await
            .map_err(error)?
            .error_for_status()
            .map_err(error)?
            .json()
            .await
            .map_err(error)?;
        let audio = info["Type"] == "Audio";
        if !audio && info["MediaType"] != "Video" {
            return Err("Unsupported media".into());
        }
        let source = info["MediaSources"][0]["Id"]
            .as_str()
            .filter(|v| valid(v))
            .unwrap_or(&id);
        let session = Uuid::new_v4().simple().to_string();
        // Jellyfin can otherwise remux 10-bit H.264 even with EnableAutoStreamCopy
        // disabled. Request an explicit 8-bit High profile for Cast receivers.
        let root = if audio {
            format!(
                "Audio/{id}/stream.mp3?static=false&audioCodec=mp3&audioBitRate=320000&mediaSourceId={source}&playSessionId={session}"
            )
        } else {
            format!(
                "Videos/{id}/master.m3u8?mediaSourceId={source}&deviceId={}&playSessionId={}&videoCodec=h264&audioCodec=aac&audioBitRate=192000&videoBitRate=12000000&maxWidth=1920&maxAudioChannels=2&segmentContainer=ts&enableAutoStreamCopy=false&allowVideoStreamCopy=false&allowAudioStreamCopy=false&h264-profile=high&h264-level=41&h264-videoBitDepth=8&segmentLength=4&minSegments=2",
                l.device, session
            )
        };
        receipt = json!({"session":session,"source":source});
        let socket = std::net::UdpSocket::bind("0.0.0.0:0").map_err(|_| FAILED)?;
        socket.connect((ip, 8009)).map_err(|_| FAILED)?;
        let addr = socket.local_addr().map_err(|_| FAILED)?.ip();
        let listener = tokio::net::TcpListener::bind((addr, 0))
            .await
            .map_err(|_| FAILED)?;
        let secret = Uuid::new_v4().simple().to_string();
        let url = format!(
            "http://{}/{secret}/play.{}",
            listener.local_addr().map_err(|_| FAILED)?,
            if audio { "mp3" } else { "m3u8" }
        );
        let lifetime = Arc::new(());
        let ctx = Relay {
            lifetime: Arc::downgrade(&lifetime),
            state: Arc::downgrade(state),
            receiver: ip,
            device,
            secret,
            item: id,
            root,
            links: Default::default(),
        };
        let router = Router::new()
            .fallback(get(relay).options(|| async {
                (
                    [
                        ("access-control-allow-origin", "*"),
                        ("access-control-allow-methods", "GET, HEAD, OPTIONS"),
                        ("access-control-allow-headers", "Range, Content-Type"),
                    ],
                    "",
                )
            }))
            .with_state(ctx);
        let relay = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });
        let (tx, commands) = mpsc::channel();
        *active = Some(Session {
            tx,
            relay,
            _lifetime: lifetime,
        });
        let title = info["Name"].as_str().unwrap_or("Lumora").to_owned();
        std::thread::spawn(move || run_cast(ip, url, title, audio, at, reply, commands));
    } else {
        let current = active.as_ref().ok_or(LOST)?;
        if current.tx.send((action.clone(), at, reply)).is_err() {
            active.take();
            return Err(LOST.into());
        }
    }
    let result = tokio::time::timeout(
        Duration::from_secs(if action == "Play" { 30 } else { 8 }),
        rx,
    )
    .await
    .ok()
    .and_then(|v| v.ok())
    .unwrap_or_else(|| Err(LOST.into()));
    if action == "Stop" || result.is_err() || result.as_ref().is_ok_and(|v| v["ended"] == true) {
        active.take();
    }
    result.map(|row| if action == "Play" { receipt } else { row })
}

#[test]
fn cast_playlist_links_are_scoped_to_the_current_item() {
    let r = Relay {
        lifetime: Default::default(),
        state: Default::default(),
        receiver: Ipv4Addr::LOCALHOST,
        device: "test".into(),
        secret: "cast".into(),
        item: "film".into(),
        root: "Videos/film/master.m3u8".into(),
        links: Default::default(),
    };
    let link: Uri = "/cast/Videos/film/hls/1.ts?n=1".parse().unwrap();
    assert!(r.path(&link).is_none());
    let rewritten = r.rewrite(
        "#EXTM3U\n/local/Videos/film/hls/1.ts?n=1\n/local/Videos/other/hls/1.ts\n",
        "local",
    );
    assert_eq!(rewritten, "#EXTM3U\n/cast/Videos/film/hls/1.ts?n=1\n\n");
    assert_eq!(r.path(&link).unwrap(), "Videos/film/hls/1.ts?n=1");
    assert!(
        r.path(&"/cast/Videos/film/hls/1.ts?n=2".parse().unwrap())
            .is_none()
    );
    assert!(
        r.path(&"/cast/Videos/other/hls/1.ts".parse().unwrap())
            .is_none()
    );
    assert!(r.path(&"/cast/play.m3u8?x=1".parse().unwrap()).is_none());
}

#[tokio::test]
async fn relay_streams_only_the_selected_movie_and_expires() {
    let mock = Router::new()
        .route(
            "/Videos/film/master.m3u8",
            get(|headers: HeaderMap| async move {
                assert!(
                    headers["authorization"]
                        .to_str()
                        .unwrap()
                        .contains("fake-token")
                );
                "#EXTM3U\nmain.m3u8?api_key=fake-token&n=1"
            }),
        )
        .route(
            "/Videos/film/main.m3u8",
            get(|| async { "#EXTM3U\nhls1/main/1.ts?n=1" }),
        )
        .route("/Videos/film/hls1/main/1.ts", get(|| async { "segment" }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move { axum::serve(listener, mock).await.unwrap() });
    let l = Login {
        server,
        user: "test".into(),
        device: "sender".into(),
        secret: "private".into(),
        name: "mock".into(),
        token: "fake-token".into(),
    };
    let state = Arc::new(Backend {
        casting: Default::default(),
        receiver: Default::default(),
        sync: Default::default(),
        fixture: true,
        job: Default::default(),
        http: Client::new(),
        subtitle_search: Client::new(),
        login: RwLock::new(Some(l)),
        file: PathBuf::new(),
        port: 0,
    });
    let lifetime = Arc::new(());
    let r = Relay {
        state: Arc::downgrade(&state),
        lifetime: Arc::downgrade(&lifetime),
        receiver: Ipv4Addr::LOCALHOST,
        device: "sender".into(),
        secret: "tv".into(),
        item: "film".into(),
        root: "Videos/film/master.m3u8".into(),
        links: Default::default(),
    };
    let fetch = |path: &str| {
        relay(
            State(r.clone()),
            ConnectInfo("127.0.0.1:1000".parse().unwrap()),
            path.parse().unwrap(),
            HeaderMap::new(),
        )
    };
    let body = async |resp: Response| {
        String::from_utf8(
            axum::body::to_bytes(resp.into_body(), 1024)
                .await
                .unwrap()
                .to_vec(),
        )
        .unwrap()
    };
    assert_eq!(
        body(fetch("/tv/play.m3u8").await).await,
        "#EXTM3U\n/tv/Videos/film/main.m3u8?n=1\n"
    );
    assert_eq!(
        body(fetch("/tv/Videos/film/main.m3u8?n=1").await).await,
        "#EXTM3U\n/tv/Videos/film/hls1/main/1.ts?n=1\n"
    );
    assert_eq!(
        body(fetch("/tv/Videos/film/hls1/main/1.ts?n=1").await).await,
        "segment"
    );
    drop(lifetime);
    assert_eq!(fetch("/tv/play.m3u8").await.status(), StatusCode::NOT_FOUND);
    task.abort();
}

#[tokio::test]
#[ignore = "Requires a dedicated Cast receiver and silent HLS fixture"]
async fn physical_cast() {
    let name = std::env::var("TEST_CAST_NAME").unwrap();
    let dir = std::env::var("TEST_CAST_HLS").unwrap();
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let mdns = ServiceDaemon::new().unwrap();
    let events = mdns.browse("_googlecast._tcp.local.").unwrap();
    let ip = tokio::time::timeout(Duration::from_secs(8), async {
        while let Ok(event) = events.recv_async().await {
            if let ServiceEvent::ServiceResolved(info) = event {
                if info.get_property_val_str("fn") == Some(&name) {
                    if let Some(ip) = info.get_addresses_v4().into_iter().find(|i| i.is_private()) {
                        return ip;
                    }
                }
            }
        }
        panic!("no device")
    })
    .await
    .unwrap();
    let _ = mdns.shutdown();
    let secret = Uuid::new_v4().simple().to_string();
    let mock = Router::new().nest_service("/Videos/film", tower_http::services::ServeDir::new(dir));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move { axum::serve(listener, mock).await.unwrap() });
    let l = Login {
        server,
        user: "test".into(),
        device: "sender".into(),
        secret: "private".into(),
        name: "mock".into(),
        token: "fake-token".into(),
    };
    let state = Arc::new(Backend {
        casting: Default::default(),
        receiver: Default::default(),
        sync: Default::default(),
        fixture: true,
        job: Default::default(),
        http: Client::new(),
        subtitle_search: Client::new(),
        login: RwLock::new(Some(l)),
        file: PathBuf::new(),
        port: 0,
    });
    let lifetime = Arc::new(());
    let r = Relay {
        state: Arc::downgrade(&state),
        lifetime: Arc::downgrade(&lifetime),
        receiver: ip,
        device: "sender".into(),
        secret: secret.clone(),
        item: "film".into(),
        root: "Videos/film/master.m3u8".into(),
        links: Default::default(),
    };

    let socket = std::net::UdpSocket::bind("0.0.0.0:0").unwrap();
    socket.connect((ip, 8009)).unwrap();
    let listener = tokio::net::TcpListener::bind((socket.local_addr().unwrap().ip(), 0))
        .await
        .unwrap();
    let url = format!(
        "http://{}/{secret}/play.m3u8",
        listener.local_addr().unwrap()
    );
    let router = Router::new()
        .fallback(get(relay).options(|| async {
            [
                ("access-control-allow-origin", "*"),
                ("access-control-allow-headers", "Range, Content-Type"),
            ]
        }))
        .with_state(r);
    let server = tokio::spawn(async move {
        axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap()
    });
    let (tx, rx) = mpsc::channel();
    let (ready, ack) = oneshot::channel();
    std::thread::spawn(move || {
        run_cast(ip, url, "Lumora - Silent test".into(), false, 2., ready, rx)
    });
    let result = tokio::time::timeout(Duration::from_secs(33), ack)
        .await
        .unwrap()
        .unwrap();
    eprintln!("ready: {result:?}");
    result.unwrap();
    for cmd in ["Status", "Status", "Stop"] {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let (reply, received) = oneshot::channel();
        tx.send((cmd.to_string(), 0., reply)).unwrap();
        let row = tokio::time::timeout(Duration::from_secs(8), received)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        eprintln!("{cmd}: {row}");
        if cmd == "Status" {
            assert!(row["time"].as_f64().unwrap() > 2.);
        }
    }
    task.abort();
    server.abort();
}

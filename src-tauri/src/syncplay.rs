use super::{Duration, Login, Result, Shared, Value, json};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::{Mutex, oneshot};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};

#[derive(Default)]
pub struct Connection(Mutex<Option<oneshot::Sender<()>>>);
impl Connection {
    pub async fn close(&self) {
        self.0.lock().await.take();
    }
}
fn request(login: &Login) -> Result<tokio_tungstenite::tungstenite::http::Request<()>> {
    let mut url =
        reqwest::Url::parse(&format!("{}/socket", login.server)).map_err(|_| "Invalid server")?;
    url.set_scheme(if url.scheme() == "https" { "wss" } else { "ws" })
        .map_err(|_| "Invalid server")?;
    url.query_pairs_mut().append_pair("deviceId", &login.device);
    let mut req = url
        .as_str()
        .into_client_request()
        .map_err(|_| "Invalid Jellyfin socket")?;
    req.headers_mut().insert(
        "Authorization",
        login.auth().parse().map_err(|_| "Invalid login")?,
    );
    Ok(req)
}
#[tauri::command]
pub async fn sync_close(state: tauri::State<'_, Shared>) -> Result<()> {
    state.sync.close().await;
    Ok(())
}
#[tauri::command]
pub async fn sync_socket(
    state: tauri::State<'_, Shared>,
    device: String,
    channel: tauri::ipc::Channel<Value>,
) -> Result<()> {
    let mut slot = state.sync.0.lock().await;
    slot.take();

    let l = state
        .login
        .read()
        .await
        .clone()
        .filter(|l| l.device == device)
        .ok_or("Signed out")?;
    let (mut socket, _) =
        tokio::time::timeout(Duration::from_secs(10), connect_async(request(&l)?))
            .await
            .map_err(|_| "SyncPlay timed out")?
            .map_err(|_| "Could not connect to SyncPlay")?;
    let (tx, mut stop) = oneshot::channel();
    *slot = Some(tx);
    tauri::async_runtime::spawn(async move {
        let mut pulse = tokio::time::interval(Duration::from_secs(12));
        let mut last = tokio::time::Instant::now();
        loop {
            tokio::select! {
            _=&mut stop=>{let _=socket.close(None).await;return},
            _=pulse.tick()=>{
            if last.elapsed()>Duration::from_secs(45){break}
            if socket.send(Message::Text(r#"{"MessageType":"KeepAlive"}"#.into())).await.is_err()||socket.send(Message::Ping(Default::default())).await.is_err(){break}
            },
            message=socket.next()=>{
            last=tokio::time::Instant::now();
            match message{
            Some(Ok(Message::Text(msg)))=>{
            if let Ok(value)=serde_json::from_str::<Value>(&super::strip_token(&msg,&l.token)){
            if matches!(value["MessageType"].as_str(),Some("SyncPlayCommand"|"SyncPlayGroupUpdate")) && channel.send(value).is_err(){break}
            }},
            Some(Ok(Message::Close(_)))|Some(Err(_))|None=>break,
            _=>()
            }
            }
            }
        }
        let _ = channel.send(json!({"MessageType":"Disconnected"}));
    });
    Ok(())
}
#[test]
fn socket_auth() {
    let l = Login {
        server: "https://example.org/jellyfin".into(),
        device: "test".into(),
        token: "private".into(),
        name: String::new(),
        secret: String::new(),
        user: String::new(),
    };
    let r = request(&l).unwrap();
    assert_eq!(
        r.uri().to_string(),
        "wss://example.org/jellyfin/socket?deviceId=test"
    );
    assert_eq!(r.headers()["Authorization"], l.auth());
}

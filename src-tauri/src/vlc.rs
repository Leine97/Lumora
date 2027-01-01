//! LibVLC decodes into a shared WebView2 mapping. Only timing and commands
//! cross IPC. The independent mapped view lives until VLC has stopped.
use super::{Result, Value, json};
use libloading::Library;
use std::{
    collections::HashMap,
    ffi::{CStr, CString, c_char, c_void},
    io::{Read, Write},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicU32, Ordering},
    },
};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use windows::{
    Win32::{Foundation::HANDLE, System::Memory::*},
    core::{HSTRING, Interface},
};

type Ptr = *mut c_void;
#[repr(C)]
struct OutputDevice {
    next: *mut OutputDevice,
    device: *mut c_char,
    description: *mut c_char,
}
#[repr(C)]
struct TrackDescription {
    id: i32,
    name: *mut c_char,
    next: *mut TrackDescription,
}
type Lock = unsafe extern "C" fn(Ptr, *mut Ptr) -> Ptr;
type Display = unsafe extern "C" fn(Ptr, Ptr);
type Format =
    unsafe extern "C" fn(*mut Ptr, *mut c_char, *mut u32, *mut u32, *mut u32, *mut u32) -> u32;

macro_rules! api {
    ($($name:ident ($($arg:ty),*) -> $ret:ty;)+) => {
        struct Api {
            $($name:unsafe extern "C" fn($($arg),*)->$ret,)+
            _lib:Library, _core:Library, _directory:tempfile::TempDir
        }
        impl Api {
            fn load()->Option<Self>{
                let dir=unpack().ok()?;
                // Resolve dependencies from this private runtime directory.
                let load=|name:&str|unsafe{
                    libloading::os::windows::Library::load_with_flags(dir.path().join(name),0x1100).ok().map(Library::from)
                };
                let core=load("libvlccore.dll")?;
                let lib=load("libvlc.dll")?;
                Some(Self{
                    $($name:unsafe{*lib.get(concat!("libvlc_",stringify!($name)).as_bytes()).ok()?},)+
                    _lib:lib,_core:core,_directory:dir
                })
            }
        }
    }
}
api! {
    new(i32,*const *const c_char)->Ptr;
    release(Ptr)->();
    media_new_location(Ptr,*const c_char)->Ptr;
    media_add_option(Ptr,*const c_char)->();
    media_release(Ptr)->();
    media_player_new_from_media(Ptr)->Ptr;
    media_player_release(Ptr)->();
    video_set_callbacks(Ptr,Lock,Ptr,Display,Ptr)->();
    video_set_format_callbacks(Ptr,Format,Ptr)->();
    media_player_play(Ptr)->i32;
    media_player_stop(Ptr)->();
    media_player_set_pause(Ptr,i32)->();
    media_player_set_time(Ptr,i64)->();
    media_player_get_time(Ptr)->i64;
    media_player_get_length(Ptr)->i64;
    media_player_get_state(Ptr)->i32;
    media_player_set_rate(Ptr,f32)->i32;
    audio_set_volume(Ptr,i32)->i32;
    audio_set_delay(Ptr,i64)->i32;
    audio_equalizer_new()->Ptr;
    audio_equalizer_release(Ptr)->();
    audio_equalizer_set_amp_at_index(Ptr,f32,u32)->i32;
    audio_equalizer_set_preamp(Ptr,f32)->i32;
    media_player_set_equalizer(Ptr,Ptr)->i32;
    audio_output_set(Ptr,*const c_char)->i32;
    audio_output_device_enum(Ptr)->*mut OutputDevice;
    audio_output_device_list_release(*mut OutputDevice)->();
    audio_output_device_set(Ptr,*const c_char,*const c_char)->();
    audio_get_track(Ptr)->i32;
    audio_set_track(Ptr,i32)->i32;
    audio_get_track_description(Ptr)->*mut TrackDescription;
    track_description_list_release(*mut TrackDescription)->();
}

fn unpack() -> std::io::Result<tempfile::TempDir> {
    let dir = tempfile::tempdir()?;
    let mut archive =
        flate2::read::GzDecoder::new(&include_bytes!(concat!(env!("OUT_DIR"), "/vlc.gz"))[..]);
    let size = |r: &mut dyn Read| -> std::io::Result<usize> {
        let mut b = [0; 4];
        r.read_exact(&mut b)?;
        Ok(u32::from_le_bytes(b) as usize)
    };
    loop {
        let n = size(&mut archive)?;
        if n == 0 {
            break;
        }
        let mut name = vec![0; n];
        archive.read_exact(&mut name)?;
        let path = dir.path().join(String::from_utf8_lossy(&name).as_ref());
        std::fs::create_dir_all(path.parent().unwrap())?;
        let length = size(&mut archive)?;
        let mut out = std::fs::File::create(path)?;
        std::io::copy(&mut archive.by_ref().take(length as u64), &mut out)?;
        out.flush()?;
    }
    Ok(dir)
}

const SLOT: usize = 4096 * 2304 * 4;
const SIZE: usize = 64 + SLOT * 2;
struct Frames {
    address: usize,
    mapped: bool,
    width: AtomicU32,
    height: AtomicU32,
    pitch: AtomicU32,
    serial: AtomicU32,
}
impl Drop for Frames {
    fn drop(&mut self) {
        if self.mapped {
            unsafe {
                let _ = UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS {
                    Value: self.address as Ptr,
                });
            }
        }
    }
}
impl Frames {
    fn new(address: usize, mapped: bool) -> Box<Self> {
        Box::new(Self {
            address,
            mapped,
            width: 0.into(),
            height: 0.into(),
            pitch: 0.into(),
            serial: AtomicU32::new(0),
        })
    }
}
fn mapping(window: tauri::WebviewWindow, id: String) -> Result<Box<Frames>> {
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .with_webview(move |web| {
            let create = || -> windows::core::Result<Box<Frames>> {
                unsafe {
                    let env: ICoreWebView2Environment12 = web.environment().cast()?;
                    let core: ICoreWebView2_17 = web.controller().CoreWebView2()?.cast()?;
                    let buf = env.CreateSharedBuffer(SIZE as u64)?;
                    let mut handle = HANDLE::default();
                    buf.FileMappingHandle(&mut handle)?;
                    let view = MapViewOfFile(handle, FILE_MAP_WRITE, 0, 0, SIZE);
                    if view.Value.is_null() {
                        return Err(windows::core::Error::from_thread());
                    }
                    let frames = Frames::new(view.Value as usize, true);
                    core.PostSharedBufferToScript(
                        &buf,
                        COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
                        &HSTRING::from(json!({"lumora":id}).to_string()),
                    )?;
                    Ok(frames)
                }
            };
            let _ = tx.send(create().ok());
        })
        .map_err(|_| "WebView unavailable")?;
    rx.recv_timeout(std::time::Duration::from_secs(5))
        .ok()
        .flatten()
        .ok_or("Video surface unavailable".into())
}

// LibVLC negotiates one writable picture at a time. Never expose a partial
// frame as current. Leave the other slot available to the compositor.
unsafe extern "C" fn format(
    opaque: *mut Ptr,
    chroma: *mut c_char,
    w: *mut u32,
    h: *mut u32,
    pitch: *mut u32,
    lines: *mut u32,
) -> u32 {
    unsafe {
        let f = &*(*opaque as *const Frames);
        if *w == 0 || *h == 0 {
            return 0;
        }
        let scale = (4096.0 / (*w as f64)).min(2304. / (*h as f64)).min(1.);
        *w = ((*w as f64 * scale) as u32).max(1);
        *h = ((*h as f64 * scale) as u32).max(1);
        *pitch = (*w * 4).next_multiple_of(32);
        *lines = (*h).next_multiple_of(32);
        std::ptr::copy_nonoverlapping(b"RV32".as_ptr(), chroma.cast(), 4);
        f.width.store(*w, Ordering::Relaxed);
        f.height.store(*h, Ordering::Relaxed);
        f.pitch.store(*pitch, Ordering::Relaxed);
        1
    }
}
unsafe extern "C" fn lock(opaque: Ptr, planes: *mut Ptr) -> Ptr {
    unsafe {
        let f = &*(opaque as *const Frames);
        let offset = 64 + SLOT * (f.serial.load(Ordering::Acquire) as usize % 2);
        *planes = (f.address + offset) as Ptr;
        *planes
    }
}
unsafe extern "C" fn display(opaque: Ptr, picture: Ptr) {
    unsafe {
        let f = &*(opaque as *const Frames);
        let head = f.address as *mut u32;
        head.add(1).write(f.width.load(Ordering::Relaxed));
        head.add(2).write(f.height.load(Ordering::Relaxed));
        head.add(3).write(f.pitch.load(Ordering::Relaxed));
        head.add(4).write((picture as usize - f.address) as u32);
        let n = f.serial.fetch_add(1, Ordering::AcqRel).wrapping_add(1);
        AtomicU32::from_ptr(head).store(n, Ordering::Release);
    }
}

struct Player {
    api: Arc<Api>,
    core: usize,
    player: usize,
    frames: Box<Frames>,
    id: String,
    requested_audio: Option<u64>,
    audio_attempts: u8,
}
impl Drop for Player {
    fn drop(&mut self) {
        unsafe {
            (self.api.media_player_stop)(self.player as Ptr);
            (self.api.media_player_release)(self.player as Ptr);
            (self.api.release)(self.core as Ptr);
        }
    }
}
static DLL: Mutex<Option<Arc<Api>>> = Mutex::new(None);
// The outgoing song and the next song can overlap during a crossfade.
static MUSIC: LazyLock<Mutex<HashMap<String, Player>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
pub fn shutdown() {
    if let Ok(mut decks) = MUSIC.lock() {
        decks.clear();
    }
    if let Ok(mut slot) = CURRENT.lock() {
        slot.take();
    }
    if let Ok(mut dll) = DLL.lock() {
        dll.take();
    }
}
impl Player {
    fn open(id: String, args: &Value, frames: Box<Frames>) -> Result<Self> {
        unsafe {
            let api = {
                let mut slot = DLL.lock().map_err(|_| "LibVLC unavailable")?;
                if slot.is_none() {
                    *slot = Api::load().map(Arc::new);
                }
                slot.clone().ok_or("LibVLC unavailable")?
            };
            let url = CString::new(args["url"].as_str().ok_or("Missing video")?)
                .map_err(|_| "Invalid video")?;
            let mut options = vec![
                c"--ignore-config",
                c"--no-plugins-cache",
                c"--no-video-title-show",
                c"--no-spu",
                c"--no-sub-autodetect-file",
                c"--no-osd",
                c"--vout=vmem",
                c"--quiet",
            ];
            let dialogue = args["dialogue"] == true;
            let night = args["night"] == true;
            let music = args["music"] == true;
            if music {
                options.extend([c"--no-video", c"--no-spdif", c"--no-equalizer-vlcfreqs"]);
            }
            if dialogue || night {
                options.push(c"--no-spdif");
            }
            if night {
                options.extend([
                    c"--compressor-threshold=-24",
                    c"--compressor-ratio=5",
                    c"--compressor-attack=5",
                    c"--compressor-release=280",
                    c"--compressor-makeup-gain=5",
                ]);
            }
            #[cfg(test)]
            let file = args["capture"]
                .as_str()
                .map(|path| CString::new(format!("--audiofile-file={path}")).unwrap());
            #[cfg(test)]
            if let Some(path) = &file {
                options.extend([c"--aout=afile", c"--audiofile-format=s16", path.as_c_str()]);
            } else {
                options.push(c"--aout=dummy");
            }
            let argv = options.iter().map(|s| s.as_ptr()).collect::<Vec<_>>();
            let core = (api.new)(argv.len() as i32, argv.as_ptr());
            if core.is_null() {
                return Err("Cannot initialize LibVLC".into());
            }
            let media = (api.media_new_location)(core, url.as_ptr());
            if media.is_null() {
                (api.release)(core);
                return Err("Invalid media".into());
            }
            let add = |s: String| (api.media_add_option)(media, CString::new(s).unwrap().as_ptr());
            add(format!(
                ":start-time={}",
                args["seconds"].as_f64().unwrap_or_default()
            ));
            if let Some(track) = args["track"].as_u64() {
                add(format!(":audio-track={track}"))
            }
            let p = (api.media_player_new_from_media)(media);
            (api.media_release)(media);
            if p.is_null() {
                (api.release)(core);
                return Err("Cannot create player".into());
            }
            if !music {
                (api.video_set_callbacks)(
                    p,
                    lock,
                    std::ptr::null_mut(),
                    display,
                    (&*frames as *const Frames).cast_mut().cast(),
                );
                (api.video_set_format_callbacks)(p, format, std::ptr::null_mut());
            }
            let mut this = Self {
                api: api.clone(),
                core: core as usize,
                player: p as usize,
                frames,
                requested_audio: args["track"].as_u64(),
                audio_attempts: 0,
                id,
            };
            // LibVLC 3 initializes an empty filter list on each player. Core
            // startup flags alone never activate the filters on that player.
            if dialogue {
                let eq = (api.audio_equalizer_new)();
                if eq.is_null() {
                    return Err("Cannot allocate dialogue equalizer".into());
                }
                let bands = [-7., -6., -4., 0., 3., 6., 5., 2., 0., 0.];
                let ok = (api.audio_equalizer_set_preamp)(eq, 6.) == 0
                    && bands.into_iter().enumerate().all(|(i, db)| {
                        (api.audio_equalizer_set_amp_at_index)(eq, db, i as u32) == 0
                    })
                    && (api.media_player_set_equalizer)(p, eq) == 0;
                (api.audio_equalizer_release)(eq);
                if !ok {
                    return Err("Cannot enable dialogue equalizer".into());
                }
            }
            if night {
                // Pinned Windows x64 VLC 3.0.24 core ABI. Its public EQ setter
                // replaces the entire chain, so set the complete list last.
                type SetChecked = unsafe extern "C" fn(Ptr, *const c_char, i32, VlcValue) -> i32;
                #[repr(C)]
                union VlcValue {
                    string: *const c_char,
                    integer: i64,
                }
                const VLC_VAR_STRING: i32 = 0x40;
                let set = api
                    ._core
                    .get::<SetChecked>(b"var_SetChecked")
                    .map_err(|_| "Missing VLC filter API")?;
                let chain = if dialogue {
                    c"equalizer:compressor"
                } else {
                    c"compressor"
                };
                if set(
                    p,
                    c"audio-filter".as_ptr(),
                    VLC_VAR_STRING,
                    VlcValue {
                        string: chain.as_ptr(),
                    },
                ) != 0
                {
                    return Err("Cannot enable night compression".into());
                }
                // VLC pre-creates the output before we set the player variables.
                // Recreate it so it inherits the compressor, then select the sink.
                let module = if cfg!(test) {
                    if args["capture"].is_string() {
                        c"afile"
                    } else {
                        c"dummy"
                    }
                } else {
                    c"mmdevice"
                };
                if (api.audio_output_set)(p, module.as_ptr()) != 0 {
                    return Err("Cannot initialize filtered audio output".into());
                }
            }
            if let Some(name) = args["output"].as_str().filter(|s| !s.is_empty()) {
                this.set_output(name);
            }
            this.update("settings", args);
            if music {
                this.equalize(args);
            }
            if (api.media_player_play)(p) < 0 {
                return Err("Cannot start video".into());
            }
            if args["paused"] == true {
                (api.audio_set_volume)(p, 0);
            }
            Ok(this)
        }
    }
    fn equalize(&self, args: &Value) {
        let Some(bands) = args["bands"].as_array().filter(|b| b.len() == 10) else {
            return;
        };
        unsafe {
            let eq = (self.api.audio_equalizer_new)();
            if eq.is_null() {
                return;
            }
            let db = |v: &Value| v.as_f64().unwrap_or_default().clamp(-20., 20.) as f32;
            (self.api.audio_equalizer_set_preamp)(eq, db(&args["preamp"]));
            for (i, band) in bands.iter().enumerate() {
                (self.api.audio_equalizer_set_amp_at_index)(eq, db(band), i as u32);
            }
            (self.api.media_player_set_equalizer)(self.player as Ptr, eq);
            (self.api.audio_equalizer_release)(eq);
        }
    }
    // WebView2 hashes device IDs per origin. Match the Windows friendly
    // name against VLC's own endpoints and only pass VLC-provided IDs.
    fn set_output(&self, name: &str) {
        unsafe {
            let p = self.player as Ptr;
            let head = (self.api.audio_output_device_enum)(p);
            let mut item = head;
            let mut id = c"".as_ptr();
            while !item.is_null() && !name.is_empty() {
                let d = &*item;
                if !d.description.is_null()
                    && !d.device.is_null()
                    && CStr::from_ptr(d.description).to_bytes() == name.as_bytes()
                {
                    id = d.device;
                    break;
                }
                item = d.next;
            }
            (self.api.audio_output_device_set)(p, std::ptr::null(), id);
            (self.api.audio_output_device_list_release)(head);
        }
    }

    fn audio_ready(&mut self) -> bool {
        let Some(mut ordinal) = self.requested_audio else {
            return true;
        };
        let p = self.player as Ptr;
        // VLC exposes stream IDs, not Jellyfin indices. Skip the Disable entry.
        unsafe {
            let head = (self.api.audio_get_track_description)(p);
            let mut node = head;
            let mut target = None;
            while !node.is_null() {
                if (*node).id >= 0 {
                    if ordinal == 0 {
                        target = Some((*node).id);
                        break;
                    }
                    ordinal -= 1;
                }
                node = (*node).next;
            }
            if !head.is_null() {
                (self.api.track_description_list_release)(head)
            }
            if let Some(id) = target {
                if (self.api.audio_get_track)(p) == id {
                    self.requested_audio = None;
                    return true;
                }
                if self.audio_attempts % 4 == 0 {
                    (self.api.audio_set_track)(p, id);
                }
            }
        }
        self.audio_attempts = self.audio_attempts.saturating_add(1);
        false
    }
    fn update(&mut self, action: &str, args: &Value) -> Value {
        unsafe {
            let api = &self.api;
            let p = self.player as Ptr;
            match action {
                "equalize" => self.equalize(args),
                "output" => self.set_output(args["output"].as_str().unwrap_or_default()),
                "pause" => (api.media_player_set_pause)(p, 1),
                "play" => (api.media_player_set_pause)(p, 0),
                "seek" => (api.media_player_set_time)(
                    p,
                    (args["seconds"].as_f64().unwrap_or_default() * 1000.) as i64,
                ),
                "settings" => {
                    (api.audio_set_volume)(
                        p,
                        args["volume"].as_i64().unwrap_or(100).clamp(0, 100) as i32,
                    );
                    if let Some(ms) = args["audioDelay"].as_i64() {
                        (api.audio_set_delay)(p, ms.clamp(-1000, 1000) * 1000);
                    }
                    (api.media_player_set_rate)(p, args["rate"].as_f64().unwrap_or(1.) as f32);
                }
                _ => (),
            }
            let state = (api.media_player_get_state)(p);
            let time = (api.media_player_get_time)(p).max(0);
            let duration = (api.media_player_get_length)(p).max(0);
            let video = self.frames.serial.load(Ordering::Acquire) > 0 && self.audio_ready();
            json!({
                "state": if self.audio_attempts >= 15 { 7 } else { state },
                "time": time as f64 / 1000.,
                "duration": duration as f64 / 1000.,
                "video": video
            })
        }
    }
}

static CURRENT: Mutex<Option<Player>> = Mutex::new(None);
pub fn command(window: tauri::WebviewWindow, args: Value) -> Result<Value> {
    let id = args["id"].as_str().ok_or("Missing session")?.to_owned();
    let action = args["action"].as_str().ok_or("Missing action")?;
    if args["music"] == true {
        let mut decks = MUSIC.lock().map_err(|_| "Music unavailable")?;
        match action {
            "open" => {
                decks.remove(&id);
                if decks.len() >= 3 {
                    return Err("Too many active music players".into());
                }
                let player = Player::open(id.clone(), &args, Frames::new(0, false))?;
                decks.insert(id, player);
            }
            "stop" => {
                decks.remove(&id);
            }
            _ => {
                return Ok(decks
                    .get_mut(&id)
                    .ok_or("Stale song")?
                    .update(action, &args));
            }
        }
        return Ok(Value::Null);
    }
    let mut slot = CURRENT.lock().map_err(|_| "Unavailable")?;
    if action == "open" {
        slot.take();
        let frames = mapping(window, id.clone())?;
        *slot = Some(Player::open(id, &args, frames)?);
        return Ok(Value::Null);
    }
    let player = slot
        .as_mut()
        .filter(|p| p.id == id)
        .ok_or("Stale session")?;
    if action == "stop" {
        slot.take();
        return Ok(Value::Null);
    }
    Ok(player.update(action, &args))
}

#[test]
fn vlc_decodes_sample() {
    let mut buf = vec![0u8; SIZE + 64];
    let address = (buf.as_mut_ptr() as usize).next_multiple_of(64);
    let path = std::env::current_dir()
        .unwrap()
        .parent()
        .unwrap()
        .join("public/art/preview0.mp4");
    let url = reqwest::Url::from_file_path(path).unwrap();
    let mut p = Player::open(
        "test".into(),
        &json!({"url":url.as_str(),"seconds":3,"dialogue":true,"night":true}),
        Frames::new(address, false),
    )
    .unwrap();
    for _ in 0..100 {
        std::thread::sleep(std::time::Duration::from_millis(100));
        let s = p.update("status", &Value::Null);
        if s["video"] == true && s["time"].as_f64().unwrap() > 3.3 {
            p.update("pause", &Value::Null);
            assert!(s["duration"].as_f64().unwrap() > 14.);
            drop(p);
            shutdown();
            return;
        }
    }
    panic!("No decoded frame {:?}", p.update("status", &Value::Null))
}

#[test]
fn sound_changes_decoded_pcm() {
    // Capture the same production player at its output, without playing
    // through the user's speakers. Compare steady-state levels in dBFS.
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("input.wav");
    let mut wav = std::fs::File::create(&input).unwrap();
    let size = 38400u32 * 3 * 4;
    wav.write_all(b"RIFF").unwrap();
    wav.write_all(&(36 + size).to_le_bytes()).unwrap();
    wav.write_all(b"WAVEfmt ").unwrap();
    for field in [16u32, 0x20001, 48000, 192000, 0x100004] {
        wav.write_all(&field.to_le_bytes()).unwrap();
    }
    wav.write_all(b"data").unwrap();
    wav.write_all(&size.to_le_bytes()).unwrap();
    let mut samples = Vec::new();
    for (hz, level) in [(100., 0.03), (2000., 0.03), (2000., 0.56)] {
        for n in 0..38400 {
            let v =
                (32767. * level * (std::f64::consts::TAU * hz * n as f64 / 48000.).sin()) as i16;
            for _ in 0..2 {
                samples.extend(v.to_le_bytes());
            }
        }
    }
    wav.write_all(&samples).unwrap();
    drop(wav);
    let url = reqwest::Url::from_file_path(input).unwrap();
    let mut buf = vec![0u8; SIZE + 64];
    let address = (buf.as_mut_ptr() as usize).next_multiple_of(64);
    for (dialogue, night) in [(false, false), (true, false), (false, true), (true, true)] {
        let path = dir.path().join(format!("{dialogue}-{night}.wav"));
        let mut player = Player::open(
            "audio".into(),
            &json!({
                "url":url.as_str(),"capture":path,"dialogue":dialogue,"night":night
            }),
            Frames::new(address, false),
        )
        .unwrap();
        for _ in 0..200 {
            if player.update("status", &Value::Null)["state"] == 6 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        drop(player);
        let data = std::fs::read(path).unwrap();
        assert_eq!(&data[36..40], b"data");
        let [bass, voice, loud] = [0, 1, 2].map(|i| {
            let start = 44 + 4 * (38400 * i + 24000);
            let power = data[start..start + 48000]
                .chunks_exact(4)
                .map(|p| (i16::from_le_bytes([p[0], p[1]]) as f64 / 32768.).powi(2))
                .sum::<f64>()
                / 12000.;
            10. * power.log10()
        });
        eprintln!(
            "dialogue={dialogue} night={night} bass={bass:.1} voice={voice:.1} loud={loud:.1}"
        );
        assert!(if dialogue {
            voice - bass > 6.
        } else {
            (voice - bass).abs() < 1.
        });
        assert!(if night {
            loud - voice < 17. && voice > -30. && loud < -12.
        } else {
            loud - voice > 23.
        });
    }
}

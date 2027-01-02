#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod startup;
mod launch;
use launch::{BrowserFallback,Event};
#[cfg(feature="isolated-preview")]
mod preview;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream,SocketAddr};
use std::time::{Duration,Instant};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

fn port() -> u16 { std::env::var("TOOLBOX_PORT").ok().and_then(|v|v.parse::<u16>().ok()).filter(|p|*p>=1024 && *p<65535).unwrap_or(18765) }
fn url() -> String { format!("http://127.0.0.1:{}",port()) }
fn health() -> bool {
    let addr=SocketAddr::from(([127,0,0,1],port()));
    let Ok(mut stream)=TcpStream::connect_timeout(&addr,Duration::from_millis(350)) else {return false};
    let _=stream.set_read_timeout(Some(Duration::from_millis(600)));
    let _=stream.set_write_timeout(Some(Duration::from_millis(600)));
    if write!(stream,"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",port()).is_err(){return false}
    let mut bytes=Vec::new();let _=stream.take(32768).read_to_end(&mut bytes);
    let text=String::from_utf8_lossy(&bytes);
    text.starts_with("HTTP/1.1 200") && text.contains("\"app\":\"bilibili-live-toolbox\"") && text.contains("\"ready\":true")
}
#[cfg(windows)]
mod single {
    use std::ffi::c_void;
    type Handle=*mut c_void;
    const EVENT_MODIFY_STATE:u32=0x0002;
    const SYNCHRONIZE:u32=0x00100000;
    const SW_SHOW:i32=5;
    const SW_RESTORE:i32=9;
    #[link(name="kernel32")] extern "system" {
        fn CreateMutexW(attrs:Handle,owner:i32,name:*const u16)->Handle;
        fn GetLastError()->u32;
        fn CloseHandle(handle:Handle)->i32;
        fn CreateEventW(attrs:Handle,manual:i32,initial:i32,name:*const u16)->Handle;
        fn OpenEventW(access:u32,inherit:i32,name:*const u16)->Handle;
        fn SetEvent(event:Handle)->i32;
        fn WaitForSingleObject(handle:Handle,millis:u32)->u32;
    }
    #[link(name="user32")] extern "system" {
        fn FindWindowW(class:*const u16,title:*const u16)->Handle;
        fn ShowWindowAsync(hwnd:Handle,cmd:i32)->i32;
        fn SetForegroundWindow(hwnd:Handle)->i32;
        fn IsWindowVisible(hwnd:Handle)->i32;
        fn GetWindowThreadProcessId(hwnd:Handle,pid:*mut u32)->u32;
        fn AllowSetForegroundWindow(pid:u32)->i32;
    }
    fn wide(s:&str)->Vec<u16>{s.encode_utf16().chain(Some(0)).collect()}
    fn event_name()->Vec<u16>{wide("Local\\BilibiliLiveToolbox.Activate")}
    pub struct Lock{mutex:Handle,event:Handle}
    impl Drop for Lock{fn drop(&mut self){unsafe{
        if !self.event.is_null(){CloseHandle(self.event);}
        CloseHandle(self.mutex);
    }}}
    pub fn acquire()->Option<Lock>{
        unsafe {
            let mutex=CreateMutexW(std::ptr::null_mut(),0,wide("Local\\BilibiliLiveToolbox.Singleton").as_ptr());
            if mutex.is_null(){return None}
            if GetLastError()==183 {CloseHandle(mutex);return None}
            // An auto-reset event survives early second launches until the
            // primary instance finishes constructing its (possibly hidden) window.
            let event=CreateEventW(std::ptr::null_mut(),0,0,event_name().as_ptr());
            Some(Lock{mutex,event})
        }
    }
    pub fn listen(app:tauri::AppHandle){
        std::thread::spawn(move||unsafe{
            let event=OpenEventW(SYNCHRONIZE,0,event_name().as_ptr());
            if event.is_null(){return}
            while WaitForSingleObject(event,u32::MAX)==0{
                let owner=app.clone();
                if app.run_on_main_thread(move||{
                    super::show_window(&owner);
                    super::dispatch_pending_focus(&owner);
                }).is_err(){break}
            }
            CloseHandle(event);
        });
    }
    pub fn activate()->bool{
        let title=wide("B 站直播工具箱");
        let mut signaled=false;
        for _ in 0..30 {
            unsafe{
                // FindWindowW enumerates top-level windows whether visible or hidden.
                let h=FindWindowW(std::ptr::null(),title.as_ptr());
                if !h.is_null(){
                    let mut pid=0;GetWindowThreadProcessId(h,&mut pid);
                    if pid!=0{AllowSetForegroundWindow(pid);}
                    ShowWindowAsync(h,SW_SHOW);
                    ShowWindowAsync(h,SW_RESTORE);
                    SetForegroundWindow(h);
                }
                if !signaled{
                    let event=OpenEventW(EVENT_MODIFY_STATE,0,event_name().as_ptr());
                    if !event.is_null(){signaled=SetEvent(event)!=0;CloseHandle(event);}
                }
                if !h.is_null()&&IsWindowVisible(h)!=0{return true}
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        // The event will wake the primary once its WebView finishes starting.
        signaled
    }
}
#[cfg(windows)]
mod titlebar {
    use std::ffi::c_void;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime};
    type Hwnd = *mut c_void;
    const DWMWA_USE_IMMERSIVE_DARK_MODE_OLD: u32 = 19;
    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_CAPTION_COLOR: u32 = 35;
    const DWMWA_TEXT_COLOR: u32 = 36;
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(hwnd: Hwnd, attr: u32, value: *const c_void, size: u32) -> i32;
    }
    fn hex_to_colorref(hex: &str) -> Option<u32> {
        let s = hex.trim().strip_prefix('#')?;
        if s.len() != 6 { return None; }
        let r = u32::from_str_radix(&s[0..2], 16).ok()?;
        let g = u32::from_str_radix(&s[2..4], 16).ok()?;
        let b = u32::from_str_radix(&s[4..6], 16).ok()?;
        Some((b << 16) | (g << 8) | r)
    }
    pub fn apply(window: &tauri::WebviewWindow, dark: bool, bg_hex: &str, text_hex: &str, border_hex: &str) {
        let Ok(raw) = window.hwnd() else { return; };
        let hwnd = raw.0 as Hwnd;
        let dark_val: i32 = if dark { 1 } else { 0 };
        unsafe {
            let _ = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, &dark_val as *const _ as *const c_void, 4);
            let _ = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE_OLD, &dark_val as *const _ as *const c_void, 4);
            if let Some(c) = hex_to_colorref(bg_hex) {
                let _ = DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, &c as *const _ as *const c_void, 4);
            }
            if let Some(c) = hex_to_colorref(text_hex) {
                let _ = DwmSetWindowAttribute(hwnd, DWMWA_TEXT_COLOR, &c as *const _ as *const c_void, 4);
            }
            if let Some(c) = hex_to_colorref(border_hex) {
                let _ = DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &c as *const _ as *const c_void, 4);
            }
        }
    }
    pub fn apply_splash(window: &tauri::WebviewWindow) {
        apply(window, true, "#0b0e16", "#f1f4fa", "#1e2638");
    }
    fn theme_file() -> Option<PathBuf> {
        let root = std::env::var_os("TOOLBOX_DATA_DIR").map(PathBuf::from).or_else(|| {
            std::env::var_os("LOCALAPPDATA").or_else(|| std::env::var_os("USERPROFILE")).map(|p| PathBuf::from(p).join("BilibiliLiveToolbox"))
        })?;
        Some(root.join("ui-theme.json"))
    }
    fn b64_encode(input: &[u8]) -> String {
        const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
        for chunk in input.chunks(3) {
            let b0 = chunk[0] as u32;
            let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
            let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
            let n = (b0 << 16) | (b1 << 8) | b2;
            out.push(TABLE[((n >> 18) & 63) as usize] as char);
            out.push(TABLE[((n >> 12) & 63) as usize] as char);
            out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
            out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
        }
        out
    }
    pub fn custom_splash_script() -> Option<String> {
        let root = theme_file()?.parent()?.to_path_buf();
        let meta_raw = std::fs::read_to_string(root.join("custom-splash.json")).ok()?;
        let meta: serde_json::Value = serde_json::from_str(&meta_raw).ok()?;
        let mime = meta.get("mime").and_then(|v| v.as_str())?;
        if !matches!(mime, "image/png" | "image/jpeg" | "image/webp") { return None; }
        let bytes = std::fs::read(root.join("custom-splash.bin")).ok()?;
        if bytes.is_empty() || bytes.len() > 10 * 1024 * 1024 { return None; }
        let data_url = format!("data:{};base64,{}", mime, b64_encode(&bytes));
        let json_url = serde_json::to_string(&data_url).ok()?;
        Some(format!(
            "(() => {{ if (location.protocol === 'tauri:' || location.hostname === 'tauri.localhost') {{ const u = {json_url}; const set = () => {{ const img = document.getElementById('splash-art'); if (img) img.src = u; }}; if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', set, {{ once: true }}); else set(); }} }})();"
        ))
    }
    pub fn apply_saved(window: &tauri::WebviewWindow) {
        let Some(path) = theme_file() else { return; };
        let Ok(raw) = std::fs::read_to_string(&path) else { return; };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else { return; };
        let dark = val.get("dark").and_then(|v| v.as_bool()).unwrap_or(true);
        let bg = val.get("bg").and_then(|v| v.as_str()).unwrap_or(if dark { "#0b0e16" } else { "#f4f6fb" });
        let text = val.get("text").and_then(|v| v.as_str()).unwrap_or(if dark { "#f1f4fa" } else { "#171a24" });
        let border = val.get("border").and_then(|v| v.as_str()).unwrap_or(if dark { "#1e2638" } else { "#d8e0ee" });
        apply(window, dark, bg, text, border);
    }
    pub fn watch(window: tauri::WebviewWindow) {
        let Some(path) = theme_file() else { return; };
        std::thread::spawn(move || {
            let mut last_mtime: Option<SystemTime> = None;
            let mut last_raw = String::new();
            loop {
                std::thread::sleep(Duration::from_millis(250));
                let mtime = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
                if mtime.is_none() || mtime == last_mtime { continue; }
                last_mtime = mtime;
                let Ok(raw) = std::fs::read_to_string(&path) else { continue; };
                if raw == last_raw { continue; }
                last_raw = raw;
                let w = window.clone();
                let w2 = window.clone();
                if w.run_on_main_thread(move || apply_saved(&w2)).is_err() { break; }
            }
        });
    }
}
#[derive(Default)]
struct Sidecar {
    child: Option<Child>,
    closing: bool,
}
type Backend = Arc<Mutex<Sidecar>>;
enum Notice { Progress(String), Ready, Failed(String) }

fn fallback(gate: &BrowserFallback, event: Event) {
    if gate.update(event) && health() { browser(); }
}

fn browser() {
    #[cfg(windows)]
    {
        let _ = Command::new("explorer.exe").arg(url()).spawn();
    }
}

fn data_dir() -> Option<PathBuf> {
    std::env::var_os("TOOLBOX_DATA_DIR").map(PathBuf::from).or_else(|| {
        std::env::var_os("LOCALAPPDATA")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(|p| PathBuf::from(p).join("BilibiliLiveToolbox"))
    })
}

fn sanitize_room_digits(raw: &str) -> Option<String> {
    let mut s = raw.trim();
    for prefix in ["bltbox://room/", "BLTBOX://ROOM/", "bltbox://ROOM/", "BLTBOX://room/"] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest;
            break;
        }
    }
    let s = s.trim_matches('/');
    if s.is_empty() || s.len() > 18 || s.starts_with('0') || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(s.to_owned())
}

fn sanitize_scene_id(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 100 { return None; }
    if !s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-')) {
        return None;
    }
    Some(s.to_owned())
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h1 = (bytes[i + 1] as char).to_digit(16);
            let h2 = (bytes[i + 2] as char).to_digit(16);
            if let (Some(a), Some(b)) = (h1, h2) {
                out.push(((a << 4) | b) as u8);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query_pairs(query: &str) -> Vec<(String, String)> {
    query
        .split('&')
        .filter(|s| !s.is_empty())
        .map(|pair| {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            (percent_decode(k), percent_decode(v))
        })
        .collect()
}

fn parse_bltbox_url(raw: &str) -> Option<serde_json::Value> {
    let s = raw.trim();
    let lower = s.to_ascii_lowercase();
    if !lower.starts_with("bltbox://") { return None; }
    let rest = &s[9..];
    let (path_part, query_part) = rest.split_once('?').unwrap_or((rest, ""));
    let query = parse_query_pairs(query_part);
    let get_q = |key: &str| query.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str());
    let mut segs = path_part.split('/').filter(|x| !x.is_empty());
    let kind = segs.next()?.to_ascii_lowercase();
    match kind.as_str() {
        "room" => {
            let room = sanitize_room_digits(segs.next()?)?;
            Some(serde_json::json!({ "kind": "room", "room": room }))
        }
        "viewer" => {
            let uid = sanitize_room_digits(segs.next()?)?;
            let scope = if get_q("scope") == Some("room") { "room" } else { "all" };
            let room = get_q("room").and_then(sanitize_room_digits).unwrap_or_default();
            Some(serde_json::json!({ "kind": "viewer", "uid": uid, "scope": scope, "room": room }))
        }
        "scene" => {
            let room = sanitize_room_digits(segs.next()?)?;
            let scene_raw = percent_decode(segs.next()?);
            let scene_id = sanitize_scene_id(&scene_raw)?;
            let at = get_q("at").and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
            Some(serde_json::json!({ "kind": "scene", "room": room, "sceneId": scene_id, "at": at }))
        }
        "search" => {
            let q = get_q("q").map(|v| v.trim()).filter(|v| !v.is_empty())?;
            let q_trimmed: String = q.chars().take(200).collect();
            let room = get_q("room").and_then(sanitize_room_digits).unwrap_or_default();
            Some(serde_json::json!({ "kind": "search", "q": q_trimmed, "room": room }))
        }
        _ => None,
    }
}

fn extract_focus_room_from_args() -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    for i in 1..args.len() {
        if args[i] == "--activate-room" {
            if let Some(next) = args.get(i + 1) {
                if let Some(room) = sanitize_room_digits(next) {
                    return Some(room);
                }
            }
        } else if args[i].to_ascii_lowercase().starts_with("bltbox://room/") {
            if let Some(room) = sanitize_room_digits(&args[i]) {
                return Some(room);
            }
        }
    }
    None
}

fn extract_deep_link_from_args() -> Option<serde_json::Value> {
    let args: Vec<String> = std::env::args().collect();
    for i in 1..args.len() {
        if args[i].to_ascii_lowercase().starts_with("bltbox://") {
            if let Some(val) = parse_bltbox_url(&args[i]) {
                return Some(val);
            }
        }
    }
    extract_focus_room_from_args().map(|room| serde_json::json!({ "kind": "room", "room": room }))
}

fn write_pending_focus_payload(mut payload: serde_json::Value) {
    let Some(dir) = data_dir() else { return; };
    let _ = std::fs::create_dir_all(&dir);
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("ts".to_owned(), serde_json::json!(ts));
    }
    let target = dir.join("pending-focus.json");
    let stage = dir.join(format!("pending-focus.{}.tmp", std::process::id()));
    if std::fs::write(&stage, payload.to_string()).is_ok() {
        if std::fs::rename(&stage, &target).is_err() {
            let _ = std::fs::remove_file(&stage);
        }
    }
}

fn consume_pending_focus() -> Option<serde_json::Value> {
    let path = data_dir()?.join("pending-focus.json");
    let raw = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let ts = val.get("ts").and_then(|v| v.as_u64()).unwrap_or(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    if ts > 0 && now.saturating_sub(ts) > 60_000 {
        return None;
    }
    let kind = val.get("kind").and_then(|v| v.as_str()).unwrap_or("room");
    match kind {
        "room" => {
            let room = val.get("room").and_then(|v| v.as_str()).and_then(sanitize_room_digits)?;
            Some(serde_json::json!({ "kind": "room", "room": room, "ts": ts }))
        }
        "viewer" => {
            let uid = val.get("uid").and_then(|v| v.as_str()).and_then(sanitize_room_digits)?;
            let scope = if val.get("scope").and_then(|v| v.as_str()) == Some("room") { "room" } else { "all" };
            let room = val.get("room").and_then(|v| v.as_str()).and_then(sanitize_room_digits).unwrap_or_default();
            Some(serde_json::json!({ "kind": "viewer", "uid": uid, "scope": scope, "room": room, "ts": ts }))
        }
        "scene" => {
            let room = val.get("room").and_then(|v| v.as_str()).and_then(sanitize_room_digits)?;
            let scene_id = val.get("sceneId").and_then(|v| v.as_str()).and_then(sanitize_scene_id)?;
            let at = val.get("at").and_then(|v| v.as_u64()).unwrap_or(0);
            Some(serde_json::json!({ "kind": "scene", "room": room, "sceneId": scene_id, "at": at, "ts": ts }))
        }
        "search" => {
            let q = val.get("q").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty())?;
            let q_trimmed: String = q.chars().take(200).collect();
            let room = val.get("room").and_then(|v| v.as_str()).and_then(sanitize_room_digits).unwrap_or_default();
            Some(serde_json::json!({ "kind": "search", "q": q_trimmed, "room": room, "ts": ts }))
        }
        _ => None,
    }
}

fn dispatch_pending_focus(app: &tauri::AppHandle) {
    let Some(payload) = consume_pending_focus() else { return; };
    if let Some(window) = app.get_webview_window("main") {
        let json = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_owned());
        let room_fallback = payload.get("room").and_then(|v| v.as_str()).unwrap_or("");
        let room_json = serde_json::to_string(room_fallback).unwrap_or_else(|_| "\"\"".to_owned());
        let _ = window.eval(format!(
            "if(window.__bltDeepLink){{window.__bltDeepLink({json});}}else if(window.__bltFocusRoom){{window.__bltFocusRoom({room_json});}}"
        ));
    }
}

fn read_close_action() -> String {
    let Some(path) = data_dir().map(|d| d.join("desktop-prefs.json")) else { return "tray".to_owned(); };
    let Ok(raw) = std::fs::read_to_string(path) else { return "tray".to_owned(); };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else { return "tray".to_owned(); };
    if val.get("closeAction").and_then(|v| v.as_str()) == Some("exit") { "exit".to_owned() } else { "tray".to_owned() }
}

mod winstate {
    use super::data_dir;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    static LAST_SAVE_MS: AtomicU64 = AtomicU64::new(0);

    fn now_ms() -> u64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
    }

    fn state_path() -> Option<std::path::PathBuf> {
        Some(data_dir()?.join("window-state.json"))
    }

    pub fn restore(window: &tauri::WebviewWindow) {
        if cfg!(feature = "isolated-preview") { return; }
        let Some(path) = state_path() else { return; };
        let Ok(raw) = std::fs::read_to_string(path) else { return; };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else { return; };
        let w = val.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
        let h = val.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
        let x = val.get("x").and_then(|v| v.as_i64()).map(|v| v as i32);
        let y = val.get("y").and_then(|v| v.as_i64()).map(|v| v as i32);
        let maximized = val.get("maximized").and_then(|v| v.as_bool()).unwrap_or(false);

        if (780..=7680).contains(&w) && (600..=4320).contains(&h) {
            let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(w, h)));
        }
        if let (Some(px), Some(py)) = (x, y) {
            let ww = w.max(780) as i32;
            let hh = h.max(600) as i32;
            let visible_on_monitor = window.available_monitors().ok().map(|mons| {
                mons.iter().any(|m| {
                    let mp = m.position();
                    let ms = m.size();
                    let mx1 = mp.x;
                    let my1 = mp.y;
                    let mx2 = mx1.saturating_add(ms.width as i32);
                    let my2 = my1.saturating_add(ms.height as i32);
                    let ix1 = px.max(mx1);
                    let iy1 = py.max(my1);
                    let ix2 = px.saturating_add(ww).min(mx2);
                    let iy2 = py.saturating_add(hh).min(my2);
                    (ix2 - ix1) >= 120 && (iy2 - iy1) >= 80 && py >= my1 - 24 && py < my2 - 48
                })
            }).unwrap_or(false);
            if visible_on_monitor {
                let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(px, py)));
            } else {
                let _ = window.center();
            }
        }
        if maximized {
            let _ = window.maximize();
        }
    }

    pub fn save_now(window: &tauri::WebviewWindow) {
        if cfg!(feature = "isolated-preview") { return; }
        if window.is_minimized().unwrap_or(false) { return; }
        let Some(path) = state_path() else { return; };
        let prev = std::fs::read_to_string(&path).ok().and_then(|r| serde_json::from_str::<serde_json::Value>(&r).ok());
        let maximized = window.is_maximized().unwrap_or(false);
        let payload = if maximized {
            serde_json::json!({
                "x": prev.as_ref().and_then(|v| v.get("x")).and_then(|v| v.as_i64()).unwrap_or(100),
                "y": prev.as_ref().and_then(|v| v.get("y")).and_then(|v| v.as_i64()).unwrap_or(80),
                "width": prev.as_ref().and_then(|v| v.get("width")).and_then(|v| v.as_u64()).unwrap_or(1360),
                "height": prev.as_ref().and_then(|v| v.get("height")).and_then(|v| v.as_u64()).unwrap_or(900),
                "maximized": true
            })
        } else {
            let Ok(pos) = window.outer_position() else { return; };
            let Ok(size) = window.inner_size() else { return; };
            if pos.x <= -10_000 || pos.y <= -10_000 || size.width < 780 || size.height < 600 { return; }
            serde_json::json!({
                "x": pos.x,
                "y": pos.y,
                "width": size.width,
                "height": size.height,
                "maximized": false
            })
        };
        if let Some(parent) = path.parent() { let _ = std::fs::create_dir_all(parent); }
        let stage = path.with_extension(format!("{}.tmp", std::process::id()));
        if std::fs::write(&stage, payload.to_string()).is_ok() {
            if std::fs::rename(&stage, &path).is_err() {
                let _ = std::fs::remove_file(&stage);
            }
        }
    }

    pub fn schedule_save(window: &tauri::WebviewWindow) {
        if cfg!(feature = "isolated-preview") { return; }
        let now = now_ms();
        let prev = LAST_SAVE_MS.load(Ordering::Relaxed);
        if now.saturating_sub(prev) < 350 { return; }
        if LAST_SAVE_MS.compare_exchange(prev, now, Ordering::SeqCst, Ordering::Relaxed).is_err() { return; }
        let w = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(250));
            let w2 = w.clone();
            let _ = w.run_on_main_thread(move || save_now(&w2));
        });
    }
}

mod hudstate {
    use super::data_dir;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    pub const ORB_SIZE: f64 = 72.0;
    pub const DEFAULT_BAR_W: f64 = 440.0;
    pub const DEFAULT_BAR_H: f64 = 84.0;
    pub const MIN_BAR_W: f64 = 320.0;
    pub const MIN_BAR_H: f64 = 52.0;
    pub const MAX_BAR_W: f64 = 960.0;
    pub const MAX_BAR_H: f64 = 760.0;

    static LAST_POS_SAVE_MS: AtomicU64 = AtomicU64::new(0);
    static LAST_SIZE_SAVE_MS: AtomicU64 = AtomicU64::new(0);
    static MODE_IS_ORB: AtomicBool = AtomicBool::new(true);

    fn now_ms() -> u64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
    }

    fn state_path() -> Option<std::path::PathBuf> {
        Some(data_dir()?.join("hud-state.json"))
    }

    pub fn load() -> serde_json::Value {
        state_path()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|r| serde_json::from_str(&r).ok())
            .unwrap_or_else(|| serde_json::json!({}))
    }

    pub fn saved_mode_is_orb() -> bool {
        let val = load();
        match val.get("mode").and_then(|v| v.as_str()) {
            Some("bar") => false,
            Some("orb") => true,
            _ => {
                // Backward compat with earlier hud-state.json that only stored `expanded`
                if val.get("expanded").is_some() { false } else { true }
            }
        }
    }

    pub fn saved_bar_size() -> (f64, f64) {
        let val = load();
        let w = val.get("barWidth").and_then(|v| v.as_f64()).unwrap_or(DEFAULT_BAR_W).clamp(MIN_BAR_W, MAX_BAR_W);
        let h = val.get("barHeight").and_then(|v| v.as_f64()).unwrap_or(DEFAULT_BAR_H).clamp(MIN_BAR_H, MAX_BAR_H);
        (w, h)
    }

    pub fn is_orb() -> bool {
        MODE_IS_ORB.load(Ordering::Acquire)
    }

    fn write_merged(mut val: serde_json::Value) {
        let Some(path) = state_path() else { return; };
        if let Some(parent) = path.parent() { let _ = std::fs::create_dir_all(parent); }
        let mut base = load();
        if let (Some(bo), Some(vo)) = (base.as_object_mut(), val.as_object_mut()) {
            for (k, v) in vo.iter() { bo.insert(k.clone(), v.clone()); }
        }
        let stage = path.with_extension(format!("{}.tmp", std::process::id()));
        if std::fs::write(&stage, base.to_string()).is_ok() {
            if std::fs::rename(&stage, &path).is_err() {
                let _ = std::fs::remove_file(&stage);
            }
        }
    }

    fn clamp_into_monitor(window: &tauri::WebviewWindow, logical_w: f64, logical_h: f64) {
        let Ok(pos) = window.outer_position() else { return; };
        let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
        let pw = (logical_w * scale).round() as i32;
        let ph = (logical_h * scale).round() as i32;
        let Ok(mons) = window.available_monitors() else { return; };
        let target_mon = mons.iter().find(|m| {
            let mp = m.position();
            let ms = m.size();
            pos.x >= mp.x - 40 && pos.x < mp.x + ms.width as i32 + 40
                && pos.y >= mp.y - 40 && pos.y < mp.y + ms.height as i32 + 40
        }).or_else(|| mons.first());
        let Some(m) = target_mon else { return; };
        let mp = m.position();
        let ms = m.size();
        let max_x = mp.x + (ms.width as i32).saturating_sub(pw).max(0);
        let max_y = mp.y + (ms.height as i32).saturating_sub(ph).max(0);
        let nx = pos.x.clamp(mp.x, max_x);
        let ny = pos.y.clamp(mp.y, max_y);
        if nx != pos.x || ny != pos.y {
            let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(nx, ny)));
        }
    }

    pub fn restore(window: &tauri::WebviewWindow) {
        let val = load();
        let orb = saved_mode_is_orb();
        MODE_IS_ORB.store(orb, Ordering::Release);
        let (w, h) = if orb {
            let _ = window.set_resizable(false);
            let _ = window.set_min_size::<tauri::LogicalSize<f64>>(None);
            let _ = window.set_max_size::<tauri::LogicalSize<f64>>(None);
            (ORB_SIZE, ORB_SIZE)
        } else {
            let (bw, bh) = saved_bar_size();
            let _ = window.set_min_size(Some(tauri::LogicalSize::new(MIN_BAR_W, MIN_BAR_H)));
            let _ = window.set_max_size(Some(tauri::LogicalSize::new(MAX_BAR_W, MAX_BAR_H)));
            let _ = window.set_resizable(true);
            (bw, bh)
        };
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(w, h)));
        let x = val.get("x").and_then(|v| v.as_i64()).map(|v| v as i32);
        let y = val.get("y").and_then(|v| v.as_i64()).map(|v| v as i32);
        if let (Some(px), Some(py)) = (x, y) {
            let visible = window.available_monitors().ok().map(|mons| {
                mons.iter().any(|m| {
                    let mp = m.position();
                    let ms = m.size();
                    px >= mp.x - 40 && px < mp.x + ms.width as i32 - 36
                        && py >= mp.y - 20 && py < mp.y + ms.height as i32 - 36
                })
            }).unwrap_or(false);
            if visible {
                let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(px, py)));
                clamp_into_monitor(window, w, h);
            }
        }
    }

    pub fn set_mode(window: &tauri::WebviewWindow, orb: bool) {
        if orb {
            if !is_orb() {
                save_bar_size_now(window);
                save_pos_now(window);
            }
            MODE_IS_ORB.store(true, Ordering::Release);
            let _ = window.set_resizable(false);
            let _ = window.set_min_size::<tauri::LogicalSize<f64>>(None);
            let _ = window.set_max_size::<tauri::LogicalSize<f64>>(None);
            let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(ORB_SIZE, ORB_SIZE)));
            write_merged(serde_json::json!({ "mode": "orb" }));
        } else {
            MODE_IS_ORB.store(false, Ordering::Release);
            let (bw, bh) = saved_bar_size();
            let _ = window.set_min_size(Some(tauri::LogicalSize::new(MIN_BAR_W, MIN_BAR_H)));
            let _ = window.set_max_size(Some(tauri::LogicalSize::new(MAX_BAR_W, MAX_BAR_H)));
            let _ = window.set_resizable(true);
            let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(bw, bh)));
            clamp_into_monitor(window, bw, bh);
            write_merged(serde_json::json!({ "mode": "bar", "barWidth": bw, "barHeight": bh }));
        }
    }

    pub fn set_bar_height(window: &tauri::WebviewWindow, target_h: f64) {
        if is_orb() { return; }
        let (bw, _) = saved_bar_size();
        let cur_w = window.inner_size().ok().map(|s| {
            let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
            (s.width as f64 / scale).clamp(MIN_BAR_W, MAX_BAR_W)
        }).unwrap_or(bw);
        let h = target_h.clamp(MIN_BAR_H, MAX_BAR_H);
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(cur_w, h)));
        clamp_into_monitor(window, cur_w, h);
        write_merged(serde_json::json!({ "barWidth": cur_w.round(), "barHeight": h.round() }));
    }

    pub fn set_opacity(_window: &tauri::WebviewWindow, opacity: f64) {
        let clamped = opacity.clamp(0.45, 1.0);
        write_merged(serde_json::json!({ "opacity": (clamped * 100.0).round() / 100.0 }));
    }

    pub fn save_bar_size_now(window: &tauri::WebviewWindow) {
        if is_orb() { return; }
        let Ok(size) = window.inner_size() else { return; };
        let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
        let w = (size.width as f64 / scale).round();
        let h = (size.height as f64 / scale).round();
        if w < MIN_BAR_W - 4.0 || h < MIN_BAR_H - 4.0 { return; }
        write_merged(serde_json::json!({
            "barWidth": w.clamp(MIN_BAR_W, MAX_BAR_W),
            "barHeight": h.clamp(MIN_BAR_H, MAX_BAR_H)
        }));
    }

    pub fn schedule_save_bar_size(window: &tauri::WebviewWindow) {
        if is_orb() { return; }
        let now = now_ms();
        let prev = LAST_SIZE_SAVE_MS.load(Ordering::Relaxed);
        if now.saturating_sub(prev) < 280 { return; }
        if LAST_SIZE_SAVE_MS.compare_exchange(prev, now, Ordering::SeqCst, Ordering::Relaxed).is_err() { return; }
        let w = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(220));
            let w2 = w.clone();
            let _ = w.run_on_main_thread(move || save_bar_size_now(&w2));
        });
    }

    pub fn save_pos_now(window: &tauri::WebviewWindow) {
        let Ok(pos) = window.outer_position() else { return; };
        if pos.x <= -10_000 || pos.y <= -10_000 { return; }
        write_merged(serde_json::json!({ "x": pos.x, "y": pos.y }));
    }

    pub fn schedule_save_pos(window: &tauri::WebviewWindow) {
        let now = now_ms();
        let prev = LAST_POS_SAVE_MS.load(Ordering::Relaxed);
        if now.saturating_sub(prev) < 350 { return; }
        if LAST_POS_SAVE_MS.compare_exchange(prev, now, Ordering::SeqCst, Ordering::Relaxed).is_err() { return; }
        let w = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(250));
            let w2 = w.clone();
            let _ = w.run_on_main_thread(move || save_pos_now(&w2));
        });
    }
}

fn hud_url() -> String {
    format!("http://127.0.0.1:{}/hud.html", port())
}

fn open_hud_window(app: &tauri::AppHandle) {
    if cfg!(feature = "isolated-preview") { return; }
    if let Some(existing) = app.get_webview_window("hud") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return;
    }
    let orb = hudstate::saved_mode_is_orb();
    let (w, h) = if orb { (hudstate::ORB_SIZE, hudstate::ORB_SIZE) } else { hudstate::saved_bar_size() };
    let app_handle = app.clone();
    let Ok(parsed_url) = hud_url().parse() else { return; };
    let mut builder = WebviewWindowBuilder::new(app, "hud", WebviewUrl::External(parsed_url))
        .title("直播工具箱 · HUD")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .resizable(!orb)
        .skip_taskbar(true)
        .shadow(false)
        .inner_size(w, h)
        .on_new_window(move |url, _features| {
            if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(port()) {
                let path = url.path().to_owned();
                let query = url.query().unwrap_or("").to_owned();
                let h = app_handle.clone();
                let _ = app_handle.run_on_main_thread(move || {
                    let Some(hud) = h.get_webview_window("hud") else { return; };
                    match path.as_str() {
                        "/__hud/drag" => { let _ = hud.start_dragging(); }
                        "/__hud/mode" => {
                            let m = parse_query_pairs(&query).into_iter().find(|(k, _)| k == "m").map(|(_, v)| v).unwrap_or_default();
                            hudstate::set_mode(&hud, m == "orb");
                        }
                        "/__hud/height" => {
                            if let Some(val) = parse_query_pairs(&query).into_iter().find(|(k, _)| k == "h").and_then(|(_, v)| v.parse::<f64>().ok()) {
                                hudstate::set_bar_height(&hud, val);
                            }
                        }
                        "/__hud/opacity" => {
                            if let Some(op) = parse_query_pairs(&query).into_iter().find(|(k, _)| k == "v").and_then(|(_, v)| v.parse::<f64>().ok()) {
                                hudstate::set_opacity(&hud, op);
                            }
                        }
                        "/__hud/focus" => {
                            show_window(&h);
                            if let Some(room) = parse_query_pairs(&query).into_iter().find(|(k, _)| k == "room").and_then(|(_, v)| sanitize_room_digits(&v)) {
                                if let Some(main_win) = h.get_webview_window("main") {
                                    let payload = serde_json::json!({ "kind": "room", "room": room });
                                    let json = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_owned());
                                    let room_json = serde_json::to_string(&room).unwrap_or_else(|_| "\"\"".to_owned());
                                    let _ = main_win.eval(format!(
                                        "if(window.__bltDeepLink){{window.__bltDeepLink({json});}}else if(window.__bltFocusRoom){{window.__bltFocusRoom({room_json});}}"
                                    ));
                                }
                            }
                        }
                        "/__hud/close" => {
                            hudstate::save_bar_size_now(&hud);
                            hudstate::save_pos_now(&hud);
                            let _ = hud.close();
                        }
                        _ => {}
                    }
                });
            }
            NewWindowResponse::Deny
        });
    if let Some(directory) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
        builder = builder.data_directory(directory.into());
    }
    if let Ok(hud_win) = builder.build() {
        hudstate::restore(&hud_win);
    }
}

fn toggle_hud_window(app: &tauri::AppHandle) {
    if let Some(hud) = app.get_webview_window("hud") {
        hudstate::save_bar_size_now(&hud);
        hudstate::save_pos_now(&hud);
        let _ = hud.close();
    } else {
        open_hud_window(app);
    }
}

fn show_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else {
        browser();
    }
}

fn toggle_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        if visible && !minimized {
            winstate::save_now(&window);
            let _ = window.hide();
        } else {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    } else {
        browser();
    }
}

fn executable() -> std::io::Result<PathBuf> {
    let binary = std::env::current_exe()?.with_file_name(if cfg!(feature="isolated-preview") {"BiliLabServer.exe"} else {"toolbox-server.exe"});
    Ok(binary)
}

fn local_api_request(method: &str, endpoint: &str, body_opt: Option<&str>) -> Option<serde_json::Value> {
    let root = data_dir()?;
    let token = std::fs::read_to_string(root.join("sync-token")).ok()?;
    let token = token.trim();
    if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) { return None; }
    let addr = SocketAddr::from(([127, 0, 0, 1], port()));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(12))).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(2))).ok()?;
    let body = body_opt.unwrap_or("");
    write!(
        stream,
        "{} {} HTTP/1.0\r\nHost: 127.0.0.1:{}\r\nX-Toolbox-Token: {}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
        method, endpoint, port(), token, body.len(), body
    ).ok()?;
    let mut bytes = Vec::new();
    stream.take(65536).read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    let (head, resp_body) = text.split_once("\r\n\r\n")?;
    if head.split_whitespace().nth(1)? != "200" { return None; }
    serde_json::from_str(resp_body).ok()
}

fn autostart_request(enabled:Option<bool>)->Option<serde_json::Value>{
    autostart_request_inner(enabled,false)
}
fn autostart_request_fresh()->Option<serde_json::Value>{
    autostart_request_inner(None,true)
}
fn autostart_request_inner(enabled:Option<bool>,fresh:bool)->Option<serde_json::Value>{
    let method=if enabled.is_some(){"POST"}else{"GET"};
    let endpoint=if fresh&&enabled.is_none(){"/api/autostart?fresh=1"}else{"/api/autostart"};
    let body=enabled.map(|v|format!("{{\"enabled\":{v}}}"));
    local_api_request(method, endpoint, body.as_deref())
}
fn update_autostart_menu(item:&MenuItem<tauri::Wry>,status:Option<serde_json::Value>){
    let supported=status.as_ref().and_then(|v|v.get("supported")).and_then(|v|v.as_bool())==Some(true);
    let enabled=status.as_ref().and_then(|v|v.get("enabled")).and_then(|v|v.as_bool())==Some(true);
    let _=item.set_text(if enabled{"✓ 开机自启（静默托盘）"}else{"开机自启（静默托盘）"});
    let _=item.set_enabled(supported);
}
fn update_tray_live_and_notify(
    status_item: &MenuItem<tauri::Wry>,
    notify_item: &MenuItem<tauri::Wry>,
    summary: Option<serde_json::Value>
) {
    let Some(val) = summary else { return; };
    let live = val.get("liveCount").and_then(|v| v.as_u64()).unwrap_or(0);
    let total = val.get("totalCount").and_then(|v| v.as_u64()).unwrap_or(0);
    let status_text = if live > 0 {
        format!("● 当前开播：{live}个房间（共{total}房）")
    } else {
        format!("○ 当前暂无开播（共{total}房）")
    };
    let _ = status_item.set_text(status_text);
    let enabled = val.get("notificationsEnabled").and_then(|v| v.as_bool()).unwrap_or(true);
    let _ = notify_item.set_text(if enabled { "✓ 开播提醒已开启" } else { "开播提醒已暂停（免打扰）" });
    let _ = notify_item.set_enabled(true);
}

fn main() {
    #[cfg(feature="isolated-preview")]
    {
        if !std::env::args_os().any(|arg|arg=="--lab-window") {
            std::process::exit(preview::supervise().unwrap_or_else(|err|{
                eprintln!("Preview startup failed: {err}"); 1
            }));
        }
        let (_probe,port)=launch::reserve(|| {
            let socket=std::net::TcpListener::bind(("127.0.0.1",0))?;
            let port=socket.local_addr()?.port();
            Ok((socket,port))
        }).unwrap_or_else(|e| {
            eprintln!("Preview port unavailable: {e}");
            std::process::exit(73);
        });
        let tmp=PathBuf::from(std::env::var_os("BLT_PREVIEW_PROFILE").expect("preview profile"));
        if !tmp.is_absolute() || !tmp.is_dir() {return;}
        std::env::set_var("TOOLBOX_PORT",port.to_string());
        std::env::set_var("TOOLBOX_DATA_DIR",&tmp);
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER",tmp.join("WebView"));
    }
    let silent=std::env::args().any(|arg|arg=="--autostart"||arg=="--minimized");
    if !cfg!(feature="isolated-preview") {
        if let Some(payload) = extract_deep_link_from_args() {
            write_pending_focus_payload(payload);
        }
    }
    #[cfg(all(windows, not(feature="isolated-preview")))]
    let _instance=match single::acquire(){Some(lock)=>lock,None=>{if !silent&&!single::activate()&&health(){browser();}return;}};
    if let Ok(raw)=std::env::var("TOOLBOX_PORT"){if raw.parse::<u16>().ok().filter(|p|*p>=1024&&*p<65535).is_none(){eprintln!("Invalid TOOLBOX_PORT (1024–65534)");return;}}

    let app = tauri::Builder::default()
        .manage(Backend::default())
        .manage(AtomicBool::new(false))
        .setup(move |app| {
            let backend_ready=Arc::new(AtomicBool::new(false));
            let tray_ready=backend_ready.clone();
            let tray_result=(|| -> Result<(),Box<dyn std::error::Error>> {
            let status_item = MenuItem::with_id(app, "status", "○ 正在读取监测状态…", false, None::<&str>)?;
            let show = MenuItem::with_id(app, "show", "显示 / 隐藏主窗口", true, None::<&str>)
                .map_err(|e| std::io::Error::other(format!("tray menu: {e}")))?;
            let hud_item = MenuItem::with_id(app, "hud", "迷你悬浮窗（HUD）", true, None::<&str>)?;
            let web = MenuItem::with_id(app, "web", "打开网页端", true, None::<&str>)?;
            let notify_item = MenuItem::with_id(app, "notify", "✓ 开播提醒已开启", false, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出程序", true, None::<&str>)?;
            let startup=MenuItem::with_id(app,"autostart","开机自启（静默托盘）",false,None::<&str>)?;
            let toggle=startup.clone();
            let notify_toggle=notify_item.clone();
            let status_bg=status_item.clone();
            let notify_bg=notify_item.clone();
            let task_lock=Arc::new(Mutex::new(()));
            let toggle_lock=task_lock.clone();
            let notify_lock=task_lock.clone();
            let menu = if cfg!(feature="isolated-preview") {
                Menu::with_items(app, &[&show, &web, &quit])?
            } else { Menu::with_items(app, &[&status_item, &show, &hud_item, &web, &notify_item, &startup, &quit])? };
            let mut tray = TrayIconBuilder::new()
                .tooltip(if cfg!(feature="isolated-preview") {"直播工具箱 · 隔离预览"} else {"B 站直播工具箱"})
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "show" => toggle_window(app),
                    "hud" => toggle_hud_window(app),
                    "web" => browser(),
                    "notify" => {
                        let item = notify_toggle.clone();
                        let lock = notify_lock.clone();
                        std::thread::spawn(move || {
                            let Ok(_guard) = lock.lock() else { return; };
                            let _ = item.set_enabled(false);
                            if let Some(cur) = local_api_request("GET", "/api/notifications", None) {
                                let desired = !cur.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
                                let body = format!("{{\"enabled\":{desired}}}");
                                if let Some(res) = local_api_request("POST", "/api/notifications", Some(&body)) {
                                    let on = res.get("enabled").and_then(|v| v.as_bool()).unwrap_or(desired);
                                    let _ = item.set_text(if on { "✓ 开播提醒已开启" } else { "开播提醒已暂停（免打扰）" });
                                }
                            }
                            let _ = item.set_enabled(true);
                        });
                    },
                    "autostart"=>{
                        let item=toggle.clone();
                        let lock=toggle_lock.clone();
                        std::thread::spawn(move||{
                            let Ok(_guard)=lock.lock()else{return};
                            let _=item.set_enabled(false);
                            let status=autostart_request_fresh();
                            if let Some(current)=status.as_ref().filter(|v|v.get("supported").and_then(|x|x.as_bool())==Some(true)){
                                let desired=!current.get("enabled").and_then(|v|v.as_bool()).unwrap_or(false);
                                if let Some(result)=autostart_request(Some(desired)){update_autostart_menu(&item,Some(result));}
                                else{update_autostart_menu(&item,autostart_request_fresh());let _=item.set_text("开机自启（设置失败，请在联动设置重试）");}
                            }else{update_autostart_menu(&item,status);}
                        });
                    },
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        toggle_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            tray.build(app)?;
            if cfg!(feature="isolated-preview") { return Ok(()); }
            let tray_ready_summary = tray_ready.clone();
            let task_lock_summary = task_lock.clone();
            std::thread::spawn(move||{
                // The sidecar ready callback signals us only after the server
                // is listening. No premature one-minute initialization delay.
                while !tray_ready.load(Ordering::Acquire){std::thread::sleep(Duration::from_millis(200));}
                loop{
                    if let Ok(_guard)=task_lock.try_lock(){
                        update_autostart_menu(&startup,autostart_request(None));
                    }
                    std::thread::sleep(Duration::from_secs(60));
                }
            });
            std::thread::spawn(move||{
                while !tray_ready_summary.load(Ordering::Acquire){std::thread::sleep(Duration::from_millis(200));}
                loop{
                    if let Ok(_guard)=task_lock_summary.try_lock(){
                        update_tray_live_and_notify(&status_bg, &notify_bg, local_api_request("GET", "/api/tray-summary", None));
                    }
                    std::thread::sleep(Duration::from_secs(20));
                }
            });
            Ok(())
            })();
            match tray_result{
                Ok(())=>app.state::<AtomicBool>().store(true,Ordering::Relaxed),
                Err(error)=>eprintln!("System tray unavailable: {error}"),
            }
            let silent_effective=silent&&app.state::<AtomicBool>().load(Ordering::Relaxed);

            let backend=Arc::clone(&*app.state::<Backend>());
            let (notices,updates)=std::sync::mpsc::channel::<Notice>();
            let gate=Arc::new(BrowserFallback::new(silent_effective));
            app.manage(gate.clone());
            let (deadline_cancel,deadline)=std::sync::mpsc::channel::<()>();
            #[cfg(not(feature="isolated-preview"))]
            {
                // No window handle is needed to collect, migrate or accept IPC.
                spawn_backend(backend,backend_ready,notices,gate.clone());
                let observer=gate.clone();
                std::thread::spawn(move||{
                    if let Err(std::sync::mpsc::RecvTimeoutError::Timeout)=
                        deadline.recv_timeout(Duration::from_secs(45)){
                        fallback(&observer,Event::TimedOut);
                    }
                });
            }
            #[cfg(feature="isolated-preview")]
            drop(deadline);
            let main_app_handle = app.handle().clone();
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("loading.html".into()))
                .title(if cfg!(feature="isolated-preview") {"直播工具箱 · 隔离预览"} else {"B 站直播工具箱"})
                .visible(!silent_effective)
                .inner_size(1360.0, 900.0)
                .min_inner_size(780.0, 600.0)
                .on_new_window(move |url, _features| {
                    if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(port()) {
                        let path = url.path().to_owned();
                        if path.starts_with("/__hud/") {
                            let h = main_app_handle.clone();
                            let _ = main_app_handle.run_on_main_thread(move || {
                                match path.as_str() {
                                    "/__hud/toggle" => toggle_hud_window(&h),
                                    "/__hud/open" => open_hud_window(&h),
                                    "/__hud/close" => if let Some(hud) = h.get_webview_window("hud") { hudstate::save_pos_now(&hud); let _ = hud.close(); },
                                    _ => {}
                                }
                            });
                        } else {
                            browser();
                        }
                    } else if url.scheme() == "https" && matches!(url.host_str(), Some("live.bilibili.com") | Some("space.bilibili.com") | Some("github.com")) {
                        #[cfg(windows)]
                        {
                            let _ = Command::new("explorer.exe").arg(url.as_str()).spawn();
                        }
                    }
                    NewWindowResponse::Deny
                });
            if let Some(directory) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
                builder = builder.data_directory(directory.into());
            }
            #[cfg(windows)]
            if let Some(script) = titlebar::custom_splash_script() {
                builder = builder.initialization_script(&script);
            }
            #[cfg(feature="isolated-preview")]
            let timer=preview::window_deadline();
            let outcome=builder.build();
            #[cfg(feature="isolated-preview")]
            {
                if timer.send(()).is_err() || outcome.is_err() { std::process::exit(73); }
            }
            let window = match outcome {
                Ok(window) => {
                    winstate::restore(&window);
                    #[cfg(windows)]
                    titlebar::apply_splash(&window);
                    Some(window)
                }
                Err(error) => {
                    eprintln!("WebView2 window unavailable; use the browser dashboard: {error}");
                    None
                }
            };
            #[cfg(all(windows, not(feature="isolated-preview")))]
            single::listen(app.handle().clone());
            let _=deadline_cancel.send(());
            fallback(&gate,if window.is_some(){Event::Built}else{Event::Failed});
            // The demo must wait until its WebView succeeds. Otherwise the
            // supervisor's browser retry would start a second demo service.
            #[cfg(feature="isolated-preview")]
            spawn_backend(backend,backend_ready,notices,gate);
            std::thread::spawn(move || {
                // All Tauri operations stay off the handshake thread. The channel
                // contains at most four phase changes and a terminal result.
                for message in updates {
                    match message {
                        Notice::Progress(label) => if let Some(w)=&window {
                            let _=w.eval(include_str!("storage-status.js").replace("__STORAGE_TEXT__",&label));
                        },
                        Notice::Ready => {
                            if let Some(w)=&window {
                                #[cfg(windows)]
                                {
                                    titlebar::apply_saved(w);
                                    titlebar::watch(w.clone());
                                }
                                let _=w.navigate(url().parse().unwrap());
                            }
                            break;
                        }
                        Notice::Failed(reason) => {
                            if let Some(w)=&window {
                                let text=serde_json::to_string(&format!("启动失败：{reason}")).unwrap();
                                let _=w.eval(format!("document.body.textContent={text};"));
                            } else { eprintln!("Startup failed: {reason}"); }
                            break;
                        }
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "hud" {
                match event {
                    WindowEvent::Moved(_) => {
                        if let Some(hud) = window.app_handle().get_webview_window("hud") {
                            hudstate::schedule_save_pos(&hud);
                        }
                    }
                    WindowEvent::Resized(_) => {
                        if let Some(hud) = window.app_handle().get_webview_window("hud") {
                            hudstate::schedule_save_bar_size(&hud);
                        }
                    }
                    WindowEvent::CloseRequested { .. } => {
                        if let Some(hud) = window.app_handle().get_webview_window("hud") {
                            hudstate::save_bar_size_now(&hud);
                            hudstate::save_pos_now(&hud);
                        }
                    }
                    _ => {}
                }
                return;
            }
            match event {
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                    if let Some(w) = window.app_handle().get_webview_window("main") {
                        winstate::schedule_save(&w);
                    }
                }
                WindowEvent::CloseRequested { api, .. } => {
                    if let Some(w) = window.app_handle().get_webview_window("main") {
                        winstate::save_now(&w);
                    }
                    if cfg!(feature="isolated-preview") {
                        window.app_handle().exit(0);
                        return;
                    }
                    if read_close_action() == "exit" {
                        window.app_handle().exit(0);
                        return;
                    }
                    if !window.state::<AtomicBool>().load(Ordering::Relaxed) { return; }
                    api.prevent_close();
                    let _ = window.hide();
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("cannot initialize Tauri");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(gate)=app.try_state::<Arc<BrowserFallback>>() {
                gate.update(Event::Closing);
            }
            let child={
                let state=app.state::<Backend>();
                let mut slot=state.lock().unwrap();
                slot.closing=true;
                slot.child.take()
            };
            if let Some(mut child) = child {
                // Closing the pipe asks the sidecar to flush its queue and close SQLite.
                drop(child.stdin.take());
                let deadline=Instant::now()+Duration::from_secs(4);
                while Instant::now()<deadline {
                    if matches!(child.try_wait(),Ok(Some(_))){return;}
                    std::thread::sleep(Duration::from_millis(100));
                }
                let _=child.kill();let _=child.wait();
            }
        }
    });
}

fn spawn_backend(backend: Backend, backend_ready: Arc<AtomicBool>,
                 notices: std::sync::mpsc::Sender<Notice>, gate: Arc<BrowserFallback>) {
    std::thread::spawn(move || {
        let show_error=|message:&str| {
            eprintln!("Startup failed: {message}");
            let _=notices.send(Notice::Failed(message.to_string()));
        };
        let ready=|| {
            backend_ready.store(true,Ordering::Release);
            let _=notices.send(Notice::Ready);
            fallback(&gate,Event::Ready);
        };
        if !cfg!(feature="isolated-preview") && health(){ready();return;}
        if TcpStream::connect_timeout(&SocketAddr::from(([127,0,0,1],port())),Duration::from_millis(300)).is_ok(){
            show_error(&format!("端口 {} 已被其他服务占用。请更改 TOOLBOX_PORT 后重试。",port()));return;
        }
        let outcome=(|| -> std::io::Result<()> {
            let mut command=Command::new(executable()?);
            command.args(["--parent-pid",&std::process::id().to_string(),"--parent-stdin","--storage-progress"])
                .env("TOOLBOX_PORT",port().to_string())
                .env("TOOLBOX_APP_EXE",std::env::current_exe()?)
                .env("TOOLBOX_DESKTOP_COMMIT", option_env!("BLT_GIT_COMMIT").unwrap_or("dev"))
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
            #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
            // Serialise spawn/registration with shutdown. Never hold this
            // lock while waiting for a child's progress or READY.
            let mut slot=backend.lock().unwrap();
            if slot.closing { return Ok(()); }
            let mut child=command.spawn()?;
            let output=child.stdout.take().expect("stdout");
            let error=child.stderr.take().expect("stderr");
            let errors=std::sync::Arc::new(Mutex::new(String::new()));
            let err_copy=errors.clone();
            std::thread::spawn(move||{for line in BufReader::new(error).lines().map_while(Result::ok){let mut text=err_copy.lock().unwrap();text.push_str(&line);text.push('\n');if text.len()>4000{*text=text.chars().rev().take(1500).collect::<String>().chars().rev().collect();}}});
            let(tx,rx)=std::sync::mpsc::channel();
            std::thread::spawn(move || {
                for line in BufReader::new(output).lines().map_while(Result::ok) {
                    let msg = line.trim();
                    if msg == "TOOLBOX_READY" || msg.starts_with("TOOLBOX_STORAGE ") {
                        if tx.send(msg.to_owned()).is_err() || msg == "TOOLBOX_READY" { break; }
                    }
                }
            });
            slot.child=Some(child);
            drop(slot);
            let status = startup::handshake(|limit|rx.recv_timeout(limit), |label| {
                let _=notices.send(Notice::Progress(label.to_owned()));
            });
            match status {
                Ok(()) => { ready(); Ok(()) }
                Err(reason) => {
                    std::thread::sleep(Duration::from_millis(100));
                    let text=errors.lock().unwrap().clone();
                    Err(std::io::Error::other(if text.is_empty(){reason}else{text}))
                }
            }
        })();
        if let Err(error)=outcome { show_error(&error.to_string()); }
    });
}

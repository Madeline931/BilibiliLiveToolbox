#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream,SocketAddr};
use std::time::{Duration,Instant};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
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
    #[link(name="kernel32")] extern "system" {fn CreateMutexW(attrs:Handle,owner:i32,name:*const u16)->Handle;fn GetLastError()->u32;fn CloseHandle(handle:Handle)->i32;}
    #[link(name="user32")] extern "system" {fn FindWindowW(class:*const u16,title:*const u16)->Handle;fn ShowWindowAsync(hwnd:Handle,cmd:i32)->i32;fn SetForegroundWindow(hwnd:Handle)->i32;fn IsIconic(hwnd:Handle)->i32;}
    fn wide(s:&str)->Vec<u16>{s.encode_utf16().chain(Some(0)).collect()}
    pub struct Lock(Handle);
    impl Drop for Lock{fn drop(&mut self){unsafe{CloseHandle(self.0);}}}
    pub fn acquire()->Option<Lock>{
        unsafe {
            let h=CreateMutexW(std::ptr::null_mut(),0,wide("Local\\BilibiliLiveToolbox.Singleton").as_ptr());
            if h.is_null(){return None}
            if GetLastError()==183 {CloseHandle(h);None}else{Some(Lock(h))}
        }
    }
    pub fn activate()->bool{
        let title=wide("B 站直播工具箱");
        for _ in 0..30 {unsafe{
            let h=FindWindowW(std::ptr::null(),title.as_ptr());
            if !h.is_null(){ShowWindowAsync(h,if IsIconic(h)!=0{9}else{5});SetForegroundWindow(h);return true}
        }std::thread::sleep(std::time::Duration::from_millis(100));}
        false
    }
}
type Backend = Mutex<Option<Child>>;

fn browser() {
    #[cfg(windows)]
    {
        let _ = Command::new("explorer.exe").arg(url()).spawn();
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

fn executable() -> std::io::Result<PathBuf> {
    let binary = std::env::current_exe()?.with_file_name("toolbox-server.exe");
    Ok(binary)
}

fn main() {
    #[cfg(windows)]
    let _instance=match single::acquire(){Some(lock)=>lock,None=>{if !single::activate() && health(){browser();}return;}};
    if let Ok(raw)=std::env::var("TOOLBOX_PORT"){if raw.parse::<u16>().ok().filter(|p|*p>=1024&&*p<65535).is_none(){eprintln!("Invalid TOOLBOX_PORT (1024–65534)");return;}}

    let app = tauri::Builder::default()
        .manage(Backend::new(None))
        .manage(AtomicBool::new(false))
        .setup(|app| {
            let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)
                .map_err(|e| std::io::Error::other(format!("tray menu: {e}")))?;
            let web = MenuItem::with_id(app, "web", "打开网页端", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出程序", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &web, &quit])?;
            let mut tray = TrayIconBuilder::new()
                .tooltip("B 站直播工具箱")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_window(app),
                    "web" => browser(),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            match tray.build(app) {
                Ok(_) => app.state::<AtomicBool>().store(true, Ordering::Relaxed),
                Err(error) => eprintln!("System tray unavailable: {error}"),
            }

            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("loading.html".into()))
                .title("B 站直播工具箱")
                .inner_size(1360.0, 900.0)
                .min_inner_size(780.0, 600.0)
                .on_new_window(|url, _features| {
                    if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(port()) {
                        browser();
                    }
                    NewWindowResponse::Deny
                });
            if let Some(directory) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
                builder = builder.data_directory(directory.into());
            }
            let window = match builder.build() {
                Ok(window) => Some(window),
                Err(error) => {
                    eprintln!("WebView2 window unavailable; use the browser dashboard: {error}");
                    None
                }
            };
            let owner = app.handle().clone();
            let result = std::thread::spawn(move || {
                let show_error = |message: &str| {
                    if let Some(w)=&window {
                        let escaped=message.replace('\\',"\\\\").replace('\'',"\\'").replace('\r'," ").replace('\n',"\\n").replace('<',"\\x3c");
                        let _=w.eval(format!("document.body.textContent='启动失败：{}';",escaped));
                    } else { eprintln!("Startup failed: {message}"); }
                };
                let ready = || {
                    if let Some(w)=&window {let _=w.navigate(url().parse().unwrap());}else{browser();}
                };
                if health(){ready();return;}
                if TcpStream::connect_timeout(&SocketAddr::from(([127,0,0,1],port())),Duration::from_millis(300)).is_ok(){
                    show_error(&format!("端口 {} 已被其他服务占用。请更改 TOOLBOX_PORT 后重试。",port()));return;
                }
                let outcome=(|| -> std::io::Result<()> {
                    let mut command=Command::new(executable()?);
                    command.args(["--parent-pid",&std::process::id().to_string(),"--parent-stdin"])
                        .env("TOOLBOX_PORT",port().to_string())
                        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
                    #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
                    let mut child=command.spawn()?;
                    let output=child.stdout.take().expect("stdout");
                    let error=child.stderr.take().expect("stderr");
                    let errors=std::sync::Arc::new(Mutex::new(String::new()));
                    let err_copy=errors.clone();
                    std::thread::spawn(move||{for line in BufReader::new(error).lines().map_while(Result::ok){let mut text=err_copy.lock().unwrap();text.push_str(&line);text.push('\n');if text.len()>4000{*text=text.chars().rev().take(1500).collect::<String>().chars().rev().collect();}}});
                    let(tx,rx)=std::sync::mpsc::channel();
                    std::thread::spawn(move||{for line in BufReader::new(output).lines().map_while(Result::ok){if line.trim()=="TOOLBOX_READY"{let _=tx.send(());break;}}});
                    *owner.state::<Backend>().lock().unwrap()=Some(child);
                    match rx.recv_timeout(Duration::from_secs(30)){
                        Ok(())=>{ready();Ok(())},
                        Err(_)=>{std::thread::sleep(Duration::from_millis(100));let text=errors.lock().unwrap().clone();Err(std::io::Error::other(if text.is_empty(){"后端未能在 30 秒内启动。".to_string()}else{text}))}
                    }
                })();
                if let Err(error)=outcome{if health(){ready();}else{show_error(&error.to_string());}}
            });
            drop(result);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if !window.state::<AtomicBool>().load(Ordering::Relaxed) { return; }
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("cannot initialize Tauri");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(mut child) = app.state::<Backend>().lock().unwrap().take() {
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

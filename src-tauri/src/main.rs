#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

const URL: &str = "http://127.0.0.1:18765";
type Backend = Mutex<Option<Child>>;

fn browser() {
    #[cfg(windows)]
    {
        let _ = Command::new("explorer.exe").arg(URL).spawn();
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
                    if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(18765) {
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
            let result = std::thread::spawn(move || -> std::io::Result<()> {
                let mut command = Command::new(executable()?);
                command.args(["--parent-pid", &std::process::id().to_string(), "--parent-stdin"])
                    .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    command.creation_flags(0x08000000);
                }
                let mut child = command.spawn()?;
                let mut output = BufReader::new(child.stdout.take().expect("piped stdout"));
                *owner.state::<Backend>().lock().unwrap() = Some(child);
                let mut line = String::new();
                while output.read_line(&mut line)? != 0 {
                    if line.trim() == "TOOLBOX_READY" {
                        if let Some(window) = window {
                            let _ = window.navigate(URL.parse().unwrap());
                        } else {
                            browser();
                        }
                        return Ok(());
                    }
                    line.clear();
                }
                Ok(())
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
            }
        }
    });
}

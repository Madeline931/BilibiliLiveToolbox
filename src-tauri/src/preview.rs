use std::{env, fs, io, path::Path, process::Command, thread, time::{Duration,SystemTime,UNIX_EPOCH}};

// Only the preview supervisor owns the profile. It waits until WebView2 has
// released its files. Never scan TEMP or remove a directory supplied by a caller.
fn cleanup(dir: &Path) -> io::Result<()> {
    for _ in 0..30 {
        match fs::remove_dir_all(dir) {
            Ok(()) => return Ok(()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(_) => thread::sleep(Duration::from_millis(200)),
        }
    }
    fs::remove_dir_all(dir)
}

pub fn supervise() -> io::Result<i32> {
    let root = env::temp_dir();
    if !root.is_absolute() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput,"invalid temporary directory"));
    }
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let dir = root.join(format!("BLT-WebView-{}-{}", std::process::id(), stamp));
    fs::create_dir(&dir)?;
    let result = (|| -> io::Result<_> {
        let mut child = Command::new(env::current_exe()?)
            .arg("--lab-window")
            .env("BLT_PREVIEW_PROFILE", &dir)
            .spawn()?;
        child.wait()
    })();
    if let Err(e) = cleanup(&dir) { eprintln!("Preview profile cleanup failed: {e}"); }
    let status = result?;
    if status.code() == Some(73) {
        // No migration was started. Only launch our compile-time demo binary.
        Command::new(super::executable()?).spawn()?;
        return Ok(0);
    }
    Ok(status.code().unwrap_or(1))
}

// builder.build() can block before the backend handshake even begins.
// The deadline applies only to WebView creation, never to storage work.
pub fn window_deadline() -> std::sync::mpsc::Sender<()> {
    let (tx,rx) = std::sync::mpsc::channel();
    thread::spawn(move || {
        if let Err(std::sync::mpsc::RecvTimeoutError::Timeout) =
            rx.recv_timeout(Duration::from_secs(45)) {
            std::process::exit(73);
        }
    });
    tx
}

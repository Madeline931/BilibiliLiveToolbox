// Shared between the desktop process and the isolated protocol test.
use std::sync::mpsc::RecvTimeoutError;
use std::time::{Duration, Instant};

pub fn handshake(
    mut receive: impl FnMut(Duration) -> Result<String, RecvTimeoutError>,
    mut show: impl FnMut(&str),
) -> Result<(), String> {
    let mut seconds = 30;
    let mut stage = 0;
    let mut deadline = Instant::now() + Duration::from_secs(seconds);
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let msg = if remaining.is_zero() { Err(RecvTimeoutError::Timeout) } else { receive(remaining) };
        let msg = match msg {
            Ok(text) => text,
            Err(RecvTimeoutError::Timeout) => return Err(format!("后端启动阶段超过 {} 秒。",seconds)),
            Err(RecvTimeoutError::Disconnected) => return Err("后端在就绪前退出。".to_string()),
        };
        let (next, label) = match msg.as_str() {
            "TOOLBOX_READY" if stage == 0 || stage == 4 => return Ok(()),
            "TOOLBOX_READY" => return Err("归档切换尚未完成，收到了提前就绪通知。".into()),
            "TOOLBOX_STORAGE prepare" => (1, "正在检查归档和可用空间"),
            "TOOLBOX_STORAGE copy" => (2, "正在复制归档，请勿关闭程序"),
            "TOOLBOX_STORAGE verify" => (3, "正在校验新归档，请勿关闭程序"),
            // A failed switch can also go directly to done after restoring the old pointer.
            "TOOLBOX_STORAGE done" => (4, "正在启动本地服务"),
            _ => continue,
        };
        if next == stage { continue; }
        // A failed copy can return to the previous directory. A bare "done"
        // or a jump directly from prepare to verify is never emitted.
        if next != stage + 1 && !(next == 4 && (stage == 1 || stage == 2)) {
            return Err("归档进度顺序异常。".into());
        }
        stage = next;
        seconds = if stage == 4 { 30 } else { 3600 };
        deadline = Instant::now() + Duration::from_secs(seconds);
        show(label);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check(lines:&[&str],expected:&[u64],end:RecvTimeoutError)->Result<(),String>{
        let mut input=lines.iter();
        let mut waits=Vec::new();
        let result=handshake(|duration|{
            waits.push(duration.as_secs_f64().ceil() as u64);
            input.next().map(|v|v.to_string()).ok_or(end)
        },|_|{});
        assert_eq!(waits,expected);
        result
    }
    #[test] fn missing_stage(){
        for first in ["TOOLBOX_STORAGE done","TOOLBOX_STORAGE copy","TOOLBOX_STORAGE verify"] {
            assert!(check(&[first],&[30],RecvTimeoutError::Timeout).is_err());
        }
        assert!(check(&["TOOLBOX_STORAGE prepare","TOOLBOX_STORAGE verify"],&[30,3600],RecvTimeoutError::Timeout).is_err());
        assert!(check(&["TOOLBOX_STORAGE prepare","TOOLBOX_STORAGE copy","TOOLBOX_STORAGE done","TOOLBOX_READY"],&[30,3600,3600,30],RecvTimeoutError::Timeout).is_ok());
    }
    #[test] fn normal(){assert!(check(&["TOOLBOX_READY"],&[30],RecvTimeoutError::Timeout).is_ok());}
    #[test] fn migration(){
        assert!(check(&["TOOLBOX_STORAGE prepare","TOOLBOX_STORAGE copy","TOOLBOX_STORAGE verify","TOOLBOX_STORAGE done","TOOLBOX_READY"],&[30,3600,3600,3600,30],RecvTimeoutError::Timeout).is_ok());
    }
    #[test] fn fallback(){
        assert!(check(&["TOOLBOX_STORAGE prepare","TOOLBOX_STORAGE done","TOOLBOX_READY"],&[30,3600,30],RecvTimeoutError::Timeout).is_ok());
    }
    #[test] fn early_ready(){
        assert!(check(&["TOOLBOX_STORAGE prepare","TOOLBOX_READY"],&[30,3600],RecvTimeoutError::Timeout).unwrap_err().contains("提前"));
    }
    #[test] fn failure(){
        assert!(check(&["TOOLBOX_STORAGE prepare"],&[30,3600],RecvTimeoutError::Timeout).unwrap_err().contains("3600"));
        assert!(check(&["TOOLBOX_STORAGE unknown"],&[30,30],RecvTimeoutError::Disconnected).unwrap_err().contains("退出"));
    }
}

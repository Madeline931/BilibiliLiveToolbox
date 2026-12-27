use std::{io, sync::Mutex};

// No Tauri dependency. A blocked UI must never prevent the sidecar from
// processing startup messages or claiming its own parent pipe.
#[derive(Clone,Copy)]
pub enum Event { Ready, TimedOut, Built, Failed, Closing }

#[derive(Default)]
struct Flags {
    ready: bool,
    built: bool,
    unavailable: bool,
    opened: bool,
    closed: bool,
}

pub struct BrowserFallback {
    silent: bool,
    state: Mutex<Flags>,
}

impl BrowserFallback {
    pub fn new(silent: bool) -> Self {
        Self { silent, state: Mutex::new(Flags::default()) }
    }

    // Return a one-time action, executed outside the lock.
    pub fn update(&self, event: Event) -> bool {
        let mut s = self.state.lock().unwrap();
        match event {
            Event::Ready => s.ready = true,
            Event::TimedOut | Event::Failed => s.unavailable = true,
            Event::Built => s.built = true,
            Event::Closing => s.closed = true,
        }
        if self.silent || s.closed || s.built || s.opened || !s.ready || !s.unavailable {
            return false;
        }
        s.opened = true;
        true
    }
}

// Keep the selected socket bound until the calling block finishes. Do not
// silently report success when the OS repeatedly picks a disallowed port.
pub fn reserve<T>(mut bind: impl FnMut() -> io::Result<(T,u16)>) -> io::Result<(T,u16)> {
    for _ in 0..16 {
        let (socket, port) = bind()?;
        if (1024..=65534).contains(&port) { return Ok((socket, port)); }
    }
    Err(io::Error::new(io::ErrorKind::AddrNotAvailable, "无可用的预览端口"))
}

#[cfg(test)]
mod tests {
    use super::{BrowserFallback, Event::*, reserve};
    #[test]
    fn late_webview_and_late_backend() {
        for order in [[Ready,TimedOut],[TimedOut,Ready],[Failed,Ready],[Ready,Failed]] {
            let gate=BrowserFallback::new(false);
            assert!(!gate.update(order[0]));
            assert!(gate.update(order[1]));
            assert!(!gate.update(Ready));
            assert!(!gate.update(TimedOut));
        }
    }
    #[test]
    fn quiet_recovery_and_shutdown() {
        for first in [Closing,Built] {
            let gate=BrowserFallback::new(false);
            assert!(!gate.update(TimedOut));
            assert!(!gate.update(first));
            assert!(!gate.update(Ready));
        }
        let gate=BrowserFallback::new(true);
        assert!(!gate.update(Ready));
        assert!(!gate.update(Failed));
    }
    #[test]
    fn concurrent_results_own_one_action() {
        let gate=BrowserFallback::new(false);
        std::thread::scope(|s|{
            let a=s.spawn(||gate.update(Ready));
            let b=s.spawn(||gate.update(TimedOut));
            assert_ne!(a.join().unwrap(),b.join().unwrap());
        });
    }
    #[test]
    fn preview_retries_both_boundaries() {
        let mut ports=[65535,0,1023,65534].into_iter();
        assert_eq!(reserve(||Ok(((),ports.next().unwrap()))).unwrap().1,65534);
        let mut attempts=0;
        assert!(reserve(||{attempts+=1; Ok(((),65535))}).is_err());
        assert_eq!(attempts,16);
    }
}

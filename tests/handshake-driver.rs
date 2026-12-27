#[path = "../src-tauri/src/startup.rs"]
mod startup;
use std::io::{self,BufRead};
fn main(){
    let(tx,rx)=std::sync::mpsc::channel();
    std::thread::spawn(move||{
        for line in io::stdin().lock().lines().map_while(Result::ok){
            if tx.send(line).is_err(){break;}
        }
    });
    startup::handshake(|duration| rx.recv_timeout(duration), |s| println!("{}",s)).unwrap();
    println!("READY");
}

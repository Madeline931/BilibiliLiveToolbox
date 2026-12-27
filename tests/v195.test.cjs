'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const read=file=>require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../src-tauri/src',file),'utf8');
const main=read('main.rs'),flow=read('launch.rs'),startup=read('startup.rs');
test('195 shell source contract: normal service is queued before UI, supervised preview after a successful window',()=>{
 const start=main.indexOf('spawn_backend(backend,backend_ready,notices,gate.clone())');
 const build=main.indexOf('let outcome=builder.build()');
 const preview=main.indexOf('spawn_backend(backend,backend_ready,notices,gate);');
 assert.ok(start>=0&&build>start&&preview>build);
 assert.match(main.slice(0,start),/#\[cfg\(not\(feature="isolated-preview"\)\)\]\s*\{\s*\/\/ No window handle[^\n]*\s*$/);
 assert.match(main.slice(build,preview),/timer\.send\(\(\)\)[\s\S]+?exit\(73\)[\s\S]+?#\[cfg\(feature="isolated-preview"\)\]\s*$/);
});
test('195 source contract: handshake does not perform UI operations and early shutdown synchronizes with registration',()=>{
 const code=main.slice(main.indexOf('fn spawn_backend('));
 assert.match(code,/notices\.send\(Notice::Progress/);
 assert.doesNotMatch(code,/\.eval\(|\.navigate\(|app\.state|run_on_main_thread/);
 assert.match(code,/slot\.closing[\s\S]*?command\.spawn\(\)[\s\S]*?slot\.child=Some\(child\)[\s\S]*?drop\(slot\)[\s\S]*?startup::handshake/);
 assert.match(main,/slot\.closing=true;\s*slot\.child\.take\(\)/);
});
test('195 source contract: fallback is gated by service readiness, UI status and silence',()=>{
 assert.match(main,/recv_timeout\(Duration::from_secs\(45\)\)[\s\S]*?Event::TimedOut/);
 assert.match(main,/gate\.update\(event\) && health\(\)/);
 assert.match(flow,/self\.silent \|\| s\.closed \|\| s\.built \|\| s\.opened \|\| !s\.ready \|\| !s\.unavailable/);
 assert.match(flow,/s\.opened = true/);
 assert.match(startup,/next != stage \+ 1 && !\(next == 4 && \(stage == 1 \|\| stage == 2\)\)/);
});
test('195 source contract: preview OS port selection is bounded and retries 65535',()=>{
 assert.doesNotMatch(main,/if\s+port\s*==\s*65535\s*\{\s*return/);
 assert.match(main,/launch::reserve[\s\S]*?std::process::exit\(73\)/);
 assert.match(flow,/0\.\.16[\s\S]*?1024\.\.=65534[\s\S]*?AddrNotAvailable/);
});

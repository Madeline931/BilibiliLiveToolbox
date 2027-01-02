'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { inject } = require('postject');

const project = path.join(__dirname, '..');

// Node's SEA preparation uses the same Node version as the executable being bundled.
function unsignedPe(bytes) {
    const pe = bytes.readUInt32LE(0x3c);
    if (bytes.readUInt32LE(pe) !== 0x4550) throw Error('Expected Windows PE executable');
    const optional = pe + 24;
    const magic = bytes.readUInt16LE(optional);
    const dir = optional + (magic === 0x20b ? 112 : magic === 0x10b ? 96 : 0);
    if (dir === optional) throw Error('Unexpected PE architecture');
    const certificate = dir + 4 * 8;
    const offset = bytes.readUInt32LE(certificate);
    const length = bytes.readUInt32LE(certificate + 4);
    bytes.writeUInt32LE(0, certificate);
    bytes.writeUInt32LE(0, certificate + 4);
    bytes.writeUInt32LE(0, optional + 64);
    return offset > 0 && offset + length === bytes.length ? bytes.subarray(0, offset) : bytes;
}

async function main() {
    const target = process.env.TOOLBOX_TARGET || (process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc');
    if (!/^(x86_64|aarch64)-pc-windows-(msvc|gnu|gnullvm)$/.test(target)) throw Error('Unsupported target');
    // When cross-building, use the official Windows x64 node.exe with exactly the host Node version.
    const winNode=process.env.TOOLBOX_WIN_NODE;
    if(winNode){
        const pkg=JSON.parse(fs.readFileSync(path.resolve(path.dirname(winNode),'../package.json'),'utf8'));
        if(pkg.name!=='node-win-x64'||pkg.version!==process.versions.node||!target.startsWith('x86_64-')||process.platform==='win32')throw Error('Windows Node package mismatch');
    }
    const preview = process.argv.includes('--preview');
    if(preview&&!winNode&&(process.platform!=='win32'||Number(process.versions.node.split('.')[0])<26))throw Error('Preview requires Windows Node 26+');
    const frozen=process.argv.includes('--frozen');
    if(frozen && (preview || process.platform!=='win32' || Number(process.versions.node.split('.')[0])<26 || process.argv.includes('--inject')))
        throw Error('Use a separate Windows Node 26+ frozen build');
    const executable = frozen?path.join(project,'src-tauri','binaries','BiliFrozenCheck.exe'):preview?path.join(project,'src-tauri','binaries','BiliPreview.exe'):path.join(project, 'src-tauri', 'binaries', 'toolbox-server-' + target + '.exe');
    const injectOnly = process.argv[2] === '--inject';
    const stage = injectOnly ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(project, 'sidecar-build-'));
    try {
    const bundled = path.join(stage, 'server.cjs');
    const blob = path.join(stage, 'sea.blob');
    if (!injectOnly) {
    const esbuild = require('esbuild');
    let gitCommit = 'dev';
    try { gitCommit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: project, encoding: 'utf8' }).trim() || 'dev'; } catch {}
    const buildTime = new Date().toISOString();
    const buildDefines = {
        BLT_PREVIEW: String(preview),
        BLT_GIT_COMMIT: JSON.stringify(gitCommit),
        BLT_BUILD_TIME: JSON.stringify(buildTime)
    };
    // Node 26 has a native SEA builder. Resolve modules from each importer
    // so bundling works even when Windows restricts listing parent folders.
    const nativeSea = process.platform==='win32' && Number(process.versions.node.split('.')[0])>=26;
    if (nativeSea) {
        const {createRequire,isBuiltin}=require('node:module');
        const load=createRequire(path.join(project,'package.json'));
        const result=await esbuild.build({define:buildDefines,
            entryPoints:[frozen?'./scripts/frozen-entry.cjs':'./server/main.cjs'],write:false,bundle:true,platform:'node',target:'node24',format:'cjs',
            plugins:[{name:'node-resolver',setup(build){
                build.onResolve({filter:/.*/},args=>{
                    if(isBuiltin(args.path)||['bufferutil','utf-8-validate'].includes(args.path))
                        return {path:args.path,external:true};
                    const file=(args.importer?createRequire(path.resolve(project,args.importer)):load).resolve(args.path);
                    if(!file.startsWith(project+path.sep))throw Error('Dependency outside project: '+file);
                    return {path:path.relative(project,file),namespace:'project'};
                });
                build.onLoad({filter:/.*/,namespace:'project'},args=>({
                    contents:fs.readFileSync(path.resolve(project,args.path),'utf8'),loader:args.path.endsWith('.json')?'json':'js'
                }));
            }}]
        });
        fs.writeFileSync(bundled,result.outputFiles[0].contents);
    } else await esbuild.build({ entryPoints: [path.join(project, 'server', 'main.cjs')], outfile: bundled,
        define:buildDefines, bundle: true, platform: 'node', target: 'node24', format: 'cjs', external: ['bufferutil', 'utf-8-validate'] });
    const files = frozen?[]:['index.html', 'app.mjs', 'export.mjs', 'style.css', 'words.mjs', 'original-tiers.css', 'hud.html', 'hud.mjs', 'hud.css'];
    const config = path.join(stage, 'sea.json');
    const assets = Object.fromEntries(files.map(file => [file, path.join(project, 'web', file)]));
    assets['schema.sql'] = path.join(project, 'server', 'schema.sql');
    if (!frozen && fs.existsSync(path.join(project, 'bilibili-live-toolbox.user.js'))) {
        assets['bilibili-live-toolbox.user.js'] = path.join(project, 'bilibili-live-toolbox.user.js');
    }
    if (nativeSea) {
        const candidate=path.join(stage,'toolbox-server.exe');
        fs.writeFileSync(config, JSON.stringify({main:'server.cjs',output:candidate,assets,disableExperimentalSEAWarning:true}));
        execFileSync(process.execPath, ['--build-sea='+config], {stdio:'inherit',cwd:stage});
        fs.mkdirSync(path.dirname(executable),{recursive:true});
        fs.copyFileSync(candidate,executable);
        console.log('Built '+executable+' ('+fs.statSync(executable).size+' bytes)');
        return;
    }
    fs.writeFileSync(config, JSON.stringify({ main: bundled, output: blob, assets, useSnapshot:false, useCodeCache:false, disableExperimentalSEAWarning: true }));
    execFileSync(process.execPath, ['--experimental-sea-config', config], { stdio: 'inherit' });
    }
    const candidate = path.join(stage, 'toolbox-server.exe');
    fs.writeFileSync(candidate, unsignedPe(fs.readFileSync(winNode||process.execPath)));
    await inject(candidate, 'NODE_SEA_BLOB', fs.readFileSync(blob), { sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2' });
    fs.mkdirSync(path.dirname(executable), { recursive: true });
    fs.copyFileSync(candidate, executable);
    console.log('Built ' + executable + ' (' + fs.statSync(executable).size + ' bytes)');
    } finally { if (!injectOnly) fs.rmSync(stage,{recursive:true,force:true}); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

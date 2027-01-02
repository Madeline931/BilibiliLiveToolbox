'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, randomUUID } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');

const MAX_RECENT = 200;
const MAX_PENDING_WRITES = 50;
const WRITE_TOKEN_TTL = 10 * 60 * 1000;

const EXT_FILTERS = Object.freeze({
    csv: 'CSV表格 (*.csv)|*.csv|所有文件 (*.*)|*.*',
    png: 'PNG图片 (*.png)|*.png|所有文件 (*.*)|*.*',
    md: 'Markdown文档 (*.md)|*.md|所有文件 (*.*)|*.*',
    json: 'JSON数据 (*.json)|*.json|所有文件 (*.*)|*.*',
    txt: '纯文本 (*.txt)|*.txt|所有文件 (*.*)|*.*',
    sqlite: 'SQLite归档备份 (*.sqlite)|*.sqlite|所有文件 (*.*)|*.*'
});

function saveJsonAtomic(file, data) {
    const tmp = file + '.' + randomUUID();
    fs.writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', flush: true, mode: 0o600 });
    try { fs.renameSync(tmp, file); }
    catch (error) { fs.rmSync(tmp, { force: true }); throw error; }
}

function sanitizeFileName(raw, fallbackExt = '') {
    const extClean = String(fallbackExt || '').replace(/^\.+/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    let name = String(raw || '').replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_').replace(/\s+/g, ' ').trim();
    name = name.replace(/[. ]+$/, '');
    if (!name || name === '.' || name === '..') name = 'export' + (extClean ? '.' + extClean : '');
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) name = '_' + name;
    if (extClean && !name.toLowerCase().endsWith('.' + extClean)) name += '.' + extClean;
    if (name.length > 160) {
        const parsed = path.parse(name);
        const keep = Math.max(1, 160 - parsed.ext.length);
        name = parsed.name.slice(0, keep).replace(/[. ]+$/, '') + parsed.ext;
    }
    return name;
}

function validateExistingDir(dir) {
    if (typeof dir !== 'string' || !dir.trim()) return '';
    const cleaned = dir.trim();
    if (!path.isAbsolute(cleaned) || cleaned.includes('\0')) throw Error('请指定有效的本机绝对目录路径');
    let info;
    try { info = fs.statSync(cleaned); }
    catch { throw Error('指定的目录不存在：' + cleaned); }
    if (!info.isDirectory()) throw Error('指定路径不是文件夹：' + cleaned);
    return fs.realpathSync(cleaned);
}

function fallbackSystemDir() {
    const candidates = [
        path.join(os.homedir(), 'Downloads'),
        path.join(os.homedir(), 'Desktop'),
        os.homedir()
    ];
    for (const candidate of candidates) {
        try {
            if (fs.statSync(candidate).isDirectory()) return candidate;
        } catch {}
    }
    return process.cwd();
}

function uniqueTargetPath(dir, fileName) {
    const parsed = path.parse(fileName);
    let candidate = path.join(dir, fileName);
    for (let i = 1; i <= 9999 && fs.existsSync(candidate); i++) {
        candidate = path.join(dir, `${parsed.name} (${i})${parsed.ext}`);
    }
    return candidate;
}

function runWindowsDialog(script, envVars) {
    if (process.platform !== 'win32') return Promise.resolve({ supported: false, path: '' });
    return new Promise((resolve, reject) => {
        execFile(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden', '-Command', script],
            {
                windowsHide: true,
                timeout: 15 * 60 * 1000,
                maxBuffer: 1024 * 1024,
                env: { ...process.env, ...envVars }
            },
            (error, stdout, stderr) => {
                if (error) {
                    if (error.killed) return reject(Error('选择路径超时，请重试'));
                    return reject(Error((stderr || error.message || '打开系统路径选择器失败').trim()));
                }
                const lines = String(stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                const encoded = lines.at(-1) || '';
                if (!encoded) return resolve({ supported: true, path: '' });
                try {
                    const decoded = Buffer.from(encoded, 'base64').toString('utf8').trim();
                    resolve({ supported: true, path: decoded });
                } catch {
                    resolve({ supported: true, path: '' });
                }
            }
        );
    });
}

const SAVE_DIALOG_SCRIPT = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.ShowInTaskbar = $false',
    '$owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized',
    '$owner.Load.Add({ $owner.Activate() })',
    '$dlg = New-Object System.Windows.Forms.SaveFileDialog',
    '$dlg.Title = $env:BLT_DLG_TITLE',
    '$dlg.Filter = $env:BLT_DLG_FILTER',
    '$dlg.FileName = $env:BLT_DLG_NAME',
    '$dlg.OverwritePrompt = $true',
    '$dlg.AddExtension = $true',
    '$dlg.AutoUpgradeEnabled = $true',
    'if ($env:BLT_DLG_EXT) { $dlg.DefaultExt = $env:BLT_DLG_EXT }',
    'if ($env:BLT_DLG_DIR -and (Test-Path -LiteralPath $env:BLT_DLG_DIR)) { $dlg.InitialDirectory = $env:BLT_DLG_DIR }',
    'try {',
    '  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {',
    '    [Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dlg.FileName)))',
    '  }',
    '} finally { $dlg.Dispose(); $owner.Dispose() }'
].join('\n');

const FOLDER_DIALOG_SCRIPT = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.ShowInTaskbar = $false',
    '$owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized',
    '$owner.Load.Add({ $owner.Activate() })',
    '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$dlg.Description = $env:BLT_DLG_TITLE',
    '$dlg.ShowNewFolderButton = $true',
    'if ($env:BLT_DLG_DIR -and (Test-Path -LiteralPath $env:BLT_DLG_DIR)) { $dlg.SelectedPath = $env:BLT_DLG_DIR }',
    'try {',
    '  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {',
    '    [Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dlg.SelectedPath)))',
    '  }',
    '} finally { $dlg.Dispose(); $owner.Dispose() }'
].join('\n');

const OPEN_IMAGE_SCRIPT = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.ShowInTaskbar = $false',
    '$owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized',
    '$owner.Load.Add({ $owner.Activate() })',
    '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
    '$dlg.Title = $env:BLT_DLG_TITLE',
    '$dlg.Filter = "图片文件 (*.png;*.jpg;*.jpeg;*.webp)|*.png;*.jpg;*.jpeg;*.webp|所有文件 (*.*)|*.*"',
    '$dlg.CheckFileExists = $true',
    '$dlg.Multiselect = $false',
    '$dlg.AutoUpgradeEnabled = $true',
    'if ($env:BLT_DLG_DIR -and (Test-Path -LiteralPath $env:BLT_DLG_DIR)) { $dlg.InitialDirectory = $env:BLT_DLG_DIR }',
    'try {',
    '  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {',
    '    [Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dlg.FileName)))',
    '  }',
    '} finally { $dlg.Dispose(); $owner.Dispose() }'
].join('\n');

function defaultDialogs() {
    return {
        supported: process.platform === 'win32',
        async pickSavePath({ title, initialDir, suggestedName, ext }) {
            const extClean = String(ext || '').replace(/^\.+/, '').toLowerCase();
            const filter = EXT_FILTERS[extClean] || (extClean ? `${extClean.toUpperCase()}文件 (*.${extClean})|*.${extClean}|所有文件 (*.*)|*.*` : '所有文件 (*.*)|*.*');
            const res = await runWindowsDialog(SAVE_DIALOG_SCRIPT, {
                BLT_DLG_TITLE: title || '选择导出保存位置',
                BLT_DLG_DIR: initialDir || '',
                BLT_DLG_NAME: sanitizeFileName(suggestedName, extClean),
                BLT_DLG_EXT: extClean,
                BLT_DLG_FILTER: filter
            });
            return res.path || '';
        },
        async pickDirectory({ title, initialDir }) {
            const res = await runWindowsDialog(FOLDER_DIALOG_SCRIPT, {
                BLT_DLG_TITLE: title || '选择默认导出文件夹',
                BLT_DLG_DIR: initialDir || ''
            });
            return res.path || '';
        },
        async pickImageFile({ title, initialDir }) {
            const res = await runWindowsDialog(OPEN_IMAGE_SCRIPT, {
                BLT_DLG_TITLE: title || '选择启动页背景大图',
                BLT_DLG_DIR: initialDir || ''
            });
            return res.path || '';
        },
        reveal(targetPath) {
            if (process.platform !== 'win32') return false;
            let isFile = false;
            try { isFile = fs.statSync(targetPath).isFile(); } catch { return false; }
            const args = isFile ? ['/select,' + targetPath] : [targetPath];
            const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore', windowsHide: true });
            child.unref();
            return true;
        }
    };
}

function checkFreeSpace(dir, requiredBytes) {
    if (!requiredBytes || requiredBytes <= 0) return;
    try {
        const { bavail, bsize } = fs.statfsSync(dir);
        const need = Math.ceil(requiredBytes * 1.05) + 16 * 1024 * 1024;
        if (bavail * bsize < need) {
            throw Error('目标磁盘可用空间不足，至少需要' + Math.ceil(need / 1048576) + 'MiB');
        }
    } catch (error) {
        if (error.message && error.message.includes('可用空间不足')) throw error;
    }
}

function copyFileAtomic(sourcePath, targetPath) {
    const parent = path.dirname(targetPath);
    if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
        throw Error('目标目录不存在：' + parent);
    }
    const stat = fs.statSync(sourcePath);
    checkFreeSpace(parent, stat.size);
    const stage = path.join(parent, `.blt-export-${randomUUID()}.part`);
    try {
        fs.copyFileSync(sourcePath, stage);
        fs.renameSync(stage, targetPath);
        return fs.statSync(targetPath).size;
    } catch (error) {
        fs.rmSync(stage, { force: true });
        throw error;
    }
}

function createExportManager(dataDir, options = {}) {
    const file = path.join(dataDir, 'export-prefs.json');
    const dialogs = options.dialogs || defaultDialogs();
    let prefs = { mode: 'ask', defaultDir: '', lastDir: '' };
    if (fs.existsSync(file)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                prefs.mode = parsed.mode === 'fixed' ? 'fixed' : 'ask';
                prefs.defaultDir = typeof parsed.defaultDir === 'string' ? parsed.defaultDir : '';
                prefs.lastDir = typeof parsed.lastDir === 'string' ? parsed.lastDir : '';
            }
        } catch {}
    }

    const recentExports = new Set();
    const pendingWrites = new Map();

    const rememberRecent = p => {
        if (!p) return;
        const resolved = path.resolve(p);
        recentExports.delete(resolved);
        recentExports.add(resolved);
        while (recentExports.size > MAX_RECENT) {
            const first = recentExports.values().next().value;
            recentExports.delete(first);
        }
    };

    const persist = next => {
        const updated = { ...prefs, ...next };
        saveJsonAtomic(file, updated);
        prefs = updated;
    };

    function existingOrEmpty(dir) {
        if (!dir) return '';
        try { return fs.statSync(dir).isDirectory() ? dir : ''; }
        catch { return ''; }
    }

    function resolvedDefaultDir() {
        return existingOrEmpty(prefs.defaultDir) || existingOrEmpty(prefs.lastDir) || fallbackSystemDir();
    }

    function status() {
        return {
            mode: prefs.mode,
            defaultDir: prefs.defaultDir,
            lastDir: prefs.lastDir,
            resolvedDefaultDir: resolvedDefaultDir(),
            supported: Boolean(dialogs.supported)
        };
    }

    function update(input = {}) {
        const next = {};
        if (input.mode !== undefined) {
            if (!['ask', 'fixed'].includes(input.mode)) throw Error('无效的导出方式');
            next.mode = input.mode;
        }
        if (input.defaultDir !== undefined) {
            next.defaultDir = input.defaultDir ? validateExistingDir(input.defaultDir) : '';
        }
        if ((next.mode || prefs.mode) === 'fixed') {
            const target = next.defaultDir !== undefined ? next.defaultDir : prefs.defaultDir;
            if (!existingOrEmpty(target)) throw Error('请先选择有效的默认导出文件夹');
        }
        persist(next);
        return status();
    }

    async function pickDirectory(title = '选择默认导出文件夹') {
        if (!dialogs.supported) throw Error('当前环境不支持系统文件夹选择器');
        const initialDir = existingOrEmpty(prefs.defaultDir) || existingOrEmpty(prefs.lastDir) || fallbackSystemDir();
        const picked = await dialogs.pickDirectory({ title, initialDir });
        if (!picked) return { cancelled: true, dir: '' };
        const validated = validateExistingDir(picked);
        rememberRecent(validated);
        return { cancelled: false, dir: validated };
    }

    async function resolveTarget({ suggestedName, ext = '', title = '选择导出保存位置', forceAsk = false }) {
        const safeName = sanitizeFileName(suggestedName, ext);
        const ask = forceAsk || prefs.mode !== 'fixed';
        if (ask) {
            if (!dialogs.supported) throw Error('当前环境不支持系统保存对话框');
            const initialDir = existingOrEmpty(prefs.lastDir) || existingOrEmpty(prefs.defaultDir) || fallbackSystemDir();
            const chosen = await dialogs.pickSavePath({ title, initialDir, suggestedName: safeName, ext });
            if (!chosen) return { cancelled: true, path: '' };
            if (!path.isAbsolute(chosen) || chosen.includes('\0')) throw Error('无效的保存路径');
            const parent = path.dirname(chosen);
            if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) throw Error('目标文件夹不存在');
            return { cancelled: false, path: path.join(fs.realpathSync(parent), path.basename(chosen)) };
        }
        const dir = existingOrEmpty(prefs.defaultDir);
        if (!dir) throw Error('默认导出文件夹不存在，请在联动设置中重新选择');
        return { cancelled: false, path: uniqueTargetPath(dir, safeName) };
    }

    function markSaved(targetPath) {
        const dir = path.dirname(targetPath);
        rememberRecent(targetPath);
        rememberRecent(dir);
        if (dir !== prefs.lastDir) {
            try { persist({ lastDir: dir }); } catch {}
        }
        return {
            ok: true,
            path: targetPath,
            dir,
            fileName: path.basename(targetPath)
        };
    }

    async function prepareWrite({ suggestedName, ext = '', title = '选择导出保存位置', forceAsk = false }) {
        const now = Date.now();
        for (const [k, entry] of pendingWrites) {
            if (entry.until < now) pendingWrites.delete(k);
        }
        if (pendingWrites.size >= MAX_PENDING_WRITES) throw Error('待处理的导出请求过多，请稍后重试');
        const resolved = await resolveTarget({ suggestedName, ext, title, forceAsk });
        if (resolved.cancelled) return { cancelled: true };
        const token = randomBytes(24).toString('hex');
        pendingWrites.set(token, { targetPath: resolved.path, until: now + WRITE_TOKEN_TTL });
        return {
            cancelled: false,
            token,
            path: resolved.path,
            dir: path.dirname(resolved.path),
            fileName: path.basename(resolved.path)
        };
    }

    function consumeWrite(token) {
        const entry = pendingWrites.get(token);
        if (!entry || entry.until < Date.now()) {
            pendingWrites.delete(token);
            return null;
        }
        pendingWrites.delete(token);
        return entry.targetPath;
    }

    function openFolder(targetPath, extraAllowedDirs = []) {
        if (typeof targetPath !== 'string' || !targetPath.trim()) throw Error('缺少要打开的路径');
        const resolved = path.resolve(targetPath.trim());
        const allowedDirs = [prefs.defaultDir, prefs.lastDir, resolvedDefaultDir(), ...extraAllowedDirs].filter(Boolean).map(d => path.resolve(d));
        if (!recentExports.has(resolved) && !allowedDirs.includes(resolved)) {
            throw Error('仅允许打开本工具箱配置的导出目录或本次导出的文件');
        }
        if (!fs.existsSync(resolved)) throw Error('文件或目录不存在');
        const opened = dialogs.reveal(resolved);
        return { ok: opened, path: resolved };
    }

    return {
        status,
        update,
        pickDirectory,
        resolveTarget,
        markSaved,
        prepareWrite,
        consumeWrite,
        openFolder,
        copyFileAtomic,
        checkFreeSpace,
        sanitizeFileName
    };
}

function detectImageMime(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return '';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
    return '';
}

function createSplashManager(dataDir, options = {}) {
    const dialogs = options.dialogs || defaultDialogs();
    const binPath = path.join(dataDir, 'custom-splash.bin');
    const metaPath = path.join(dataDir, 'custom-splash.json');
    const maxBytes = 10 * 1024 * 1024;

    function status() {
        if (!fs.existsSync(binPath) || !fs.existsSync(metaPath)) {
            return { custom: false, name: '', mime: '', bytes: 0, updatedAt: 0, supported: Boolean(dialogs.supported && dialogs.pickImageFile) };
        }
        try {
            const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
            const stat = fs.statSync(binPath);
            if (!stat.isFile() || stat.size === 0 || stat.size > maxBytes) throw Error('invalid');
            return {
                custom: true,
                name: String(meta.name || '自定义图片'),
                mime: String(meta.mime || 'image/jpeg'),
                bytes: stat.size,
                updatedAt: Number(meta.updatedAt) || Math.round(stat.mtimeMs),
                supported: Boolean(dialogs.supported && dialogs.pickImageFile)
            };
        } catch {
            return { custom: false, name: '', mime: '', bytes: 0, updatedAt: 0, supported: Boolean(dialogs.supported && dialogs.pickImageFile) };
        }
    }

    function applyFromPath(filePath) {
        if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || filePath.includes('\0')) {
            throw Error('请选择有效的本地图片文件');
        }
        let stat;
        try { stat = fs.statSync(filePath); }
        catch { throw Error('所选图片文件不存在'); }
        if (!stat.isFile()) throw Error('请选择图片文件而非文件夹');
        if (stat.size <= 0) throw Error('图片文件为空');
        if (stat.size > maxBytes) throw Error('启动图片不能超过10MiB，请先压缩后再选择');
        const bytes = fs.readFileSync(filePath);
        const mime = detectImageMime(bytes);
        if (!mime) throw Error('仅支持PNG、JPG或WebP格式图片');
        const tmpBin = binPath + '.' + randomUUID();
        fs.writeFileSync(tmpBin, bytes, { flag: 'wx', mode: 0o600 });
        try { fs.renameSync(tmpBin, binPath); }
        catch (error) { fs.rmSync(tmpBin, { force: true }); throw error; }
        const meta = { mime, name: path.basename(filePath), bytes: bytes.length, updatedAt: Date.now() };
        saveJsonAtomic(metaPath, meta);
        return status();
    }

    async function pickAndSave() {
        if (!dialogs.supported || typeof dialogs.pickImageFile !== 'function') {
            throw Error('当前环境不支持系统图片选择器');
        }
        const initialDir = [path.join(os.homedir(), 'Pictures'), path.join(os.homedir(), 'Desktop'), os.homedir()]
            .find(d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }) || '';
        const chosen = await dialogs.pickImageFile({ title: '选择启动页背景大图（PNG/JPG/WebP，建议16:9）', initialDir });
        if (!chosen) return { cancelled: true, ...status() };
        return { cancelled: false, ...applyFromPath(chosen) };
    }

    function reset() {
        try { fs.rmSync(binPath, { force: true }); } catch {}
        try { fs.rmSync(metaPath, { force: true }); } catch {}
        return status();
    }

    return { status, pickAndSave, applyFromPath, reset };
}

module.exports = {
    createExportManager,
    createSplashManager,
    sanitizeFileName,
    uniqueTargetPath,
    copyFileAtomic
};

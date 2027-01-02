param([string]$OutputDirectory = '')
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $project
try {
  $target = if ($env:TOOLBOX_TARGET) { $env:TOOLBOX_TARGET } else { 'x86_64-pc-windows-msvc' }
  if ($target -notmatch '^(x86_64|aarch64)-pc-windows-(gnu|msvc|gnullvm)$') { throw 'Unsupported Windows build target' }
  $env:TOOLBOX_TARGET = $target
  $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
  if (-not $OutputDirectory) { $OutputDirectory = Join-Path $project 'dist' }
  [void](New-Item -ItemType Directory -Force -Path $OutputDirectory)
  $OutputDirectory = (Resolve-Path $OutputDirectory).Path
  node scripts/patch-userscript.cjs original-v1.5.3.user.js
  if ($LASTEXITCODE) { throw 'Userscript patch failed' }
  if ($env:TOOLBOX_DIRECT_SEA -eq '1') {
    $stage = Join-Path $project ('sidecar-build-' + [Guid]::NewGuid().ToString('N'))
    [void](New-Item -ItemType Directory $stage)
    try {
      $esbuild = Join-Path $project 'node_modules/@esbuild/win32-x64/esbuild.exe'
      $gitCommit = try { (git rev-parse --short HEAD 2>$null).Trim() } catch { 'dev' }
      if (-not $gitCommit) { $gitCommit = 'dev' }
      $buildTime = (Get-Date).ToUniversalTime().ToString('o')
      & $esbuild server/main.cjs --bundle --platform=node --target=node24 --format=cjs --external:bufferutil --external:utf-8-validate "--define:BLT_GIT_COMMIT=`"$gitCommit`"" "--define:BLT_BUILD_TIME=`"$buildTime`"" "--outfile=$stage/server.cjs"
      if ($LASTEXITCODE) { throw 'esbuild failed' }
      $assets = @{}
      foreach ($file in @('index.html','app.mjs','export.mjs','style.css','words.mjs','original-tiers.css','hud.html','hud.mjs','hud.css')) { $assets[$file] = Join-Path $project "web/$file" }
      $assets['schema.sql'] = Join-Path $project 'server/schema.sql'
      $assets['bilibili-live-toolbox.user.js'] = Join-Path $project 'bilibili-live-toolbox.user.js'
      [IO.File]::WriteAllText("$stage/sea.json",(@{main="$stage/server.cjs";output="$stage/sea.blob";assets=$assets;disableExperimentalSEAWarning=$true} | ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
      node --experimental-sea-config "$stage/sea.json"
      if ($LASTEXITCODE) { throw 'SEA blob failed' }
      node scripts/build-sidecar.cjs --inject $stage
      if ($LASTEXITCODE) { throw 'SEA injection failed' }
    } finally {
      $resolved=(Resolve-Path $stage).Path
      if ($resolved.StartsWith($project+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolved -Leaf).StartsWith('sidecar-build-')) { Remove-Item -LiteralPath $resolved -Recurse -Force }
    }
  } else {
    node scripts/build-sidecar.cjs
    if ($LASTEXITCODE) { throw 'SEA build failed' }
  }
  Push-Location src-tauri
  try {
    $hostTriple = ((rustc -vV | Select-String '^host: ').Line -replace '^host: ','').Trim()
    $args = @()
    if ($env:TOOLBOX_LOCAL_CARGO_MIRROR) { $args += @('--config','source.crates-io.replace-with="local-mirror"','--config',('source.local-mirror.registry="'+$env:TOOLBOX_LOCAL_CARGO_MIRROR+'"')) }
    $args += @('build','--release','--features','tauri/custom-protocol')
    if ($hostTriple -ne $target) { $args += @('--target',$target) }
    cargo @args
    if ($LASTEXITCODE) { throw 'Cargo build failed' }
    $runtime = if ($hostTriple -eq $target) { (Resolve-Path target/release).Path } else { (Resolve-Path "target/$target/release").Path }
    Copy-Item -LiteralPath "binaries/toolbox-server-$target.exe" -Destination (Join-Path $runtime 'toolbox-server.exe') -Force
    $wvArch = if ($target.StartsWith('aarch64')) { 'arm64' } else { 'x64' }
    $wvDest = Join-Path $runtime 'WebView2Loader.dll'
    if (-not (Test-Path -LiteralPath $wvDest)) {
      $wvSrc = Get-ChildItem -Path (Join-Path $runtime 'build') -Recurse -Filter 'WebView2Loader.dll' -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match "[\\/]$wvArch[\\/]WebView2Loader\.dll$" } |
        Select-Object -First 1
      if ($wvSrc) {
        Copy-Item -LiteralPath $wvSrc.FullName -Destination $wvDest -Force
      } else {
        throw "WebView2Loader.dll ($wvArch) not found in $runtime\build"
      }
    }
  } finally { Pop-Location }
  $nsis = if ($env:NSIS_EXE) { $env:NSIS_EXE } else { 'makensis.exe' }
  $arch = if ($target.StartsWith('aarch64')) { 'arm64' } else { 'x64' }
  $installer=Join-Path $OutputDirectory "BilibiliLiveToolbox-v$version-win-$arch-setup.exe"
  & $nsis "/DAPP_DIR=$runtime" "/DSOURCE_DIR=$project" "/DOUT_FILE=$installer" (Join-Path $project 'scripts/installer.nsi')
  if ($LASTEXITCODE) { throw 'NSIS build failed' }

  # Build portable ZIP archive alongside NSIS installer
  $portableDir = Join-Path $OutputDirectory ("portable-stage-" + [Guid]::NewGuid().ToString('N'))
  $portableZip = Join-Path $OutputDirectory "BilibiliLiveToolbox-v$version-win-$arch-portable.zip"
  [void](New-Item -ItemType Directory -Force -Path $portableDir)
  try {
    foreach ($bin in @('bilibili-live-toolbox.exe','toolbox-server.exe','WebView2Loader.dll')) {
      $srcBin = Join-Path $runtime $bin
      if (Test-Path -LiteralPath $srcBin) { Copy-Item -LiteralPath $srcBin -Destination $portableDir -Force }
    }
    foreach ($doc in @('bilibili-live-toolbox.user.js','README.md','LICENSE','NODE-LICENSE.txt','THIRD-PARTY-LICENSES.txt')) {
      $srcDoc = Join-Path $project $doc
      if (Test-Path -LiteralPath $srcDoc) { Copy-Item -LiteralPath $srcDoc -Destination $portableDir -Force }
    }
    if (Test-Path -LiteralPath $portableZip) { Remove-Item -LiteralPath $portableZip -Force }
    Compress-Archive -Path (Join-Path $portableDir '*') -DestinationPath $portableZip -CompressionLevel Optimal
  } finally {
    if (Test-Path -LiteralPath $portableDir) { Remove-Item -LiteralPath $portableDir -Recurse -Force }
  }

  $userscriptDist = Join-Path $OutputDirectory "bilibili-live-toolbox.user.js"
  Copy-Item -LiteralPath (Join-Path $project 'bilibili-live-toolbox.user.js') -Destination $userscriptDist -Force

  $checksumFiles = @($installer, $portableZip, $userscriptDist)
  $sumLines = foreach ($f in $checksumFiles) {
    $h = (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLowerInvariant()
    "$h  $(Split-Path $f -Leaf)"
  }
  $sumsPath = Join-Path $OutputDirectory 'SHA256SUMS.txt'
  [IO.File]::WriteAllText($sumsPath, ($sumLines -join "`n") + "`n", [Text.UTF8Encoding]::new($false))

  Write-Host "Installer: $installer"
  Write-Host "Portable:  $portableZip"
  Write-Host "Script:    $userscriptDist"
  Write-Host "Checksums: $sumsPath"
} finally { Pop-Location }

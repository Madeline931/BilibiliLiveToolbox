param([string]$Destination='')
$ErrorActionPreference='Stop'
$project=Split-Path $PSScriptRoot -Parent
Push-Location $project
try {
  if (-not $Destination) { $Destination=Join-Path $project ('dist\BiliLab-'+[guid]::NewGuid().ToString('N')) }
  if(Test-Path -LiteralPath $Destination){throw 'Choose an unused preview directory'}
  $dest=[IO.Path]::GetFullPath($Destination)
  $target='x86_64-pc-windows-msvc'
  $tool=Get-Command cargo.exe -ErrorAction Stop
  $old=$env:TOOLBOX_TARGET
  try {
    $env:TOOLBOX_TARGET=$target
    node scripts/build-sidecar.cjs
    if($LASTEXITCODE){throw 'Failed to build Tauri build-time resource'}
    node scripts/build-sidecar.cjs --preview
    if($LASTEXITCODE){throw 'Preview build failed'}
  } finally { $env:TOOLBOX_TARGET=$old }
  $out=Join-Path $project 'src-tauri\target\lab'
  & $tool.Source build --manifest-path src-tauri/Cargo.toml --locked --release --features isolated-preview,tauri/custom-protocol --target $target --target-dir $out
  if($LASTEXITCODE){throw 'Tauri release build failed'}
  $runtime=Join-Path $out "$target\release"
  $demo=Join-Path $project 'src-tauri\binaries\BiliPreview.exe'
  node scripts/verify-preview.cjs $demo --desktop
  if($LASTEXITCODE){throw 'Preview handshake failed'}
  [void](New-Item -ItemType Directory -Path $dest)
  Copy-Item -LiteralPath "$runtime\bilibili-live-toolbox.exe" -Destination "$dest\BiliLab.exe"
  Copy-Item -LiteralPath "$runtime\WebView2Loader.dll" -Destination $dest
  Copy-Item -LiteralPath $demo -Destination "$dest\BiliLabServer.exe"
  Copy-Item -LiteralPath 'LICENSE','NODE-LICENSE.txt','THIRD-PARTY-LICENSES.txt' -Destination $dest
  Get-ChildItem -LiteralPath $dest -File | Get-FileHash
} finally { Pop-Location }

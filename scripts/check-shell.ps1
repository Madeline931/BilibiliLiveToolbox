# Offline test entry for a Windows workstation with a provisioned Rust toolchain.
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    $rust = (Get-Command rustc.exe -ErrorAction Stop).Source
    $cargo = (Get-Command cargo.exe -ErrorAction Stop).Source
    $out = Join-Path (Get-Location).Path 'src-tauri\target\launch-checks'
    [void](New-Item -ItemType Directory -Force -Path $out)
    foreach ($name in @('launch','startup')) {
        $runner = Join-Path $out "$name-tests.exe"
        & $rust --edition=2021 --test "src-tauri/src/$name.rs" -o $runner
        if ($LASTEXITCODE) { throw "Rust compile failed: $name" }
        & $runner
        if ($LASTEXITCODE) { throw "Rust tests failed: $name" }
    }
    $driver = Join-Path $out 'handshake-driver.exe'
    & $rust --edition=2021 tests/handshake-driver.rs -o $driver
    if ($LASTEXITCODE) { throw 'Driver build failed' }
    node scripts/handshake-test.cjs $driver --delay
    if ($LASTEXITCODE) { throw 'Slow handshake failed' }
    if (!(Test-Path -LiteralPath 'src-tauri/binaries/toolbox-server-x86_64-pc-windows-msvc.exe')) {
        node scripts/build-sidecar.cjs
        if ($LASTEXITCODE) { throw 'Build the Windows x64 MSVC sidecar first' }
    }
    foreach ($features in @('tauri/custom-protocol','isolated-preview,tauri/custom-protocol')) {
        & $cargo check --manifest-path src-tauri/Cargo.toml --locked --offline --target x86_64-pc-windows-msvc --features $features
        if ($LASTEXITCODE) { throw "Tauri check failed: $features" }
    }
} finally { Pop-Location }

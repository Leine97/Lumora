param([Parameter(Mandatory)][ValidateSet("windows", "android", "android-tv")][string]$Platform)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
$prior = $env:RUSTFLAGS
$previousTV = $env:LUMORA_TV
try {
    if ("$HOME$PWD" -match '\s') {
        throw 'Use build and profile paths without spaces for RUSTFLAGS path remapping.'
    }
    $env:RUSTFLAGS = "$prior --remap-path-prefix=$HOME=/build/home --remap-path-prefix=$PWD=/build/lumora".Trim()
    if ($Platform -in 'android','android-tv') {
        $env:LUMORA_TV = if ($Platform -eq 'android-tv') { '1' } else { '0' }
        npx tauri android build --ci --apk --target aarch64 armv7 i686 x86_64
    } else {
        npx tauri build
    }
    if ($LASTEXITCODE) { throw "Lumora build failed ($LASTEXITCODE)" }
    if ($Platform -in 'android','android-tv') {
        $version = (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
        $output = "src-tauri/gen/android/app/build/outputs/apk"
        Copy-Item -LiteralPath "$output/universal/release/app-universal-release-unsigned.apk" -Destination "$output/Lumora_${version}_${Platform}-unsigned.apk"
    }
} finally {
    $env:LUMORA_TV = $previousTV
    $env:RUSTFLAGS = $prior
    Pop-Location
}

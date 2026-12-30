param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$package = Join-Path $PSScriptRoot '../src-tauri/target/vlc-3.0.24.zip'
if (!(Test-Path -LiteralPath $package)) {
    New-Item -ItemType Directory -Force (Split-Path $package) | Out-Null
    Invoke-WebRequest -UseBasicParsing -Uri 'https://api.nuget.org/v3-flatcontainer/videolan.libvlc.windows/3.0.24/videolan.libvlc.windows.3.0.24.nupkg' -OutFile $package
}
if ((Get-FileHash $package).Hash -ne '3DA3F37EE2B2B10E5C788D830A3B513658C36521EA1B0F966ED86EB69F41EF3C') {
    throw 'Unexpected LibVLC package hash'
}
$zip = [IO.Compression.ZipFile]::OpenRead($package)
$stream = [IO.Compression.GZipStream]::new([IO.File]::Create($Destination),[IO.Compression.CompressionLevel]::Optimal)
$out = [IO.BinaryWriter]::new($stream)
try {
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -notmatch '^build/x64/(libvlc(core)?\.dll|plugins/[^/]+/[^/]+\.dll)$') { continue }
        $name = [Text.Encoding]::UTF8.GetBytes($Matches[1])
        $out.Write([int]$name.Length)
        $out.Write($name)
        $out.Write([int]$entry.Length)
        $inputStream = $entry.Open()
        try { $inputStream.CopyTo($stream) } finally { $inputStream.Dispose() }
    }
    $out.Write([int]0)
} finally { $out.Dispose(); $zip.Dispose() }

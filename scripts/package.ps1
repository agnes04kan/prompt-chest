param([string]$OutputDirectory = (Join-Path $PSScriptRoot '..\artifacts'))
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$utf8 = New-Object Text.UTF8Encoding($false)
$version = [IO.File]::ReadAllText((Join-Path $root 'VERSION')).Trim()
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$') { throw 'Invalid VERSION' }
$files = [IO.File]::ReadAllText((Join-Path $root 'release-files.json'), $utf8) | ConvertFrom-Json
$allowed = @()
foreach ($relative in $files) {
    if ([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|[/\\])\.\.([/\\]|$)' -or $relative -match '(^|[/\\])(prompts\.json|backups|\.runtime|\.git)([/\\]|$)') { throw "Unsafe release path: $relative" }
    $absolute = [IO.Path]::GetFullPath((Join-Path $root $relative))
    if (-not $absolute.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Path outside project: $relative" }
    if (-not [IO.File]::Exists($absolute)) { throw "Missing release file: $relative" }
    if ((Get-Item -LiteralPath $absolute).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Links are not release inputs: $relative" }
    $allowed += @{ Relative=$relative; Absolute=$absolute }
}
[IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($OutputDirectory)) | Out-Null
$zipPath = Join-Path ([IO.Path]::GetFullPath($OutputDirectory)) "prompt-chest-$version-windows.zip"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$file = [IO.File]::Open($zipPath,[IO.FileMode]::CreateNew)
try {
    $zip = [IO.Compression.ZipArchive]::new($file,[IO.Compression.ZipArchiveMode]::Create,$true,[Text.Encoding]::UTF8)
    try {
        foreach ($item in $allowed) {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$item.Absolute,('PromptChest/'+$item.Relative.Replace('\','/')),[IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $zip.Dispose() }
} finally { $file.Dispose() }
$hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText(($zipPath+'.sha256'), ($hash+'  '+[IO.Path]::GetFileName($zipPath)+"`n"),$utf8)
Write-Output $zipPath
Write-Output "SHA256: $hash"

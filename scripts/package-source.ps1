param([string]$OutputDirectory = (Join-Path $PSScriptRoot '..\artifacts'))
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$version=[IO.File]::ReadAllText((Join-Path $root 'VERSION')).Trim()
if($version -notmatch '^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$'){throw 'Invalid VERSION'}
$files=@()
$rootFiles=@('.gitignore','.gitattributes','README.md','CHANGELOG.md','CONTRIBUTING.md','LICENSE','FONT-NOTICES.md','VERSION','release-files.json','app.html','cover.svg','preview.html')
foreach($name in $rootFiles){$files+=Get-Item -LiteralPath (Join-Path $root $name)}
$manifest=[IO.File]::ReadAllText((Join-Path $root 'release-files.json'),[Text.Encoding]::UTF8)|ConvertFrom-Json
foreach($name in $manifest|Where-Object {$_ -match '\.(ps1|vbs|cmd|txt)$'}){$files+=Get-Item -LiteralPath (Join-Path $root $name)}
$files+=Get-Item -LiteralPath (Join-Path $root 'data\examples.json')
foreach($directory in @('src','assets','scripts','docs','tests','.github')){
    $files+=Get-ChildItem -LiteralPath (Join-Path $root $directory) -Recurse -File -Force|Where-Object {$_.FullName -notmatch '[/\\](\.tmp|__pycache__)[/\\]' -and $_.Extension -ne '.pyc'}
}
[IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($OutputDirectory))|Out-Null
$zipPath=Join-Path ([IO.Path]::GetFullPath($OutputDirectory)) "prompt-chest-$version-source.zip"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$file=[IO.File]::Open($zipPath,[IO.FileMode]::CreateNew)
try {
    $zip=[IO.Compression.ZipArchive]::new($file,[IO.Compression.ZipArchiveMode]::Create,$true,[Text.Encoding]::UTF8)
    try {
        foreach($source in $files|Sort-Object FullName -Unique){
            if($source.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Source archives do not follow links.'}
            $relative=$source.FullName.Substring($root.Length+1).Replace('\','/')
            if($relative -match '(^|/)(\.runtime|backups|\.git|\.tmp|prompts\.json)(/|$)'){throw "Private source input: $relative"}
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$source.FullName,('prompt-chest/'+$relative),[IO.Compression.CompressionLevel]::Optimal)|Out-Null
        }
    } finally {$zip.Dispose()}
} finally {$file.Dispose()}
$hash=(Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText(($zipPath+'.sha256'),($hash+'  '+[IO.Path]::GetFileName($zipPath)+"`n"),(New-Object Text.UTF8Encoding($false)))
Write-Output $zipPath
Write-Output "SHA256: $hash"

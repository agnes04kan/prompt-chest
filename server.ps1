param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
$dataPath = Join-Path $root 'data\prompts.json'
$examplePath = Join-Path $root 'data\examples.json'
$backupDir = Join-Path $root 'backups'
$runtimeDir = Join-Path $root '.runtime'
[IO.Directory]::CreateDirectory($runtimeDir) | Out-Null
[IO.Directory]::CreateDirectory($backupDir) | Out-Null
$sessionPath = Join-Path $runtimeDir 'session.json'
$folderHash = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($utf8.GetBytes($root))).Replace('-','')
$mutex = New-Object Threading.Mutex($false, ('Local\PromptChest_' + $folderHash))
$ownsMutex = $false
$listener = $null
function Send-Response($context, [int]$status, [string]$contentType, [string]$body) {
    $bytes = $utf8.GetBytes($body)
    $context.Response.StatusCode = $status
    $context.Response.ContentType = $contentType
    $context.Response.Headers['Cache-Control'] = 'no-store'
    $context.Response.Headers['X-Content-Type-Options'] = 'nosniff'
    $context.Response.ContentLength64 = $bytes.Length
    try { $context.Response.OutputStream.Write($bytes, 0, $bytes.Length) } finally { $context.Response.Close() }
}
function Read-Archive {
    $raw = [IO.File]::ReadAllText($dataPath, $utf8)
    $parsed = $raw | ConvertFrom-Json
    if ($null -eq $parsed.items -or $null -eq $parsed.workflows) { throw 'Archive has no items or workflows.' }
    return @{ raw = $raw; value = $parsed }
}
function Read-Examples {
    $raw = [IO.File]::ReadAllText($examplePath, $utf8)
    $parsed = $raw | ConvertFrom-Json
    if ($parsed.schemaVersion -ne 2 -or $null -eq $parsed.items -or $null -eq $parsed.workflows) { throw 'Invalid example archive.' }
    foreach ($item in $parsed.items) { if ($item.content -isnot [string]) { throw 'Invalid example Entry.' } }
    foreach ($workflow in $parsed.workflows) { foreach ($step in $workflow.steps) { if ($step.content -isnot [string]) { throw 'Invalid example step.' } } }
    return @{ raw=$raw; value=$parsed }
}
function Initialize-ExampleArchive {
    if (Test-Path -LiteralPath $dataPath) { return }
    $example = Read-Examples
    $example.value.libraryId = 'chest-' + [guid]::NewGuid().ToString('N')
    $example.value.savedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $bytes = $utf8.GetBytes(($example.value | ConvertTo-Json -Depth 100 -Compress))
    [IO.Directory]::CreateDirectory((Split-Path -Parent $dataPath)) | Out-Null
    $stream = [IO.File]::Open($dataPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
}
function Add-ZipText($zip, [string]$name, [string]$text) {
    $entry = $zip.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
    $stream = $entry.Open()
    try { $bytes=$utf8.GetBytes($text); $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
}
function Add-ShareFiles($zip, [string]$prefix) {
    $example = Read-Examples
    $example.value.libraryId = 'chest-share-' + [guid]::NewGuid().ToString('N')
    $seed = ($example.value | ConvertTo-Json -Depth 100 -Compress).Replace('<','\u003c')
    $html = [IO.File]::ReadAllText((Join-Path $root 'app.html'), $utf8)
    $pattern = '(?ms)^\s*<script\b[^>]*\bid="seed"[^>]*>.*?</script>'
    $seedMatches = [regex]::Matches($html,$pattern)
    if ($seedMatches.Count -ne 1) { throw 'Cannot safely replace embedded archive for sharing.' }
    $match = $seedMatches[0]
    $html = $html.Substring(0,$match.Index) + '<script type="application/json" id="seed">' + $seed + '</script>' + $html.Substring($match.Index+$match.Length)
    Add-ZipText $zip ($prefix+'app.html') $html
    Add-ZipText $zip ($prefix+'data/examples.json') $example.raw
    # The same explicit allowlist is used by the release packager and in-app sharing.
    $releaseFiles = [IO.File]::ReadAllText((Join-Path $root 'release-files.json'), $utf8) | ConvertFrom-Json
    foreach ($name in $releaseFiles) {
        if ($name -eq 'app.html' -or $name -eq 'data/examples.json') { continue }
        if ([IO.Path]::IsPathRooted($name) -or $name -match '(^|[/\\])\.\.([/\\]|$)' -or $name -match '(^|[/\\])(prompts\.json|backups|\.runtime|\.git)([/\\]|$)') { throw 'Unsafe sharing file list.' }
        $source = [IO.Path]::GetFullPath((Join-Path $root $name))
        if (-not $source.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Sharing path is outside the program folder.' }
        if ((Get-Item -LiteralPath $source).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Sharing does not include linked files.' }
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $source, ($prefix+$name.Replace('\','/')), [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
}
function Add-PortableDirectory($zip, [string]$directory, [string]$prefix) {
    foreach ($entry in Get-ChildItem -LiteralPath $directory -Force) {
        if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
        if ($directory -eq $root -and $entry.Name -eq '.runtime') { continue }
        if (-not $entry.PSIsContainer -and $entry.Name -like 'write-*.tmp') { continue }
        $name = $prefix + $entry.Name
        if ($entry.PSIsContainer) {
            $zip.CreateEntry($name + '/') | Out-Null
            Add-PortableDirectory $zip $entry.FullName ($name + '/')
        } else {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $entry.FullName, $name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    }
}
function Send-PortableZip($context, [switch]$ExampleOnly) {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $temporaryZip = Join-Path ([IO.Path]::GetTempPath()) ('prompt-chest-' + [guid]::NewGuid().ToString('N') + '.zip')
    try {
        $file = [IO.File]::Open($temporaryZip, [IO.FileMode]::CreateNew)
        try {
            $zip = [IO.Compression.ZipArchive]::new($file, [IO.Compression.ZipArchiveMode]::Create, $true, [Text.Encoding]::UTF8)
            try {
                $prefix = (Split-Path -Leaf $root) + '/'
                if ($ExampleOnly) { Add-ShareFiles $zip $prefix } else { Add-PortableDirectory $zip $root $prefix }
            } finally { $zip.Dispose() }
        } finally { $file.Dispose() }
        $stream = [IO.File]::OpenRead($temporaryZip)
        try {
            $context.Response.StatusCode = 200
            $context.Response.ContentType = 'application/zip'
            $context.Response.Headers['Cache-Control'] = 'no-store'
            $context.Response.Headers['X-Content-Type-Options'] = 'nosniff'
            $context.Response.Headers['Content-Disposition'] = 'attachment; filename="PromptChest-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip"'
            $context.Response.ContentLength64 = $stream.Length
            $stream.CopyTo($context.Response.OutputStream)
        } finally { $stream.Dispose(); $context.Response.Close() }
    } finally { if (Test-Path -LiteralPath $temporaryZip) { Remove-Item -LiteralPath $temporaryZip } }
}
try {
    try { $ownsMutex = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) {
        for ($attempt = 0; $attempt -lt 30; $attempt++) {
            if (Test-Path -LiteralPath $sessionPath) {
                try {
                    $session = [IO.File]::ReadAllText($sessionPath, $utf8) | ConvertFrom-Json
                    $health = Invoke-RestMethod -Uri ($session.url + 'api/health') -TimeoutSec 2
                    if ($health.folder -eq $folderHash) { if (-not $NoBrowser) { Start-Process $session.url }; exit 0 }
                } catch {}
            }
            Start-Sleep -Milliseconds 200
        }
        throw 'The app is already starting. Try again in a few seconds.'
    }
    Initialize-ExampleArchive
    $initial = Read-Archive
    $libraryId = $initial.value.libraryId
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $randomBytes = New-Object byte[] 32
    $rng.GetBytes($randomBytes)
    $token = [Convert]::ToBase64String($randomBytes)
    $rng.Dispose()
    for ($port = 17862; $port -lt 17892; $port++) {
        $listener = New-Object Net.HttpListener
        $url = 'http://localhost:' + $port + '/'
        $listener.Prefixes.Add($url)
        try { $listener.Start(); break } catch { $listener.Close(); $listener = $null }
    }
    if ($null -eq $listener) { throw 'Cannot open a local port (17862-17891).' }
    $session = @{ url=$url; pid=$PID; folder=$folderHash }
    [IO.File]::WriteAllText($sessionPath, ($session | ConvertTo-Json -Compress), $utf8)
    if (-not $NoBrowser) { Start-Process $url }
    $running = $true
    while ($running) {
        $context = $listener.GetContext()
        try {
            $request = $context.Request
            $route = $request.Url.AbsolutePath
            if ($request.Url.Host -ne 'localhost') { Send-Response $context 403 'text/plain' 'Local access only'; continue }
            if ($request.HttpMethod -eq 'GET' -and $route -eq '/api/health') {
                Send-Response $context 200 'application/json; charset=utf-8' (@{ folder=$folderHash } | ConvertTo-Json -Compress)
            } elseif ($request.HttpMethod -eq 'GET' -and $route -eq '/') {
                $html = [IO.File]::ReadAllText((Join-Path $root 'app.html'), $utf8)
                $bridge = '<script id="desktop-bridge">window.CHEST_DESKTOP=' + (@{token=$token;folder=$folderHash} | ConvertTo-Json -Compress) + ';</script>'
                $html = $html.Replace('<script>''use strict'';', $bridge + '<script>''use strict'';')
                Send-Response $context 200 'text/html; charset=utf-8' $html
            } elseif ($route.StartsWith('/api/')) {
                if ($request.Headers['X-Chest-Token'] -ne $token) { Send-Response $context 403 'application/json' '{"error":"Access denied"}'; continue }
                if ($request.HttpMethod -eq 'GET' -and $route -eq '/api/data') {
                    $archive = Read-Archive
                    Send-Response $context 200 'application/json; charset=utf-8' $archive.raw
                } elseif ($request.HttpMethod -eq 'GET' -and $route -eq '/api/zip') {
                    $archive = Read-Archive
                    if ($request.Headers['X-Chest-Revision'] -ne [string]$archive.value.savedAt) {
                        Send-Response $context 409 'application/json' '{"error":"Archive changed. Reload before downloading ZIP."}'
                        continue
                    }
                    Send-PortableZip $context
                } elseif ($request.HttpMethod -eq 'GET' -and $route -eq '/api/share-zip') {
                    Send-PortableZip $context -ExampleOnly
                } elseif ($request.HttpMethod -eq 'POST' -and $route -eq '/api/save') {
                    if ($request.ContentLength64 -gt 52428800) { throw 'Archive exceeds 50 MB.' }
                    $reader = New-Object IO.StreamReader($request.InputStream, $utf8)
                    try { $envelope = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
                    $archive = Read-Archive
                    if ([long]$envelope.baseRevision -ne [long]$archive.value.savedAt) {
                        Send-Response $context 409 'application/json' '{"error":"Archive changed in another window. Export this window before reloading."}'
                        continue
                    }
                    $next = $envelope.json | ConvertFrom-Json
                    if ($null -eq $next.items -or $null -eq $next.workflows -or $next.libraryId -ne $libraryId -or [long]$next.savedAt -le [long]$archive.value.savedAt) { throw 'Invalid archive or revision.' }
                    foreach ($item in $next.items) { if ($item.content -isnot [string]) { throw 'Invalid prompt text.' } }
                    foreach ($workflow in $next.workflows) { foreach ($step in $workflow.steps) { if ($step.content -isnot [string]) { throw 'Invalid step text.' } } }
                    $temporary = Join-Path (Split-Path $dataPath) ('write-' + [guid]::NewGuid().ToString('N') + '.tmp')
                    $backup = Join-Path $backupDir ((Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + [guid]::NewGuid().ToString('N').Substring(0,6) + '.json')
                    try {
                        $bytes = $utf8.GetBytes([string]$envelope.json)
                        $stream = New-Object IO.FileStream($temporary, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
                        try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
                        [IO.File]::Replace($temporary, $dataPath, $backup)
                    } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary } }
                    Send-Response $context 200 'application/json' ('{"savedAt":' + [long]$next.savedAt + '}')
                } elseif ($request.HttpMethod -eq 'POST' -and $route -eq '/api/shutdown') {
                    Send-Response $context 200 'application/json' '{"ok":true}'
                    $running = $false
                } else { Send-Response $context 404 'application/json' '{"error":"Not found"}' }
            } else { Send-Response $context 404 'text/plain' 'Not found' }
        } catch {
            try { Send-Response $context 500 'application/json; charset=utf-8' (@{error=$_.Exception.Message} | ConvertTo-Json -Compress) } catch {}
        }
    }
} catch {
    [IO.File]::WriteAllText((Join-Path $runtimeDir 'startup-error.txt'), $_.Exception.ToString(), $utf8)
    if (-not $NoBrowser) {
        Add-Type -AssemblyName PresentationFramework
        [Windows.MessageBox]::Show('Cannot start Prompt Chest. See .runtime\startup-error.txt in the app folder.', 'Prompt Chest') | Out-Null
    }
    throw
} finally {
    if ($listener) { $listener.Close() }
    if ($ownsMutex) {
        if (Test-Path -LiteralPath $sessionPath) { Remove-Item -LiteralPath $sessionPath }
        $mutex.ReleaseMutex()
    }
    $mutex.Dispose()
}

param([switch]$RequireSupported)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$utf8=New-Object Text.UTF8Encoding($false)
if (-not [Net.HttpListener]::IsSupported) {
    if ($RequireSupported) { throw 'HttpListener is unavailable in this execution environment.' }
    Write-Output 'SKIP: HttpListener unavailable. Run in an ordinary Windows PowerShell session.'
    exit 0
}
function Assert-True([bool]$condition,[string]$message) { if(-not $condition){throw $message}; Write-Output "PASS: $message" }
function Status-Of([scriptblock]$action) {
    try { $response=& $action; return [int]$response.StatusCode }
    catch { if($_.Exception.Response){return [int]$_.Exception.Response.StatusCode}; throw }
}
$work=Join-Path $PSScriptRoot ('.tmp\server-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($work)|Out-Null
$logRoot=$work+'-logs'
[IO.Directory]::CreateDirectory($logRoot)|Out-Null
$files=[IO.File]::ReadAllText((Join-Path $root 'release-files.json'),$utf8)|ConvertFrom-Json
foreach($name in $files){$destination=Join-Path $work $name;[IO.Directory]::CreateDirectory((Split-Path -Parent $destination))|Out-Null;Copy-Item -LiteralPath (Join-Path $root $name) -Destination $destination}
function Start-TestServer {
    $arguments=@('-NoProfile','-File',('"'+(Join-Path $work 'server.ps1')+'"'),'-NoBrowser')
    $script:serverProcess=Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logRoot 'stdout.log') -RedirectStandardError (Join-Path $logRoot 'stderr.log')
    for($attempt=0;$attempt -lt 60;$attempt++){
        $sessionPath=Join-Path $work '.runtime\session.json'
        if(Test-Path -LiteralPath $sessionPath){
            try{$session=[IO.File]::ReadAllText($sessionPath,$utf8)|ConvertFrom-Json;if($session.pid -eq $serverProcess.Id){$script:url=$session.url;$health=Invoke-RestMethod -Uri ($url+'api/health') -TimeoutSec 2;return}}catch{}
        }
        if($serverProcess.HasExited){throw ('Server exited: '+[IO.File]::ReadAllText((Join-Path $logRoot 'stderr.log')))}
        Start-Sleep -Milliseconds 100
    }
    throw 'Test server did not start.'
}
function Read-Bridge {
    $html=(Invoke-WebRequest -UseBasicParsing -Uri $url).Content
    $bridge=[regex]::Match($html,'window\.CHEST_DESKTOP=(\{.*?\});').Groups[1].Value|ConvertFrom-Json
    $script:headers=@{'X-Chest-Token'=$bridge.token}
}
try {
    Start-TestServer;Read-Bridge
    $data=Invoke-RestMethod -Uri ($url+'api/data') -Headers $headers
    Assert-True ($data.items.Count -eq 6 -and $data.workflows.Count -eq 2) 'clean start initializes the example archive'
    Assert-True ($data.libraryId -ne 'prompt-chest-examples-v1') 'portable folder gets its own library identity'
    $status=Status-Of { Invoke-WebRequest -UseBasicParsing -Uri ($url+'api/data') }
    Assert-True ($status -eq 403) 'unauthenticated API access is rejected'
    $before=[long]$data.savedAt
    $data.items[0].content+="`nPRIVATE-INTEGRATION-SENTINEL"
    $data.savedAt=$before+1
    $envelope=@{baseRevision=$before;json=($data|ConvertTo-Json -Depth 100 -Compress)}|ConvertTo-Json -Compress
    $response=Invoke-RestMethod -Uri ($url+'api/save') -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ($utf8.GetBytes($envelope))
    Assert-True ($response.savedAt -eq $before+1) 'save writes a new revision'
    $backups=@(Get-ChildItem -LiteralPath (Join-Path $work 'backups') -File)
    Assert-True ($backups.Count -eq 1) 'save creates one previous-version backup'
    $status=Status-Of {Invoke-WebRequest -UseBasicParsing -Uri ($url+'api/save') -Method Post -Headers $headers -ContentType 'application/json' -Body ($utf8.GetBytes($envelope))}
    Assert-True ($status -eq 409) 'stale revision cannot overwrite current data'
    $invalid=@{baseRevision=$before+1;json='{"items":[],"workflows":[],"libraryId":"wrong","savedAt":9999999999999}'}|ConvertTo-Json -Compress
    $status=Status-Of {Invoke-WebRequest -UseBasicParsing -Uri ($url+'api/save') -Method Post -Headers $headers -ContentType 'application/json' -Body ($utf8.GetBytes($invalid))}
    Assert-True ($status -eq 500) 'invalid library identity cannot overwrite the archive'
    $status=Status-Of {Invoke-WebRequest -UseBasicParsing -Uri ($url+'api/zip') -Headers $headers}
    Assert-True ($status -eq 409) 'full ZIP refuses a missing or stale revision'
    $fullHeaders=$headers.Clone();$fullHeaders['X-Chest-Revision']=[string]($before+1)
    $fullPath=Join-Path (Split-Path -Parent $work) ((Split-Path -Leaf $work)+'-full.zip')
    Invoke-WebRequest -UseBasicParsing -Uri ($url+'api/zip') -Headers $fullHeaders -OutFile $fullPath
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $fullZip=[IO.Compression.ZipFile]::OpenRead($fullPath)
    try {
        Assert-True (@($fullZip.Entries|Where-Object {$_.FullName.EndsWith('/data/prompts.json')}).Count -eq 1) 'full backup ZIP includes the personal archive'
        Assert-True (@($fullZip.Entries|Where-Object {$_.FullName -match '/backups/.+\.json$'}).Count -eq 1 -and -not @($fullZip.Entries|Where-Object {$_.FullName -match '/\.runtime/'}).Count) 'full backup ZIP includes history and excludes runtime state'
    } finally {$fullZip.Dispose()}
    $zipPath=Join-Path $work 'share-test.zip'
    Invoke-WebRequest -UseBasicParsing -Uri ($url+'api/share-zip') -Headers $headers -OutFile $zipPath
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip=[IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        Assert-True ($zip.Entries.Count -eq $files.Count) 'share package follows the exact release allowlist'
        Assert-True (-not @($zip.Entries|Where-Object {$_.FullName -match 'prompts\.json|backups/|\.runtime/'}).Count) 'share package contains no private archive, backup, or runtime files'
        $htmlEntry=$zip.Entries|Where-Object {$_.FullName.EndsWith('/app.html')}
        $reader=New-Object IO.StreamReader($htmlEntry.Open(),$utf8)
        try{$sharedHtml=$reader.ReadToEnd()}finally{$reader.Dispose()}
        Assert-True (-not $sharedHtml.Contains('PRIVATE-INTEGRATION-SENTINEL')) 'shared HTML contains examples instead of personal data'
    } finally {$zip.Dispose()}
    Invoke-RestMethod -Uri ($url+'api/shutdown') -Method Post -Headers $headers|Out-Null
    $serverProcess.WaitForExit(5000)|Out-Null
    Start-TestServer;Read-Bridge
    $restored=Invoke-RestMethod -Uri ($url+'api/data') -Headers $headers
    Assert-True ($restored.items[0].content.Contains('PRIVATE-INTEGRATION-SENTINEL')) 'saved data survives service restart'
    Assert-True (@(Get-ChildItem -LiteralPath (Join-Path $work 'backups') -File).Count -eq 1) 'restart does not overwrite data or create a spurious backup'
    Write-Output 'All server integration checks passed. Test files are retained in tests/.tmp for inspection.'
} finally {
    if($url -and $headers){try{Invoke-RestMethod -Uri ($url+'api/shutdown') -Method Post -Headers $headers -TimeoutSec 2|Out-Null}catch{}}
    if($serverProcess -and -not $serverProcess.HasExited){$serverProcess.WaitForExit(3000)|Out-Null;if(-not $serverProcess.HasExited){Stop-Process -Id $serverProcess.Id}}
}

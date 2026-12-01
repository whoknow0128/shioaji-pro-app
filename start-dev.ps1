# Shioaji Pro App — 一鍵啟動開發服務腳本 (Windows PowerShell 5.1+)
$ErrorActionPreference = "Stop"
if ($PSScriptRoot) { Set-Location $PSScriptRoot } else { Set-Location (Get-Location) }
$ScriptDir = (Get-Location).Path

$ApiPort = 21322
$WebPort = 5173
$HealthUrl = "http://127.0.0.1:$ApiPort/api/v1/health"
$InfoUrl = "http://127.0.0.1:$ApiPort/api/v1/info"
$WebUrl = "http://127.0.0.1:$WebPort/"

function ConvertTo-CanonVersion([string]$Version) {
    $raw = if ($null -eq $Version) { "" } else { $Version }
    $s = $raw.Trim().TrimStart('v', 'V').ToLowerInvariant()
    if ($s -match '^(\d+(?:\.\d+)*)[.-]?(a|b|rc|alpha|beta)[.-]?(\d+)$') {
        $tag = switch ($Matches[2]) {
            { $_ -in 'a', 'alpha' } { 'alpha' }
            { $_ -in 'b', 'beta' } { 'beta' }
            default { 'rc' }
        }
        return "$($Matches[1])-$tag.$([int]$Matches[3])"
    }
    return $s
}

function Find-AppBrowser {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
    )
    foreach ($path in $candidates) {
        if ($path -and (Test-Path $path)) { return $path }
    }
    foreach ($cmd in @("msedge", "chrome")) {
        $found = Get-Command $cmd -ErrorAction SilentlyContinue
        if ($found) { return $found.Source }
    }
    return $null
}

function Open-TerminalWindow([string]$Url, [string]$BrowserPath) {
    if ($BrowserPath) {
        Start-Process -FilePath $BrowserPath -ArgumentList "--app=$Url"
    } else {
        Start-Process $Url
    }
}

function Get-CliShioajiVersion {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = (& shioaji --version 2>&1 | Out-String)
        if ($out -match '(?m)^shioaji\s+(\S+)') { return $Matches[1] }
    } catch {}
    finally { $ErrorActionPreference = $prev }
    return ""
}

function Invoke-NativeChecked([scriptblock]$Action) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $Action
        return $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
}

$ExpectedVersionRaw = ""
$VersionFile = Join-Path $ScriptDir "SHIOAJI_VERSION"
if (Test-Path $VersionFile) {
    $ExpectedVersionRaw = (Get-Content -Path $VersionFile -Raw -Encoding UTF8).Trim()
}
$ExpectedVersion = ConvertTo-CanonVersion $ExpectedVersionRaw
$ExpectedPipVersion = $ExpectedVersionRaw.TrimStart('v', 'V')

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Shioaji Pro App 服務啟動程序" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# 0. 環境前置檢查（首次 clone 後自動補齊 node_modules / .env / shioaji CLI）
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "[✗] 找不到 Node.js，請先安裝 Node.js 20+：https://nodejs.org/" -ForegroundColor Red
    exit 1
}

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    if (Get-Command corepack -ErrorAction SilentlyContinue) {
        Write-Host "[*] 找不到 pnpm，嘗試透過 corepack 啟用..." -ForegroundColor Yellow
        [void](Invoke-NativeChecked { & corepack enable })
    }
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        Write-Host "[✗] 找不到 pnpm，請先執行：npm install -g pnpm" -ForegroundColor Red
        exit 1
    }
}

if (-not (Test-Path (Join-Path $ScriptDir "node_modules"))) {
    Write-Host "[*] 首次啟動：偵測到缺少 node_modules，正在執行 pnpm install..." -ForegroundColor Yellow
    $exitCode = Invoke-NativeChecked { & pnpm install }
    if ($exitCode -ne 0) {
        Write-Host "[✗] pnpm install 失敗，請確認網路與 pnpm 設定後重試。" -ForegroundColor Red
        exit 1
    }
}

$EnvFile = Join-Path $ScriptDir ".env"
$EnvExampleFile = Join-Path $ScriptDir ".env.example"
if (-not (Test-Path $EnvFile)) {
    if (Test-Path $EnvExampleFile) {
        Copy-Item -Path $EnvExampleFile -Destination $EnvFile
        Write-Host "[!] 已建立 .env（從 .env.example 複製）。" -ForegroundColor Yellow
    } else {
        Write-Host "[✗] 找不到 .env 與 .env.example，無法啟動 Shioaji API Server。" -ForegroundColor Red
        exit 1
    }
    Write-Host "    請先編輯 .env 填入你的 SJ_API_KEY 與 SJ_SEC_KEY，再重新執行本腳本。" -ForegroundColor Yellow
    exit 1
}

$envText = Get-Content -Path $EnvFile -Raw -Encoding UTF8
if ($envText -match 'SJ_API_KEY=your_api_key_here' -or $envText -match 'SJ_SEC_KEY=your_secret_key_here') {
    Write-Host "[!] 偵測到 .env 仍為範例佔位金鑰，請先填入你的 SJ_API_KEY 與 SJ_SEC_KEY 後再重試。" -ForegroundColor Yellow
    exit 1
}

$shioajiCmd = Get-Command shioaji -ErrorAction SilentlyContinue
$cliVerRaw = if ($shioajiCmd) { Get-CliShioajiVersion } else { "" }

$needCliInstall = (-not $shioajiCmd)
$cliMismatch = $shioajiCmd -and $ExpectedVersion -and $cliVerRaw -and ((ConvertTo-CanonVersion $cliVerRaw) -ne $ExpectedVersion)
if ($cliMismatch) {
    Write-Host "[!] 目前 shioaji CLI 版本為 $cliVerRaw，專案需求為 $ExpectedVersionRaw。" -ForegroundColor Yellow
    $ans = Read-Host "是否立即自動更新為 shioaji / shioaji-cli $ExpectedPipVersion？(Y/n)"
    if (-not $ans -or $ans -match '^[Yy]') {
        $needCliInstall = $true
    }
}

if ($needCliInstall) {
    if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
        Write-Host "[✗] 找不到 Python 與 shioaji CLI，請先安裝 Python 3 或手動安裝 shioaji-cli $ExpectedPipVersion。" -ForegroundColor Red
        exit 1
    }
    # 若舊的 CLI daemon 正在執行，先停止以免覆寫 shioaji.exe 時被鎖定
    $oldListen = Get-NetTCPConnection -LocalPort $ApiPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($oldListen) {
        $oldProc = Get-Process -Id $oldListen.OwningProcess -ErrorAction SilentlyContinue
        if ($oldProc -and ($oldProc.ProcessName -like "shioaji*") -and (-not ($oldProc.Path -like "*\Shioaji Pro\*"))) {
            Write-Host "[*] 正在停止舊版 shioaji CLI 服務 (PID: $($oldProc.Id))..." -ForegroundColor Yellow
            [void](Invoke-NativeChecked { & shioaji server stop *> $null })
            Start-Sleep -Seconds 1
            if (Get-Process -Id $oldProc.Id -ErrorAction SilentlyContinue) {
                Stop-Process -Id $oldProc.Id -Force -ErrorAction SilentlyContinue
                Start-Sleep -Seconds 1
            }
        }
    }
    $pkgSpecs = if ($ExpectedPipVersion) {
        @("shioaji==$ExpectedPipVersion", "shioaji-cli==$ExpectedPipVersion")
    } else {
        @("shioaji", "shioaji-cli")
    }
    Write-Host "[*] 正在安裝/更新 $($pkgSpecs -join ' ')..." -ForegroundColor Yellow
    $pipExit = Invoke-NativeChecked { & python -m pip install --upgrade @pkgSpecs }
    if ($pipExit -ne 0) {
        Write-Host "[✗] 安裝 shioaji-cli 失敗，請手動執行：python -m pip install --upgrade $($pkgSpecs -join ' ')" -ForegroundColor Red
        exit 1
    }
}

# 1. 檢查並啟動 Shioaji API Server (Port 21322)
$needStart = $true
$apiListen = Get-NetTCPConnection -LocalPort $ApiPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($apiListen) {
    $listenPid = $apiListen.OwningProcess
    $proc = Get-Process -Id $listenPid -ErrorAction SilentlyContinue
    $procName = $proc.ProcessName
    $procPath = $proc.Path
    $isDesktopSidecar = $procPath -and ($procPath -like "*\Shioaji Pro\*")
    $isCliServer = ($procName -like "shioaji*") -and (-not $isDesktopSidecar)

    $healthy = $false
    $actualVersionRaw = ""
    try {
        $health = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 3 -ErrorAction Stop
        $actualVersionRaw = [string]$health.version
        if (-not $actualVersionRaw) {
            $info = Invoke-RestMethod -Uri $InfoUrl -TimeoutSec 2 -ErrorAction SilentlyContinue
            $actualVersionRaw = [string]$info.version
        }
        $versionOk = (-not $ExpectedVersion) -or ((ConvertTo-CanonVersion $actualVersionRaw) -eq $ExpectedVersion)
        if ($health.status -eq "healthy" -and -not $health.token_stale -and $versionOk) {
            $healthy = $true
        }
    } catch {
        $healthy = $false
    }

    if ($healthy) {
        $verNote = if ($actualVersionRaw) { "v$actualVersionRaw, " } else { "" }
        Write-Host "[✓] Shioaji API Server 已在 127.0.0.1:$ApiPort 健康運行中 ($($verNote)PID: $listenPid)" -ForegroundColor Green
        $needStart = $false
    } elseif (-not $isCliServer) {
        $ownerLabel = if ($isDesktopSidecar) { "Shioaji Pro 桌面版 ($procPath)" } else { "$procName ($procPath)" }
        Write-Host "[✗] Port $ApiPort 目前被 $ownerLabel (PID: $listenPid) 佔用，且未通過健康／版本檢查 (需求: $ExpectedVersionRaw)。" -ForegroundColor Red
        Write-Host "    為避免誤關桌面版或其他服務，請先手動關閉它後再重試。" -ForegroundColor Yellow
        exit 1
    } else {
        $reason = if ($actualVersionRaw -and $ExpectedVersion -and ((ConvertTo-CanonVersion $actualVersionRaw) -ne $ExpectedVersion)) {
            "版本不符 (目前: $actualVersionRaw, 需求: $ExpectedVersionRaw)"
        } else {
            "狀態異常或 Token 已過期"
        }
        Write-Host "[!] 偵測到 CLI Shioaji API Server $reason (PID: $listenPid)，正在重新啟動..." -ForegroundColor Yellow
        [void](Invoke-NativeChecked { & shioaji server stop *> $null })
        Start-Sleep -Seconds 1
        if (Get-Process -Id $listenPid -ErrorAction SilentlyContinue) {
            Stop-Process -Id $listenPid -Force -ErrorAction SilentlyContinue
            Start-Sleep -Seconds 2
        }
    }
}

if ($needStart) {
    if ($ExpectedVersion) {
        $cliVer = Get-CliShioajiVersion
        if ($cliVer -and ((ConvertTo-CanonVersion $cliVer) -ne $ExpectedVersion)) {
            Write-Host "[!] 警告：本機 shioaji CLI 版本為 $cliVer，與專案 SHIOAJI_VERSION ($ExpectedVersionRaw) 不符，美股等新功能可能失敗。" -ForegroundColor Yellow
        }
    }

    Write-Host "[*] 正在啟動 Shioaji API Server (127.0.0.1:$ApiPort)..." -ForegroundColor Yellow
    $env:SJ_BIND_ADDR = "127.0.0.1:$ApiPort"
    $env:SJ_HTTP_ADDR = "127.0.0.1:$ApiPort"
    Start-Process -FilePath "shioaji" -ArgumentList "server", "start", "--no-open" -WorkingDirectory $ScriptDir -WindowStyle Minimized

    # 等待 API Server 就緒且健康 (最多等待 20 秒)
    $ready = $false
    $startedVer = ""
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $health = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 2 -ErrorAction Stop
            if ($health.status -eq "healthy") {
                $startedVer = [string]$health.version
                $ready = $true
                break
            }
        } catch {
            # 繼續等待
        }
    }

    if ($ready) {
        $verText = if ($startedVer) { " (v$startedVer)" } else { "" }
        Write-Host "[✓] Shioaji API Server 啟動成功且連線健康$verText！" -ForegroundColor Green
    } else {
        Write-Host "[!] Shioaji API Server 尚未就緒或健康檢查未通過，請檢查 .env 憑證與金鑰設定。" -ForegroundColor Red
    }
}

# 2. 檢查並啟動前端 Vite 開發伺服器 (Port 5173)，以獨立視窗開啟
$appBrowser = Find-AppBrowser
$webListening = Get-NetTCPConnection -LocalPort $WebPort -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -gt 0 }
if ($webListening) {
    $webPid = ($webListening | Select-Object -First 1).OwningProcess
    Write-Host "[✓] 前端 Vite 伺服器已在 $WebUrl 運行中 (PID: $webPid)" -ForegroundColor Green
    Write-Host "[*] 正在開啟視窗: $WebUrl" -ForegroundColor Cyan
    Open-TerminalWindow -Url $WebUrl -BrowserPath $appBrowser
} else {
    Write-Host "[*] 正在啟動前端 Vite 開發伺服器 ($WebUrl)..." -ForegroundColor Yellow
    # 等待 5173 就緒後以獨立視窗打開
    Start-Job -ScriptBlock {
        param($url, $port, $browser)
        for ($i = 0; $i -lt 60; $i++) {
            $tcp = $null
            try {
                $tcp = New-Object System.Net.Sockets.TcpClient
                $iar = $tcp.BeginConnect("127.0.0.1", $port, $null, $null)
                if ($iar.AsyncWaitHandle.WaitOne(250, $false) -and $tcp.Connected) {
                    $tcp.EndConnect($iar)
                    $tcp.Close()
                    break
                }
            } catch {}
            if ($tcp) { $tcp.Dispose() }
            Start-Sleep -Milliseconds 250
        }
        if ($browser) {
            Start-Process -FilePath $browser -ArgumentList "--app=$url"
        } else {
            Start-Process $url
        }
    } -ArgumentList $WebUrl, $WebPort, $appBrowser | Out-Null

    # 在當前視窗執行 pnpm dev (按 Ctrl+C 可停止前端)
    pnpm dev
}

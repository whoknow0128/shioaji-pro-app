# Shioaji Pro App — 一鍵啟動開發服務腳本 (Windows PowerShell)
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

$ExpectedVersionRaw = ""
$VersionFile = Join-Path $ScriptDir "SHIOAJI_VERSION"
if (Test-Path $VersionFile) {
    $ExpectedVersionRaw = (Get-Content -Path $VersionFile -Raw -Encoding UTF8).Trim()
}
$ExpectedVersion = ConvertTo-CanonVersion $ExpectedVersionRaw

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Shioaji Pro App 服務啟動程序" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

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
        try { & shioaji server stop *> $null } catch {}
        Start-Sleep -Seconds 1
        if (Get-Process -Id $listenPid -ErrorAction SilentlyContinue) {
            Stop-Process -Id $listenPid -Force -ErrorAction SilentlyContinue
            Start-Sleep -Seconds 2
        }
    }
}

if ($needStart) {
    if ($ExpectedVersion) {
        try {
            $cliOut = (& shioaji --version 2>$null | Out-String)
            if ($cliOut -match 'shioaji\s+(\S+)') {
                $cliVer = $Matches[1]
                if ((ConvertTo-CanonVersion $cliVer) -ne $ExpectedVersion) {
                    Write-Host "[!] 警告：本機 shioaji CLI 版本為 $cliVer，與專案 SHIOAJI_VERSION ($ExpectedVersionRaw) 不符，美股等新功能可能失敗。" -ForegroundColor Yellow
                }
            }
        } catch {}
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

# 2. 檢查並啟動前端 Vite 開發伺服器 (Port 5173)
$webListening = Get-NetTCPConnection -LocalPort $WebPort -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -gt 0 }
if ($webListening) {
    $webPid = ($webListening | Select-Object -First 1).OwningProcess
    Write-Host "[✓] 前端 Vite 伺服器已在 $WebUrl 運行中 (PID: $webPid)" -ForegroundColor Green
    Write-Host "[*] 正在開啟瀏覽器: $WebUrl" -ForegroundColor Cyan
    Start-Process $WebUrl
} else {
    Write-Host "[*] 正在啟動前端 Vite 開發伺服器 ($WebUrl)..." -ForegroundColor Yellow
    # 延遲 2 秒後自動打開瀏覽器
    Start-Job -ScriptBlock {
        param($url)
        Start-Sleep -Seconds 2
        Start-Process $url
    } -ArgumentList $WebUrl | Out-Null

    # 在當前視窗執行 pnpm dev (按 Ctrl+C 可停止前端)
    pnpm dev
}

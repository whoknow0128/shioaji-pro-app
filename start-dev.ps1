# Shioaji Pro App — 一鍵啟動開發服務腳本 (Windows PowerShell 5.1+)
# 用法：start-dev.bat [-NoOpen | --no-open | -NoBrowser]
param(
    [Alias("NoBrowser")]
    [switch]$NoOpen,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraArgs
)
$ErrorActionPreference = "Stop"
if ($ExtraArgs) {
    foreach ($arg in $ExtraArgs) {
        if ($arg -in @("--no-open", "-no-open", "/no-open", "--no-browser", "-no-browser")) {
            $NoOpen = $true
        } else {
            Write-Host "[✗] 不支援的參數：$arg（可用參數：-NoOpen / --no-open / -NoBrowser）" -ForegroundColor Red
            exit 2
        }
    }
}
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
    if ($s -match '^(\d+(?:\.\d+)*)[.-]?(a|alpha|b|beta|rc)[.-]?(\d+)$') {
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
        if ($path -and (Test-Path $path -ErrorAction SilentlyContinue)) { return $path }
    }
    foreach ($cmd in @("msedge", "chrome")) {
        $found = Get-Command $cmd -ErrorAction SilentlyContinue
        if ($found) { return $found.Source }
    }
    return $null
}

function Open-TerminalWindow([string]$Url, [string]$BrowserPath) {
    try {
        $shell = New-Object -ComObject Shell.Application
        if ($BrowserPath) {
            $shell.ShellExecute($BrowserPath, "--app=$Url", "", "open", 1)
        } else {
            $shell.ShellExecute($Url, "", "", "open", 1)
        }
        return
    } catch {}
    if ($BrowserPath) {
        Start-Process -FilePath $BrowserPath -ArgumentList "--app=$Url" -WindowStyle Normal
    } else {
        Start-Process $Url -WindowStyle Normal
    }
}

function Get-CliShioajiVersion {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = (& shioaji --version 2>&1 | Out-String)
        if ($out -match '(?m)^shioaji(?:-cli)?\s+(\S+)') { return $Matches[1] }
    } catch {}
    finally { $ErrorActionPreference = $prev }
    return ""
}

function Invoke-NativeChecked([scriptblock]$Action) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $Action | Out-Host
        if ($LASTEXITCODE -is [int]) { return [int]$LASTEXITCODE }
        return 0
    } finally {
        $ErrorActionPreference = $prev
    }
}

function Test-IsAdmin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Add-SessionPathEntry([string]$Dir) {
    if (-not $Dir -or -not (Test-Path $Dir -ErrorAction SilentlyContinue)) { return }
    $normalized = $Dir.TrimEnd('\')
    $parts = @($env:PATH -split ';' | Where-Object { $_ })
    $exists = $parts | Where-Object { $_.TrimEnd('\') -ieq $normalized }
    if (-not $exists) {
        $env:PATH = "$normalized;$env:PATH"
    }
}

function Add-UserPathEntry([string]$Dir) {
    if (-not $Dir -or -not (Test-Path $Dir -ErrorAction SilentlyContinue)) { return }
    $normalized = $Dir.TrimEnd('\')
    Add-SessionPathEntry $normalized
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $parts = @()
    if ($userPath) {
        $parts = @($userPath -split ';' | Where-Object { $_ })
    }
    $exists = $parts | Where-Object { $_.TrimEnd('\') -ieq $normalized }
    if (-not $exists) {
        $newPath = if ($parts.Count -gt 0) { ($parts + $normalized) -join ';' } else { $normalized }
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
    }
}

function Update-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $merged = New-Object System.Collections.Generic.List[string]
    foreach ($entry in (($machinePath -split ';') + ($userPath -split ';') + ($env:PATH -split ';'))) {
        $trimmed = if ($entry) { $entry.Trim() } else { "" }
        if ($trimmed -and -not ($merged | Where-Object { $_.TrimEnd('\') -ieq $trimmed.TrimEnd('\') })) {
            $merged.Add($trimmed)
        }
    }
    $env:PATH = $merged -join ';'
    foreach ($extra in @(
        "$env:ProgramFiles\nodejs",
        "$env:LocalAppData\Programs\nodejs",
        "$env:APPDATA\npm",
        "$env:LocalAppData\pnpm"
    )) {
        Add-SessionPathEntry $extra
    }
}

function Get-NodeMajorVersion {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) { return 0 }
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $ver = (& $nodeCmd.Source -p "parseInt(process.versions.node.split('.')[0], 10)" 2>$null | Out-String).Trim()
        $num = 0
        if ([int]::TryParse($ver, [ref]$num)) { return $num }
    } catch {}
    finally { $ErrorActionPreference = $prev }
    return 0
}

function Install-NodePortable {
    Write-Host "[*] 正在下載官方 Node.js LTS（使用者目錄免管理員權限安裝）..." -ForegroundColor Yellow
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
    $index = Invoke-RestMethod -Uri "https://nodejs.org/dist/index.json" -TimeoutSec 20
    $lts = $index | Where-Object { $_.lts -ne $false -and ($_.files -contains "win-$arch-zip") } | Select-Object -First 1
    if (-not $lts) {
        throw "找不到適用於 win-$arch 的 Node.js LTS 發行版本。"
    }
    $ver = [string]$lts.version
    $zipName = "node-$ver-win-$arch.zip"
    $zipUrl = "https://nodejs.org/dist/$ver/$zipName"
    $tempZip = Join-Path $env:TEMP $zipName
    $extractRoot = Join-Path $env:TEMP ("node-extract-" + [Guid]::NewGuid().ToString("N"))
    $targetDir = Join-Path $env:LocalAppData "Programs\nodejs"

    try {
        Invoke-WebRequest -Uri $zipUrl -OutFile $tempZip -UseBasicParsing -TimeoutSec 120
        Expand-Archive -Path $tempZip -DestinationPath $extractRoot -Force
        $innerDir = Get-ChildItem -Path $extractRoot -Directory | Select-Object -First 1
        if (-not $innerDir -or -not (Test-Path (Join-Path $innerDir.FullName "node.exe"))) {
            throw "解壓縮 Node.js 壓縮檔後找不到 node.exe。"
        }
        if (Test-Path $targetDir) {
            Remove-Item -Path $targetDir -Recurse -Force
        }
        New-Item -ItemType Directory -Path (Split-Path $targetDir -Parent) -Force | Out-Null
        Move-Item -Path $innerDir.FullName -Destination $targetDir -Force
        Add-UserPathEntry $targetDir
        Write-Host "[✓] Node.js $ver 已安裝至 $targetDir" -ForegroundColor Green
    } finally {
        if (Test-Path $tempZip) { Remove-Item -Path $tempZip -Force -ErrorAction SilentlyContinue }
        if (Test-Path $extractRoot) { Remove-Item -Path $extractRoot -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

function Ensure-NodeJs {
    Update-SessionPath
    $major = Get-NodeMajorVersion
    if ($major -ge 20) { return }

    if ($major -gt 0) {
        Write-Host "[!] 偵測到 Node.js v$major，專案需求為 20+，正在安裝新版 LTS..." -ForegroundColor Yellow
    } else {
        Write-Host "[*] 找不到 Node.js，正在自動安裝 Node.js LTS..." -ForegroundColor Yellow
    }

    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget -and (Test-IsAdmin)) {
        $exitCode = Invoke-NativeChecked {
            & winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
        }
        Update-SessionPath
        if ($exitCode -eq 0 -and (Get-NodeMajorVersion) -ge 20) {
            Write-Host "[✓] 已透過 winget 安裝 Node.js LTS。" -ForegroundColor Green
            return
        }
    }

    try {
        Install-NodePortable
        Update-SessionPath
    } catch {
        Write-Host "[!] 使用者目錄安裝 Node.js 失敗：$($_.Exception.Message)" -ForegroundColor Yellow
        if ($winget) {
            Write-Host "[*] 改以 winget 嘗試安裝 Node.js LTS..." -ForegroundColor Yellow
            [void](Invoke-NativeChecked {
                & winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
            })
            Update-SessionPath
        }
    }

    if ((Get-NodeMajorVersion) -lt 20) {
        Write-Host "[✗] 無法自動安裝 Node.js 20+，請手動安裝後重試：https://nodejs.org/" -ForegroundColor Red
        exit 1
    }
}

function Ensure-Pnpm {
    Update-SessionPath
    if (Get-Command pnpm -ErrorAction SilentlyContinue) { return }

    $corepack = Get-Command corepack -ErrorAction SilentlyContinue
    if ($corepack) {
        Write-Host "[*] 找不到 pnpm，嘗試透過 corepack 啟用..." -ForegroundColor Yellow
        $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = "0"
        [void](Invoke-NativeChecked { & corepack enable })
        Update-SessionPath
    }

    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        $npm = Get-Command npm -ErrorAction SilentlyContinue
        if ($npm) {
            Write-Host "[*] 正在透過 npm 全域安裝 pnpm..." -ForegroundColor Yellow
            $npmExit = Invoke-NativeChecked { & $npm.Source install -g --allow-scripts=pnpm pnpm }
            if ($npmExit -ne 0) {
                $npmExit = Invoke-NativeChecked { & $npm.Source install -g pnpm }
            }
            if ($npmExit -eq 0) {
                $prev = $ErrorActionPreference
                $ErrorActionPreference = "Continue"
                try {
                    $prefix = (& $npm.Source prefix -g 2>$null | Out-String).Trim()
                    if ($prefix) { Add-UserPathEntry $prefix }
                } catch {}
                finally { $ErrorActionPreference = $prev }
            }
            Update-SessionPath
        }
    }

    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        Write-Host "[✗] 找不到 pnpm 且自動安裝失敗，請手動執行：npm install -g pnpm" -ForegroundColor Red
        exit 1
    }
    Write-Host "[✓] pnpm 已就緒。" -ForegroundColor Green
}

function Test-PythonExe([string]$ExePath, [string[]]$PrefixArgs = @()) {
    if (-not $ExePath) { return $null }
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $resolved = (& $ExePath @PrefixArgs -c "import sys; assert sys.version_info[0] == 3; print(sys.executable)" 2>$null | Out-String).Trim()
        if ($LASTEXITCODE -eq 0 -and $resolved -and (Test-Path $resolved -ErrorAction SilentlyContinue)) {
            return $resolved
        }
    } catch {}
    finally { $ErrorActionPreference = $prev }
    return $null
}

function Get-WorkingPython {
    foreach ($cmdName in @("python", "python3")) {
        $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
        if ($cmd -and ($cmd.Source -notlike "*\WindowsApps\python*.exe")) {
            $ok = Test-PythonExe $cmd.Source
            if ($ok) { return $ok }
        }
    }
    $pyCmd = Get-Command py -ErrorAction SilentlyContinue
    if ($pyCmd) {
        $ok = Test-PythonExe $pyCmd.Source @("-3")
        if ($ok) { return $ok }
    }
    $localPythons = Get-ChildItem -Path "$env:LocalAppData\Programs\Python\Python3*\python.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending
    foreach ($p in $localPythons) {
        $ok = Test-PythonExe $p.FullName
        if ($ok) { return $ok }
    }
    return $null
}

function Add-PythonScriptsToPath([string]$PythonExe) {
    if (-not $PythonExe) { return }
    Add-SessionPathEntry (Split-Path $PythonExe -Parent)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $dirs = & $PythonExe -c "import sysconfig; print(sysconfig.get_path('scripts') or ''); print(sysconfig.get_path('scripts', 'nt_user') or '')" 2>$null
        foreach ($d in $dirs) {
            if ($d -and (Test-Path $d.Trim() -ErrorAction SilentlyContinue)) {
                Add-UserPathEntry $d.Trim()
            }
        }
    } catch {}
    finally { $ErrorActionPreference = $prev }
}

function Ensure-Python {
    Update-SessionPath
    $pyExe = Get-WorkingPython
    if (-not $pyExe) {
        $winget = Get-Command winget -ErrorAction SilentlyContinue
        if ($winget) {
            Write-Host "[*] 找不到 Python 3，正在透過 winget 安裝 Python 3.13..." -ForegroundColor Yellow
            $exitCode = Invoke-NativeChecked {
                & winget install --id Python.Python.3.13 -e --scope user --silent --accept-package-agreements --accept-source-agreements
            }
            if ($exitCode -ne 0) {
                [void](Invoke-NativeChecked {
                    & winget install --id Python.Python.3.13 -e --accept-package-agreements --accept-source-agreements
                })
            }
            Update-SessionPath
            $pyExe = Get-WorkingPython
        }
    }

    if (-not $pyExe) {
        Write-Host "[✗] 找不到可用的 Python 3，請先安裝 Python 3：https://www.python.org/downloads/" -ForegroundColor Red
        exit 1
    }

    Add-PythonScriptsToPath $pyExe
    $pipCheck = Invoke-NativeChecked { & $pyExe -m pip --version *> $null }
    if ($pipCheck -ne 0) {
        Write-Host "[*] 正在初始化 pip..." -ForegroundColor Yellow
        $ensureExit = Invoke-NativeChecked { & $pyExe -m ensurepip --upgrade }
        if ($ensureExit -ne 0) {
            Write-Host "[✗] 無法啟用 pip，請確認 Python 安裝完整性。" -ForegroundColor Red
            exit 1
        }
    }
    return $pyExe
}

function Get-PipPackageVersion([string]$PythonExe, [string]$PackageName) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = (& $PythonExe -m pip show $PackageName 2>$null | Out-String)
        if ($LASTEXITCODE -eq 0 -and $out -match '(?m)^Version:\s*(\S+)') {
            return $Matches[1].Trim()
        }
    } catch {}
    finally { $ErrorActionPreference = $prev }
    return ""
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

# 0. 環境前置檢查（自動檢查並安裝缺少的 Node.js / pnpm / node_modules / Python / shioaji API）
Ensure-NodeJs
Ensure-Pnpm

if (-not (Test-Path (Join-Path $ScriptDir "node_modules\.modules.yaml"))) {
    Write-Host "[*] 偵測到缺少或不完整的 node_modules，正在執行 pnpm install..." -ForegroundColor Yellow
    $exitCode = Invoke-NativeChecked { & pnpm install }
    if ($exitCode -ne 0) {
        Write-Host "[✗] pnpm install 失敗，請確認網路與 pnpm 設定後重試。" -ForegroundColor Red
        exit 1
    }
}

$pythonExe = Ensure-Python
$shioajiCmd = Get-Command shioaji -ErrorAction SilentlyContinue
$cliVerRaw = if ($shioajiCmd) { Get-CliShioajiVersion } else { "" }
$apiPkgVer = Get-PipPackageVersion $pythonExe "shioaji"
$cliPkgVer = Get-PipPackageVersion $pythonExe "shioaji-cli"

$needCliInstall = (-not $shioajiCmd) -or (-not $apiPkgVer) -or (-not $cliPkgVer)
$cliMismatch = $shioajiCmd -and $ExpectedVersion -and $cliVerRaw -and ((ConvertTo-CanonVersion $cliVerRaw) -ne $ExpectedVersion)
$apiMismatch = $apiPkgVer -and $ExpectedVersion -and ((ConvertTo-CanonVersion $apiPkgVer) -ne $ExpectedVersion)
if (-not $needCliInstall -and ($cliMismatch -or $apiMismatch)) {
    $currentVer = if ($cliVerRaw) { $cliVerRaw } else { $apiPkgVer }
    Write-Host "[!] 目前 shioaji 版本為 $currentVer，專案需求為 $ExpectedVersionRaw。" -ForegroundColor Yellow
    $ans = Read-Host "是否立即自動更新為 shioaji / shioaji-cli $ExpectedPipVersion？(Y/n)"
    if (-not $ans -or $ans -match '^[Yy]') {
        $needCliInstall = $true
    }
}

if ($needCliInstall) {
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
    Write-Host "[*] 正在安裝/更新 Shioaji API 與 CLI ($($pkgSpecs -join ' '))..." -ForegroundColor Yellow
    $pipExit = Invoke-NativeChecked { & $pythonExe -m pip install --upgrade @pkgSpecs }
    if ($pipExit -ne 0) {
        Write-Host "[*] 嘗試使用 --user 模式安裝 Shioaji API 與 CLI..." -ForegroundColor Yellow
        $pipExit = Invoke-NativeChecked { & $pythonExe -m pip install --user --upgrade @pkgSpecs }
    }
    if ($pipExit -ne 0) {
        Write-Host "[✗] 安裝 shioaji / shioaji-cli 失敗，請手動執行：$pythonExe -m pip install --upgrade $($pkgSpecs -join ' ')" -ForegroundColor Red
        exit 1
    }
    Add-PythonScriptsToPath $pythonExe
    $shioajiCmd = Get-Command shioaji -ErrorAction SilentlyContinue
    if (-not $shioajiCmd) {
        Write-Host "[✗] 已安裝 shioaji-cli，但仍找不到 shioaji 指令，請確認 Python Scripts 目錄已加入 PATH。" -ForegroundColor Red
        exit 1
    }
    Write-Host "[✓] Shioaji API 與 CLI 已就緒。" -ForegroundColor Green
}

function Read-EnvValue([string]$EnvPath, [string]$Key) {
    $envVal = [Environment]::GetEnvironmentVariable($Key)
    if ($envVal) { return $envVal }
    if (-not (Test-Path -LiteralPath $EnvPath)) { return "" }
    foreach ($raw in (Get-Content -LiteralPath $EnvPath -Encoding UTF8 -ErrorAction SilentlyContinue)) {
        $line = $raw.Trim()
        if (-not $line -or $line.StartsWith('#') -or ($line -notmatch '=')) { continue }
        $parts = $line.Split('=', 2)
        if ($parts[0].Trim() -ne $Key) { continue }
        $v = $parts[1].Trim()
        if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
            $v = $v.Substring(1, $v.Length - 2)
        }
        return $v
    }
    return ""
}

function Warn-EnvCaIssues([string]$EnvPath) {
    $prodVal = (Read-EnvValue $EnvPath "SJ_PRODUCTION").ToLowerInvariant()
    if ($prodVal -notin @("true", "1", "yes")) { return }

    $caPath = Read-EnvValue $EnvPath "SJ_CA_PATH"
    $caPasswd = Read-EnvValue $EnvPath "SJ_CA_PASSWD"
    if (-not $caPath) {
        Write-Host "[!] 提醒：.env 已設定 SJ_PRODUCTION=true（正式環境），但尚未設定 SJ_CA_PATH。若僅看盤可忽略；正式環境實單下單將會失敗（CA not activated）。" -ForegroundColor Yellow
        return
    }
    $resolvedPath = if ([System.IO.Path]::IsPathRooted($caPath)) { $caPath } else { Join-Path $ScriptDir $caPath }
    if (-not (Test-Path -LiteralPath $resolvedPath -PathType Leaf -ErrorAction SilentlyContinue)) {
        Write-Host "[!] 提醒：找不到 CA 憑證檔案（$caPath）。若僅看盤可忽略；正式環境實單下單將會失敗（CA not activated）。" -ForegroundColor Yellow
    }
    if (-not $caPasswd) {
        Write-Host "[!] 提醒：已設定 SJ_CA_PATH，但尚未設定 SJ_CA_PASSWD。若僅看盤可忽略；CA 可能無法啟用。" -ForegroundColor Yellow
    }
}

function Get-LatestCaLogReason([int]$Port) {
    $logDir = Join-Path $env:USERPROFILE ".shioaji\logs\server-$Port"
    $latest = Get-ChildItem -Path $logDir -Filter "server.*.log" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $latest) { return "" }
    try {
        $tail = (Get-Content -LiteralPath $latest.FullName -Tail 40 -ErrorAction SilentlyContinue) -join "`n"
        $m = [regex]::Matches($tail, 'Failed to activate CA certificate:\s*([^\r\n]+)', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
        if ($m.Count -gt 0) { return $m[$m.Count - 1].Groups[1].Value.Trim() }
    } catch {}
    return ""
}

function Warn-RunningCaStatus {
    try {
        $info = Invoke-RestMethod -Uri $InfoUrl -TimeoutSec 2 -ErrorAction Stop
        if ($info.simulation -ne $false) { return }
    } catch { return }

    $health = $null
    try { $health = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 2 -ErrorAction SilentlyContinue } catch {}

    $pidVal = ""
    try {
        $accounts = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/api/v1/auth/accounts" -TimeoutSec 2 -ErrorAction Stop
        if ($accounts -and $accounts.Count -gt 0 -and $accounts[0].person_id) {
            $pidVal = [string]$accounts[0].person_id
        }
    } catch {}

    if ($pidVal) {
        $caUrl = "http://127.0.0.1:$ApiPort/api/v1/auth/ca_expiretime?person_id=$([Uri]::EscapeDataString($pidVal))"
        try {
            $ca = Invoke-RestMethod -Uri $caUrl -TimeoutSec 2 -ErrorAction Stop
            $expRaw = [string]$ca.expire_time
            $expDate = if ($expRaw.Length -ge 10) { $expRaw.Substring(0, 10) } else { $expRaw }
            $expired = [bool]($health -and $health.ca_expired)
            $days = if ($health -and $null -ne $health.ca_expires_in_days) { [int]$health.ca_expires_in_days } else { $null }
            if ($expRaw) {
                try {
                    $dt = [DateTimeOffset]::Parse($expRaw)
                    if ($dt -le [DateTimeOffset]::Now) { $expired = $true }
                    if ($null -eq $days) { $days = [int][Math]::Floor(($dt - [DateTimeOffset]::Now).TotalDays) }
                } catch {}
            }
            if ($expired) {
                $suffix = if ($expDate) { "（到期日：$expDate）" } else { "" }
                Write-Host "[!] 提醒：正式環境 CA 憑證已過期$suffix，僅看盤不受影響，實單下單將會被拒。" -ForegroundColor Yellow
            } elseif ($null -ne $days -and $days -le 30) {
                $suffix = if ($expDate) { "（到期日：$expDate）" } else { "" }
                Write-Host "[!] 提醒：正式環境 CA 憑證將於 $days 天後到期$suffix，請留意更新。" -ForegroundColor Yellow
            } else {
                $suffix = if ($expDate) { "（有效至 $expDate）" } else { "" }
                Write-Host "[✓] 正式環境 CA 憑證已啟用$suffix。" -ForegroundColor Green
            }
            return
        } catch {
            $statusCode = $null
            try { $statusCode = [int]$_.Exception.Response.StatusCode } catch {}
            if ($statusCode -eq 400) {
                $reason = Get-LatestCaLogReason $ApiPort
                $detail = if ($reason) { "（原因：$reason）" } else { "" }
                Write-Host "[!] 提醒：目前為正式環境，但 CA 憑證尚未啟用$detail（僅看盤不受影響，實單下單會回 400）。" -ForegroundColor Yellow
                return
            }
        }
    }

    if ($health -and $health.ca_expired -eq $true) {
        Write-Host "[!] 提醒：正式環境 CA 憑證已過期，僅看盤不受影響，實單下單將會被拒。" -ForegroundColor Yellow
    } elseif ($health -and $null -ne $health.ca_expires_in_days -and [int]$health.ca_expires_in_days -le 30) {
        Write-Host "[!] 提醒：正式環境 CA 憑證將於 $([int]$health.ca_expires_in_days) 天後到期，請留意更新。" -ForegroundColor Yellow
    }
}

$EnvFile = Join-Path $ScriptDir ".env"
$EnvExampleFile = Join-Path $ScriptDir ".env.example"
if (-not (Test-Path $EnvFile) -and (Test-Path $EnvExampleFile)) {
    Copy-Item -Path $EnvExampleFile -Destination $EnvFile
    Write-Host "[!] 已建立 .env（從 .env.example 複製）。" -ForegroundColor Yellow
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
        Warn-RunningCaStatus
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
    if (-not (Test-Path $EnvFile)) {
        Write-Host "[✗] 找不到 .env 與 .env.example，無法啟動 Shioaji API Server。" -ForegroundColor Red
        exit 1
    }
    $envText = Get-Content -Path $EnvFile -Raw -Encoding UTF8
    if (
        ($envText -match 'SJ_API_KEY=your_api_key_here') -or
        ($envText -match 'SJ_SEC_KEY=your_secret_key_here') -or
        (-not ($envText -match '(?m)^SJ_API_KEY=\S+')) -or
        (-not ($envText -match '(?m)^SJ_SEC_KEY=\S+'))
    ) {
        Write-Host "[!] 偵測到 .env 尚未設定有效的 SJ_API_KEY / SJ_SEC_KEY，請先編輯 .env 填入你的金鑰後再重新執行。" -ForegroundColor Yellow
        exit 1
    }
    Warn-EnvCaIssues $EnvFile

    if ($ExpectedVersion) {
        $cliVer = Get-CliShioajiVersion
        if ($cliVer -and ((ConvertTo-CanonVersion $cliVer) -ne $ExpectedVersion)) {
            Write-Host "[!] 警告：本機 shioaji CLI 版本為 $cliVer，與專案 SHIOAJI_VERSION ($ExpectedVersionRaw) 不符，美股等新功能可能失敗。" -ForegroundColor Yellow
        }
    }

    Write-Host "[*] 正在啟動 Shioaji API Server (127.0.0.1:$ApiPort)..." -ForegroundColor Yellow
    $env:SJ_BIND_ADDR = "127.0.0.1:$ApiPort"
    $env:SJ_HTTP_ADDR = "127.0.0.1:$ApiPort"
    $serverArgs = @("server", "start", "--no-open")
    if (-not $env:SJ_RECEIVE_WINDOW -and ($envText -notmatch '(?m)^SJ_RECEIVE_WINDOW=\S+')) {
        # 容許本機時鐘些微誤差（最多 3 分鐘），避免 Sign data is timeout
        $serverArgs += @("--receive-window", "180000")
    }
    $serverProc = Start-Process -FilePath "shioaji" -ArgumentList $serverArgs -WorkingDirectory $ScriptDir -WindowStyle Minimized -PassThru

    # 等待 API Server 就緒且健康 (最多等待 20 秒)
    $ready = $false
    $startedVer = ""
    for ($i = 0; $i -lt 40; $i++) {
        if ($serverProc -and $serverProc.HasExited) {
            break
        }
        Start-Sleep -Milliseconds 500
        $portOpen = $false
        $tcp = $null
        try {
            $tcp = New-Object System.Net.Sockets.TcpClient
            $iar = $tcp.BeginConnect("127.0.0.1", $ApiPort, $null, $null)
            if ($iar.AsyncWaitHandle.WaitOne(200, $false) -and $tcp.Connected) {
                $tcp.EndConnect($iar)
                $portOpen = $true
            }
        } catch {}
        finally {
            if ($tcp) { $tcp.Dispose() }
        }
        if (-not $portOpen) { continue }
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
        Warn-RunningCaStatus
    } else {
        Write-Host "[✗] Shioaji API Server 啟動失敗或健康檢查未通過，請檢查 .env 憑證與金鑰設定。" -ForegroundColor Red
        $logDir = Join-Path $env:USERPROFILE ".shioaji\logs\server-$ApiPort"
        $latestLog = Get-ChildItem -Path $logDir -Filter "server.*.log" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($latestLog) {
            Write-Host "    最新伺服器紀錄 ($($latestLog.FullName))：" -ForegroundColor Yellow
            Get-Content -Path $latestLog.FullName -Tail 8 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkYellow }
        }
        if ($serverProc -and $serverProc.HasExited) {
            exit 1
        }
    }
}

# 2. 檢查並啟動前端 Vite 開發伺服器 (Port 5173)，預設以獨立視窗開啟（可透過 -NoOpen / --no-open 略過）
$appBrowser = if (-not $NoOpen) { Find-AppBrowser } else { $null }
$webListening = Get-NetTCPConnection -LocalPort $WebPort -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -gt 0 }
if ($webListening) {
    $webPid = ($webListening | Select-Object -First 1).OwningProcess
    Write-Host "[✓] 前端 Vite 伺服器已在 $WebUrl 運行中 (PID: $webPid)" -ForegroundColor Green
    if ($NoOpen) {
        Write-Host "[*] 已停用自動開啟瀏覽器，請自行開啟: $WebUrl" -ForegroundColor Cyan
    } else {
        Write-Host "[*] 正在開啟視窗: $WebUrl" -ForegroundColor Cyan
        Open-TerminalWindow -Url $WebUrl -BrowserPath $appBrowser
    }
} else {
    Write-Host "[*] 正在啟動前端 Vite 開發伺服器 ($WebUrl)..." -ForegroundColor Yellow
    if ($NoOpen) {
        Write-Host "[*] 已停用自動開啟瀏覽器，啟動完成後請自行開啟: $WebUrl" -ForegroundColor Cyan
    } else {
        # 等待 5173 就緒後以獨立視窗打開（使用同行程 STA Runspace 避免 Start-Job 隱藏視窗）
        $rs = [runspacefactory]::CreateRunspace()
        $rs.ApartmentState = "STA"
        $rs.ThreadOptions = "ReuseThread"
        $rs.Open()
        $ps = [powershell]::Create()
        $ps.Runspace = $rs
        [void]$ps.AddScript({
            param($url, $port, $browser)
            $readyWeb = $false
            for ($i = 0; $i -lt 120; $i++) {
                $tcp = $null
                try {
                    $tcp = New-Object System.Net.Sockets.TcpClient
                    $iar = $tcp.BeginConnect("127.0.0.1", $port, $null, $null)
                    if ($iar.AsyncWaitHandle.WaitOne(250, $false) -and $tcp.Connected) {
                        $tcp.EndConnect($iar)
                        $readyWeb = $true
                        break
                    }
                } catch {}
                finally {
                    if ($tcp) { $tcp.Dispose() }
                }
                Start-Sleep -Milliseconds 250
            }
            if ($readyWeb) {
                try {
                    $shell = New-Object -ComObject Shell.Application
                    if ($browser) {
                        $shell.ShellExecute($browser, "--app=$url", "", "open", 1)
                    } else {
                        $shell.ShellExecute($url, "", "", "open", 1)
                    }
                    return
                } catch {}
                if ($browser) {
                    Start-Process -FilePath $browser -ArgumentList "--app=$url" -WindowStyle Normal
                } else {
                    Start-Process $url -WindowStyle Normal
                }
            }
        }).AddArgument($WebUrl).AddArgument($WebPort).AddArgument($appBrowser)
        [void]$ps.BeginInvoke()
    }

    # 在當前視窗執行 pnpm dev (按 Ctrl+C 可停止前端)
    pnpm dev
}

#!/usr/bin/env bash
# Shioaji Pro App — 一鍵啟動開發服務腳本 (Linux Bash)
# 用法：./start-dev.sh [--no-open | --no-browser | -NoOpen | -NoBrowser]

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

API_PORT=21322
WEB_PORT=5173
HEALTH_URL="http://127.0.0.1:${API_PORT}/api/v1/health"
INFO_URL="http://127.0.0.1:${API_PORT}/api/v1/info"
WEB_URL="http://127.0.0.1:${WEB_PORT}/"

NO_OPEN=0
PYTHON_EXE=""
MANAGED_VENV_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/shioaji-pro/venv"
NODE_INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/nodejs"
LOCAL_BIN_DIR="$HOME/.local/bin"
BROWSER_WAITER_PID=""

init_colors() {
    if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
        C_CYAN=$'\033[36m'
        C_GREEN=$'\033[32m'
        C_YELLOW=$'\033[33m'
        C_DARK_YELLOW=$'\033[33;2m'
        C_RED=$'\033[31m'
        C_RESET=$'\033[0m'
    else
        C_CYAN=""
        C_GREEN=""
        C_YELLOW=""
        C_DARK_YELLOW=""
        C_RED=""
        C_RESET=""
    fi
}

log_cyan() { printf '%s%s%s\n' "$C_CYAN" "$1" "$C_RESET"; }
log_ok() { printf '%s[✓] %s%s\n' "$C_GREEN" "$1" "$C_RESET"; }
log_info() { printf '%s[*] %s%s\n' "$C_YELLOW" "$1" "$C_RESET"; }
log_warn() { printf '%s[!] %s%s\n' "$C_YELLOW" "$1" "$C_RESET"; }
log_detail() { printf '%s    %s%s\n' "$C_DARK_YELLOW" "$1" "$C_RESET"; }
log_err() { printf '%s[✗] %s%s\n' "$C_RED" "$1" "$C_RESET" >&2; }

print_usage() {
    cat <<'EOF'
Shioaji Pro App — 一鍵啟動開發服務腳本 (Linux Bash)

用法：
  ./start-dev.sh [選項]

選項：
  --no-open, --no-browser, -NoOpen, -NoBrowser   只啟動前後端服務，不自動開啟瀏覽器視窗
  -h, --help                                     顯示此說明訊息
EOF
}

parse_args() {
    NO_OPEN=0
    local arg
    for arg in "$@"; do
        case "$arg" in
            --no-open|-no-open|--no-browser|-no-browser|-NoOpen|-NoBrowser)
                NO_OPEN=1
                ;;
            -h|--help)
                print_usage
                return 10
                ;;
            *)
                log_err "不支援的參數：$arg（可用參數：--no-open / --no-browser / -NoOpen / -NoBrowser）"
                return 2
                ;;
        esac
    done
    return 0
}

convert_to_canon_version() {
    local raw="${1:-}"
    local s
    s="$(printf '%s' "$raw" | tr -d '\r' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^[vV]*//' | tr '[:upper:]' '[:lower:]')"
    if [[ "$s" =~ ^([0-9]+(\.[0-9]+)*)[.-]?(a|alpha|b|beta|rc)[.-]?([0-9]+)$ ]]; then
        local base="${BASH_REMATCH[1]}"
        local pre="${BASH_REMATCH[3]}"
        local num="$((10#${BASH_REMATCH[4]}))"
        local tag
        case "$pre" in
            a|alpha) tag="alpha" ;;
            b|beta)  tag="beta" ;;
            *)       tag="rc" ;;
        esac
        printf '%s-%s.%s\n' "$base" "$tag" "$num"
        return 0
    fi
    printf '%s\n' "$s"
}

add_session_path_entry() {
    local dir="${1:-}"
    dir="${dir%/}"
    [[ -n "$dir" && -d "$dir" ]] || return 0
    case ":${PATH}:" in
        *":${dir}:"*) ;;
        *) export PATH="${dir}:${PATH}" ;;
    esac
}

update_session_path() {
    local pnpm_home="${PNPM_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/pnpm}"
    local fnm_dir="${FNM_DIR:-$HOME/.local/share/fnm}"
    local mise_shims="${XDG_DATA_HOME:-$HOME/.local/share}/mise/shims"
    local nvm_dir="${NVM_DIR:-$HOME/.nvm}"
    local candidate

    if [[ -d "${nvm_dir}/versions/node" ]]; then
        while IFS= read -r candidate; do
            add_session_path_entry "$candidate"
        done < <(find "${nvm_dir}/versions/node" -mindepth 2 -maxdepth 2 -type d -name bin 2>/dev/null | sort -V)
    fi

    for candidate in \
        "/usr/local/bin" \
        "$HOME/.cargo/bin" \
        "$HOME/.asdf/shims" \
        "$mise_shims" \
        "$HOME/.volta/bin" \
        "${fnm_dir}/aliases/default/bin" \
        "$HOME/.npm-global/bin" \
        "$pnpm_home" \
        "$HOME/.local/node/bin" \
        "${NODE_INSTALL_DIR}/bin" \
        "${MANAGED_VENV_DIR}/bin" \
        "$LOCAL_BIN_DIR"; do
        add_session_path_entry "$candidate"
    done
}

find_app_browser() {
    local candidates=(
        "microsoft-edge"
        "microsoft-edge-stable"
        "google-chrome"
        "google-chrome-stable"
        "chromium"
        "chromium-browser"
        "brave-browser"
        "/opt/microsoft/msedge/msedge"
        "/opt/google/chrome/chrome"
        "/usr/bin/google-chrome"
        "/usr/bin/chromium"
        "/usr/bin/chromium-browser"
        "/snap/bin/chromium"
    )
    local cand found
    for cand in "${candidates[@]}"; do
        if [[ "$cand" == /* ]]; then
            if [[ -x "$cand" ]]; then
                printf '%s\n' "$cand"
                return 0
            fi
        else
            found="$(command -v "$cand" 2>/dev/null || true)"
            if [[ -n "$found" ]]; then
                printf '%s\n' "$found"
                return 0
            fi
        fi
    done
    return 1
}

has_gui_display() {
    [[ -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ]]
}

open_terminal_window() {
    local url="$1"
    local browser_path="${2:-}"

    if ! has_gui_display; then
        if command -v wslview >/dev/null 2>&1; then
            nohup wslview "$url" >/dev/null 2>&1 &
            return 0
        fi
        log_warn "未偵測到圖形顯示環境 (DISPLAY / WAYLAND_DISPLAY)，請自行開啟：$url"
        return 0
    fi

    if [[ -n "$browser_path" ]]; then
        nohup "$browser_path" --app="$url" >/dev/null 2>&1 &
        return 0
    fi

    local opener
    for opener in xdg-open gio sensible-browser; do
        if command -v "$opener" >/dev/null 2>&1; then
            if [[ "$opener" == "gio" ]]; then
                nohup gio open "$url" >/dev/null 2>&1 &
            else
                nohup "$opener" "$url" >/dev/null 2>&1 &
            fi
            return 0
        fi
    done

    log_warn "找不到可用的瀏覽器或開啟工具，請自行開啟：$url"
}

http_get() {
    local url="$1"
    local timeout_sec="${2:-5}"
    if command -v curl >/dev/null 2>&1; then
        curl -fsS --max-time "$timeout_sec" "$url"
        return $?
    fi
    if command -v wget >/dev/null 2>&1; then
        wget -qO- -T "$timeout_sec" "$url"
        return $?
    fi
    local py_cmd="${PYTHON_EXE:-$(command -v python3 2>/dev/null || command -v python 2>/dev/null || true)}"
    if [[ -n "$py_cmd" ]]; then
        "$py_cmd" -c "import sys, urllib.request; print(urllib.request.urlopen(sys.argv[1], timeout=float(sys.argv[2])).read().decode('utf-8'))" "$url" "$timeout_sec" 2>/dev/null
        return $?
    fi
    return 1
}

download_file() {
    local url="$1"
    local dest="$2"
    local timeout_sec="${3:-120}"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL --max-time "$timeout_sec" -o "$dest" "$url"
        return $?
    fi
    if command -v wget >/dev/null 2>&1; then
        wget -q -T "$timeout_sec" -O "$dest" "$url"
        return $?
    fi
    local py_cmd="${PYTHON_EXE:-$(command -v python3 2>/dev/null || command -v python 2>/dev/null || true)}"
    if [[ -n "$py_cmd" ]]; then
        "$py_cmd" -c "import sys, urllib.request, shutil
with urllib.request.urlopen(sys.argv[1], timeout=float(sys.argv[3])) as r, open(sys.argv[2], 'wb') as f:
    shutil.copyfileobj(r, f)" "$url" "$dest" "$timeout_sec"
        return $?
    fi
    return 1
}

is_tcp_port_open() {
    local host="$1"
    local port="$2"
    local py_cmd="${PYTHON_EXE:-$(command -v python3 2>/dev/null || true)}"
    if [[ -n "$py_cmd" ]]; then
        "$py_cmd" -c "import socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.settimeout(0.25)
try:
    s.connect((sys.argv[1], int(sys.argv[2])))
    sys.exit(0)
except OSError:
    sys.exit(1)
finally:
    s.close()" "$host" "$port" 2>/dev/null
        return $?
    fi
    if command -v nc >/dev/null 2>&1; then
        nc -z -w 1 "$host" "$port" >/dev/null 2>&1
        return $?
    fi
    if command -v timeout >/dev/null 2>&1; then
        timeout 1 bash -c "exec 3<>'/dev/tcp/${host}/${port}'" >/dev/null 2>&1
        return $?
    fi
    return 1
}

get_listen_pid() {
    local port="$1"
    local pid=""
    if command -v lsof >/dev/null 2>&1; then
        pid="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | head -n 1 || true)"
        if [[ -n "$pid" ]]; then
            printf '%s\n' "$pid"
            return 0
        fi
    fi
    if command -v ss >/dev/null 2>&1; then
        local ss_out
        ss_out="$(ss -ltnp "sport = :${port}" 2>/dev/null || true)"
        if [[ "$ss_out" =~ pid=([0-9]+) ]]; then
            printf '%s\n' "${BASH_REMATCH[1]}"
            return 0
        fi
    fi
    if command -v fuser >/dev/null 2>&1; then
        pid="$(fuser "${port}/tcp" 2>/dev/null | awk '{print $1}' || true)"
        if [[ "$pid" =~ ^[0-9]+$ ]]; then
            printf '%s\n' "$pid"
            return 0
        fi
    fi
    return 1
}

is_port_listening() {
    local port="$1"
    local pid
    pid="$(get_listen_pid "$port" || true)"
    if [[ -n "$pid" ]]; then
        return 0
    fi
    if command -v ss >/dev/null 2>&1; then
        if ss -ltn "sport = :${port}" 2>/dev/null | grep -q ":${port}\b"; then
            return 0
        fi
    fi
    is_tcp_port_open "127.0.0.1" "$port"
}

get_proc_name() {
    local pid="$1"
    ps -p "$pid" -o comm= 2>/dev/null | tr -d '[:space:]' || true
}

get_proc_path() {
    local pid="$1"
    readlink -f "/proc/${pid}/exe" 2>/dev/null || true
}

get_proc_cmdline() {
    local pid="$1"
    if [[ -r "/proc/${pid}/cmdline" ]]; then
        tr '\0' ' ' < "/proc/${pid}/cmdline" 2>/dev/null || true
    else
        ps -p "$pid" -o args= 2>/dev/null || true
    fi
}

is_desktop_sidecar_proc() {
    local proc_path="${1:-}"
    local proc_cmd="${2:-}"
    case "$proc_path" in
        *"/Shioaji Pro/"*|*"/shioaji-pro/"*|*"/.mount_Shioaj"*|*"/src-tauri/"*|*"/shioaji-"*"-linux-"*)
            return 0
            ;;
    esac
    case "$proc_cmd" in
        *"/Shioaji Pro/"*|*"/shioaji-pro/"*|*"/.mount_Shioaj"*|*"/src-tauri/"*)
            return 0
            ;;
    esac
    return 1
}

is_cli_server_proc() {
    local proc_name="${1:-}"
    local proc_path="${2:-}"
    local proc_cmd="${3:-}"
    if is_desktop_sidecar_proc "$proc_path" "$proc_cmd"; then
        return 1
    fi
    if [[ "$proc_name" == shioaji* ]]; then
        return 0
    fi
    if [[ "$proc_cmd" == *"shioaji"*"server"* ]]; then
        return 0
    fi
    return 1
}

get_node_major_version() {
    local node_cmd
    node_cmd="$(command -v node 2>/dev/null || true)"
    [[ -n "$node_cmd" ]] || { printf '0\n'; return 0; }
    local ver
    ver="$("$node_cmd" -p "parseInt(process.versions.node.split('.')[0], 10)" 2>/dev/null || true)"
    if [[ "$ver" =~ ^[0-9]+$ ]]; then
        printf '%s\n' "$ver"
    else
        printf '0\n'
    fi
}

resolve_latest_lts_node_version() {
    local arch="$1"
    local index_json
    index_json="$(http_get "https://nodejs.org/dist/index.json" 20)" || return 1

    local py_cmd="${PYTHON_EXE:-$(command -v python3 2>/dev/null || command -v python 2>/dev/null || true)}"
    if [[ -n "$py_cmd" ]]; then
        printf '%s' "$index_json" | "$py_cmd" -c "import json, sys
arch = sys.argv[1]
target_file = f'linux-{arch}'
data = json.load(sys.stdin)
for item in data:
    if item.get('lts') and target_file in (item.get('files') or []):
        print(item['version'])
        sys.exit(0)
sys.exit(1)" "$arch" 2>/dev/null
        return $?
    fi

    printf '%s\n' "$index_json" | sed 's/},{/}\n{/g' | awk -v target="linux-${arch}" '
        /"lts":false/ { next }
        index($0, "\"lts\":") > 0 && index($0, target) > 0 {
            if (match($0, /"version":"v[0-9]+\.[0-9]+\.[0-9]+"/)) {
                v = substr($0, RSTART + 11, RLENGTH - 12)
                print v
                exit 0
            }
        }
    '
}

install_node_portable() {
    log_info "正在下載官方 Node.js LTS（使用者目錄免 root 權限安裝）..."
    local machine arch
    machine="$(uname -m)"
    case "$machine" in
        x86_64|amd64) arch="x64" ;;
        aarch64|arm64) arch="arm64" ;;
        armv7l) arch="armv7l" ;;
        *)
            log_err "不支援的 CPU 架構：$machine"
            return 1
            ;;
    esac

    local ver
    ver="$(resolve_latest_lts_node_version "$arch")" || {
        log_err "找不到適用於 linux-${arch} 的 Node.js LTS 發行版本。"
        return 1
    }
    [[ -n "$ver" ]] || {
        log_err "無法解析 Node.js LTS 版本號。"
        return 1
    }

    local ext="tar.gz"
    local tar_flag="-xzf"
    if command -v xz >/dev/null 2>&1; then
        ext="tar.xz"
        tar_flag="-xJf"
    fi

    local archive_name="node-${ver}-linux-${arch}.${ext}"
    local archive_url="https://nodejs.org/dist/${ver}/${archive_name}"
    local tmp_dir
    tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/node-install.XXXXXX")"

    local rc=0
    local archive_path="${tmp_dir}/${archive_name}"
    local extract_root="${tmp_dir}/extract"
    mkdir -p "$extract_root"

    if ! download_file "$archive_url" "$archive_path" 120; then
        rm -rf "$tmp_dir"
        log_err "下載 Node.js 失敗：$archive_url"
        return 1
    fi

    if ! tar "$tar_flag" "$archive_path" -C "$extract_root"; then
        rm -rf "$tmp_dir"
        log_err "解壓縮 Node.js 壓縮檔失敗。"
        return 1
    fi

    local inner_dir
    inner_dir="$(find "$extract_root" -mindepth 1 -maxdepth 1 -type d | head -n 1 || true)"
    if [[ -z "$inner_dir" || ! -x "${inner_dir}/bin/node" ]]; then
        rm -rf "$tmp_dir"
        log_err "解壓縮 Node.js 後找不到 bin/node。"
        return 1
    fi

    rm -rf "$NODE_INSTALL_DIR"
    mkdir -p "$(dirname "$NODE_INSTALL_DIR")" "$LOCAL_BIN_DIR"
    mv "$inner_dir" "$NODE_INSTALL_DIR"

    local bin_name
    for bin_name in node npm npx corepack; do
        if [[ -x "${NODE_INSTALL_DIR}/bin/${bin_name}" ]]; then
            ln -sf "${NODE_INSTALL_DIR}/bin/${bin_name}" "${LOCAL_BIN_DIR}/${bin_name}"
        fi
    done

    rm -rf "$tmp_dir"
    add_session_path_entry "${NODE_INSTALL_DIR}/bin"
    add_session_path_entry "$LOCAL_BIN_DIR"
    log_ok "Node.js ${ver} 已安裝至 ${NODE_INSTALL_DIR}"
    return $rc
}

ensure_nodejs() {
    update_session_path
    local major
    major="$(get_node_major_version)"
    if (( major >= 20 )); then
        return 0
    fi

    if (( major > 0 )); then
        log_warn "偵測到 Node.js v${major}，專案需求為 20+，正在安裝新版 LTS..."
    else
        log_info "找不到 Node.js，正在自動安裝 Node.js LTS..."
    fi

    if ! install_node_portable; then
        log_warn "使用者目錄安裝 Node.js 失敗。"
    fi
    update_session_path

    major="$(get_node_major_version)"
    if (( major < 20 )); then
        log_err "無法自動安裝 Node.js 20+，請手動安裝後重試：https://nodejs.org/"
        exit 1
    fi
}

ensure_pnpm() {
    update_session_path
    if command -v pnpm >/dev/null 2>&1; then
        return 0
    fi

    if command -v corepack >/dev/null 2>&1; then
        log_info "找不到 pnpm，嘗試透過 corepack 啟用..."
        export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
        mkdir -p "$LOCAL_BIN_DIR"
        corepack enable --install-directory "$LOCAL_BIN_DIR" >/dev/null 2>&1 \
            || corepack enable >/dev/null 2>&1 \
            || true
        update_session_path
    fi

    if ! command -v pnpm >/dev/null 2>&1; then
        local npm_cmd
        npm_cmd="$(command -v npm 2>/dev/null || true)"
        if [[ -n "$npm_cmd" ]]; then
            log_info "正在透過 npm 安裝 pnpm..."
            if ! "$npm_cmd" install -g --allow-scripts=pnpm pnpm 2>/dev/null \
                && ! "$npm_cmd" install -g pnpm 2>/dev/null; then
                mkdir -p "$HOME/.local"
                "$npm_cmd" install -g --prefix "$HOME/.local" --allow-scripts=pnpm pnpm \
                    || "$npm_cmd" install -g --prefix "$HOME/.local" pnpm \
                    || true
                add_session_path_entry "$LOCAL_BIN_DIR"
            else
                local npm_prefix
                npm_prefix="$("$npm_cmd" prefix -g 2>/dev/null || true)"
                if [[ -n "$npm_prefix" ]]; then
                    add_session_path_entry "${npm_prefix}/bin"
                fi
            fi
            update_session_path
        fi
    fi

    if ! command -v pnpm >/dev/null 2>&1; then
        log_err "找不到 pnpm 且自動安裝失敗，請手動執行：npm install -g pnpm"
        exit 1
    fi
    log_ok "pnpm 已就緒。"
}

test_python_exe() {
    local exe_path="${1:-}"
    [[ -n "$exe_path" && -x "$exe_path" ]] || return 1
    local resolved
    resolved="$("$exe_path" -c "import sys; assert sys.version_info[0] == 3; print(sys.executable)" 2>/dev/null || true)"
    if [[ -n "$resolved" && -x "$resolved" ]]; then
        printf '%s\n' "$resolved"
        return 0
    fi
    return 1
}

get_working_python() {
    local cand ok
    if [[ -n "${VIRTUAL_ENV:-}" && -x "${VIRTUAL_ENV}/bin/python" ]]; then
        ok="$(test_python_exe "${VIRTUAL_ENV}/bin/python" || true)"
        if [[ -n "$ok" ]]; then
            printf '%s\n' "$ok"
            return 0
        fi
    fi
    if [[ -n "${CONDA_PREFIX:-}" && -x "${CONDA_PREFIX}/bin/python" ]]; then
        ok="$(test_python_exe "${CONDA_PREFIX}/bin/python" || true)"
        if [[ -n "$ok" ]]; then
            printf '%s\n' "$ok"
            return 0
        fi
    fi
    if [[ -x "${MANAGED_VENV_DIR}/bin/python" ]]; then
        ok="$(test_python_exe "${MANAGED_VENV_DIR}/bin/python" || true)"
        if [[ -n "$ok" ]]; then
            printf '%s\n' "$ok"
            return 0
        fi
    fi
    for cand in python3 python; do
        local cmd_path
        cmd_path="$(command -v "$cand" 2>/dev/null || true)"
        if [[ -n "$cmd_path" ]]; then
            ok="$(test_python_exe "$cmd_path" || true)"
            if [[ -n "$ok" ]]; then
                printf '%s\n' "$ok"
                return 0
            fi
        fi
    done
    return 1
}

add_python_scripts_to_path() {
    local py_exe="${1:-}"
    [[ -n "$py_exe" ]] || return 0
    add_session_path_entry "$(dirname "$py_exe")"
    local dir
    while IFS= read -r dir; do
        dir="${dir%$'\r'}"
        if [[ -n "$dir" && -d "$dir" ]]; then
            add_session_path_entry "$dir"
        fi
    done < <("$py_exe" -c "import sysconfig; print(sysconfig.get_path('scripts') or ''); print(sysconfig.get_path('scripts', 'posix_user') or '')" 2>/dev/null || true)
}

ensure_python() {
    update_session_path
    local py_exe
    py_exe="$(get_working_python || true)"

    if [[ -z "$py_exe" ]] && command -v uv >/dev/null 2>&1; then
        log_info "找不到 Python 3，嘗試透過 uv 安裝 Python 3.13..."
        uv python install 3.13 || true
        mkdir -p "$(dirname "$MANAGED_VENV_DIR")"
        uv venv --python 3.13 "$MANAGED_VENV_DIR" || true
        py_exe="$(get_working_python || true)"
    fi

    if [[ -z "$py_exe" ]] && command -v brew >/dev/null 2>&1; then
        log_info "找不到 Python 3，嘗試透過 Homebrew 安裝 python@3.13..."
        brew install python@3.13 || true
        update_session_path
        py_exe="$(get_working_python || true)"
    fi

    if [[ -z "$py_exe" ]]; then
        log_err "找不到可用的 Python 3，請先安裝 Python 3（例如：sudo apt install python3 python3-venv python3-pip 或安裝 uv）。"
        exit 1
    fi

    add_python_scripts_to_path "$py_exe"
    PYTHON_EXE="$py_exe"
}

get_cli_shioaji_version() {
    local out
    out="$(shioaji --version 2>&1 || true)"
    if [[ "$out" =~ (^|$'\n')shioaji(-cli)?[[:space:]]+([^[:space:]]+) ]]; then
        printf '%s\n' "${BASH_REMATCH[3]}"
        return 0
    fi
    return 0
}

get_pip_package_version() {
    local py_exe="$1"
    local pkg_name="$2"
    local out
    out="$("$py_exe" -m pip show "$pkg_name" 2>/dev/null || true)"
    if [[ "$out" =~ (^|$'\n')Version:[[:space:]]*([^[:space:]]+) ]]; then
        printf '%s\n' "${BASH_REMATCH[2]}"
    fi
}

get_shioaji_script_python() {
    local shioaji_bin
    shioaji_bin="$(command -v shioaji 2>/dev/null || true)"
    [[ -n "$shioaji_bin" && -f "$shioaji_bin" ]] || return 1
    local first_line
    first_line="$(head -n 1 "$shioaji_bin" 2>/dev/null || true)"
    if [[ "$first_line" =~ ^#!([^[:space:]]+) ]]; then
        local interp="${BASH_REMATCH[1]}"
        if [[ -x "$interp" ]]; then
            test_python_exe "$interp" || true
        fi
    fi
}

install_shioaji_packages() {
    local expected_pip_ver="$1"
    local -a pkg_specs
    if [[ -n "$expected_pip_ver" ]]; then
        pkg_specs=("shioaji==${expected_pip_ver}" "shioaji-cli==${expected_pip_ver}")
    else
        pkg_specs=("shioaji" "shioaji-cli")
    fi

    log_info "正在安裝/更新 Shioaji API 與 CLI (${pkg_specs[*]})..."

    # 1. 若目前已在虛擬環境 (virtualenv / conda / 腳本管理的 venv)，直接安裝於該環境
    if [[ -n "${VIRTUAL_ENV:-}" || -n "${CONDA_PREFIX:-}" || "$PYTHON_EXE" == "${MANAGED_VENV_DIR}/bin/"* ]]; then
        if "$PYTHON_EXE" -m pip --version >/dev/null 2>&1; then
            if "$PYTHON_EXE" -m pip install --upgrade "${pkg_specs[@]}"; then
                return 0
            fi
        fi
        if command -v uv >/dev/null 2>&1; then
            if uv pip install --python "$PYTHON_EXE" --upgrade "${pkg_specs[@]}"; then
                return 0
            fi
        fi
    fi

    # 2. 建立或使用專用隔離 venv (~/.local/share/shioaji-pro/venv)，避免 PEP 668 externally-managed-environment 錯誤
    mkdir -p "$(dirname "$MANAGED_VENV_DIR")" "$LOCAL_BIN_DIR"
    if [[ ! -x "${MANAGED_VENV_DIR}/bin/python" ]]; then
        if ! "$PYTHON_EXE" -m venv "$MANAGED_VENV_DIR" 2>/dev/null; then
            if command -v uv >/dev/null 2>&1; then
                uv venv "$MANAGED_VENV_DIR" || uv venv --python 3.12 "$MANAGED_VENV_DIR" || true
            fi
        fi
    fi

    if [[ -x "${MANAGED_VENV_DIR}/bin/python" ]]; then
        local venv_py="${MANAGED_VENV_DIR}/bin/python"
        if ! "$venv_py" -m pip --version >/dev/null 2>&1; then
            "$venv_py" -m ensurepip --upgrade >/dev/null 2>&1 || true
        fi
        local installed=0
        if "$venv_py" -m pip --version >/dev/null 2>&1 && "$venv_py" -m pip install --upgrade "${pkg_specs[@]}"; then
            installed=1
        elif command -v uv >/dev/null 2>&1 && uv pip install --python "$venv_py" --upgrade "${pkg_specs[@]}"; then
            installed=1
        fi

        if (( installed == 1 )) && [[ -x "${MANAGED_VENV_DIR}/bin/shioaji" ]]; then
            ln -sf "${MANAGED_VENV_DIR}/bin/shioaji" "${LOCAL_BIN_DIR}/shioaji"
            PYTHON_EXE="$venv_py"
            add_session_path_entry "${MANAGED_VENV_DIR}/bin"
            add_session_path_entry "$LOCAL_BIN_DIR"
            return 0
        fi
    fi

    # 3. Fallback: 系統 Python 未封鎖 pip 時直接安裝 / --user 安裝
    if ! "$PYTHON_EXE" -m pip --version >/dev/null 2>&1; then
        "$PYTHON_EXE" -m ensurepip --upgrade >/dev/null 2>&1 || true
    fi
    if "$PYTHON_EXE" -m pip --version >/dev/null 2>&1; then
        if "$PYTHON_EXE" -m pip install --upgrade "${pkg_specs[@]}" 2>/dev/null; then
            add_python_scripts_to_path "$PYTHON_EXE"
            return 0
        fi
        log_info "嘗試使用 --user 模式安裝 Shioaji API 與 CLI..."
        if "$PYTHON_EXE" -m pip install --user --upgrade "${pkg_specs[@]}" 2>/dev/null; then
            add_python_scripts_to_path "$PYTHON_EXE"
            return 0
        fi
        if "$PYTHON_EXE" -m pip install --user --break-system-packages --upgrade "${pkg_specs[@]}"; then
            add_python_scripts_to_path "$PYTHON_EXE"
            return 0
        fi
    fi

    # 4. Fallback: uv tool install（若 Python 版本過新如 3.14 無預編譯 wheel）
    if command -v uv >/dev/null 2>&1; then
        log_info "嘗試使用 uv 安裝 Shioaji API 與 CLI（Python 3.12）..."
        rm -rf "$MANAGED_VENV_DIR"
        if uv venv --python 3.12 "$MANAGED_VENV_DIR" && uv pip install --python "${MANAGED_VENV_DIR}/bin/python" --upgrade "${pkg_specs[@]}"; then
            if [[ -x "${MANAGED_VENV_DIR}/bin/shioaji" ]]; then
                ln -sf "${MANAGED_VENV_DIR}/bin/shioaji" "${LOCAL_BIN_DIR}/shioaji"
                PYTHON_EXE="${MANAGED_VENV_DIR}/bin/python"
                add_session_path_entry "${MANAGED_VENV_DIR}/bin"
                add_session_path_entry "$LOCAL_BIN_DIR"
                return 0
            fi
        fi
    fi

    log_err "安裝 shioaji / shioaji-cli 失敗，請手動執行：uv tool install ${pkg_specs[1]} 或 ${PYTHON_EXE} -m pip install --upgrade ${pkg_specs[*]}"
    return 1
}

stop_cli_server_if_running() {
    local port="$1"
    local listen_pid
    listen_pid="$(get_listen_pid "$port" || true)"
    [[ -n "$listen_pid" ]] || return 0

    local proc_name proc_path proc_cmd
    proc_name="$(get_proc_name "$listen_pid")"
    proc_path="$(get_proc_path "$listen_pid")"
    proc_cmd="$(get_proc_cmdline "$listen_pid")"

    if is_cli_server_proc "$proc_name" "$proc_path" "$proc_cmd"; then
        log_info "正在停止舊版 shioaji CLI 服務 (PID: ${listen_pid})..."
        if command -v shioaji >/dev/null 2>&1; then
            shioaji server stop >/dev/null 2>&1 || true
        fi
        sleep 1
        if kill -0 "$listen_pid" 2>/dev/null; then
            kill "$listen_pid" 2>/dev/null || true
            sleep 1
        fi
        if kill -0 "$listen_pid" 2>/dev/null; then
            kill -9 "$listen_pid" 2>/dev/null || true
            sleep 1
        fi
    fi
}

validate_env_file() {
    local env_file="$1"
    [[ -f "$env_file" ]] || return 1

    local cleaned
    cleaned="$(tr -d '\r' < "$env_file")"

    if grep -Eq '^[[:space:]]*SJ_API_KEY=["'\'']?your_api_key_here(["'\''[:space:]#]|$)' <<<"$cleaned" \
        || grep -Eq '^[[:space:]]*SJ_SEC_KEY=["'\'']?your_secret_key_here(["'\''[:space:]#]|$)' <<<"$cleaned"; then
        return 1
    fi

    if ! grep -Eq '^SJ_API_KEY=([^[:space:]#"'\'']+|"[^"#[:space:]]+"|'\''[^'\''#[:space:]]+'\'')' <<<"$cleaned" \
        || ! grep -Eq '^SJ_SEC_KEY=([^[:space:]#"'\'']+|"[^"#[:space:]]+"|'\''[^'\''#[:space:]]+'\'')' <<<"$cleaned"; then
        return 1
    fi
    return 0
}

env_has_receive_window() {
    local env_file="$1"
    [[ -n "${SJ_RECEIVE_WINDOW:-}" ]] && return 0
    [[ -f "$env_file" ]] || return 1
    tr -d '\r' < "$env_file" | grep -Eq '^SJ_RECEIVE_WINDOW=[^[:space:]#]+'
}

read_env_value() {
    local env_file="$1"
    local target_key="$2"
    local py_cmd="${PYTHON_EXE:-$(command -v python3 2>/dev/null || command -v python 2>/dev/null || true)}"
    [[ -n "$py_cmd" ]] || return 0
    "$py_cmd" -c "import os, sys
env_file, key = sys.argv[1], sys.argv[2]
val = os.environ.get(key)
if val is not None and val != '':
    print(val)
    sys.exit(0)
if not os.path.isfile(env_file):
    sys.exit(0)
with open(env_file, 'r', encoding='utf-8', errors='replace') as f:
    for raw in f:
        line = raw.rstrip('\r\n').strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        k, v = line.split('=', 1)
        if k.strip() != key:
            continue
        v = v.strip()
        if len(v) >= 2 and ((v[0] == v[-1] == '\"') or (v[0] == v[-1] == \"'\")):
            v = v[1:-1]
        print(v)
        break" "$env_file" "$target_key" 2>/dev/null || true
}

warn_env_ca_issues() {
    local env_file="$1"
    local prod_val ca_path ca_passwd
    prod_val="$(read_env_value "$env_file" "SJ_PRODUCTION")"
    case "${prod_val,,}" in
        true|1|yes) ;;
        *) return 0 ;;
    esac

    ca_path="$(read_env_value "$env_file" "SJ_CA_PATH")"
    ca_passwd="$(read_env_value "$env_file" "SJ_CA_PASSWD")"

    if [[ -z "$ca_path" ]]; then
        log_warn "提醒：.env 已設定 SJ_PRODUCTION=true（正式環境），但尚未設定 SJ_CA_PATH。若僅看盤可忽略；正式環境實單下單將會失敗（CA not activated）。"
        return 0
    fi

    local resolved_path="$ca_path"
    if [[ "$ca_path" != /* && ! "$ca_path" =~ ^[A-Za-z]:[/\\] ]]; then
        resolved_path="${SCRIPT_DIR}/${ca_path}"
    fi
    if [[ "$ca_path" =~ ^[A-Za-z]:[/\\] || ! -f "$resolved_path" ]]; then
        log_warn "提醒：找不到 CA 憑證檔案（${ca_path}）。若僅看盤可忽略；正式環境實單下單將會失敗（CA not activated）。"
    fi
    if [[ -z "$ca_passwd" ]]; then
        log_warn "提醒：已設定 SJ_CA_PATH，但尚未設定 SJ_CA_PASSWD。若僅看盤可忽略；CA 可能無法啟用。"
    fi
}

warn_running_ca_status() {
    local api_port="$1"
    local py_cmd="${PYTHON_EXE:-$(command -v python3 2>/dev/null || command -v python 2>/dev/null || true)}"
    [[ -n "$py_cmd" ]] || return 0
    local out
    out="$("$py_cmd" -c "import datetime, glob, json, os, re, sys, urllib.error, urllib.parse, urllib.request
port = sys.argv[1]
base = f'http://127.0.0.1:{port}'
def get_json(path):
    req = urllib.request.Request(base + path)
    with urllib.request.urlopen(req, timeout=2.5) as r:
        return r.status, json.loads(r.read().decode('utf-8'))

try:
    _, info = get_json('/api/v1/info')
except Exception:
    sys.exit(0)
if info.get('simulation') is not False:
    sys.exit(0)

health = {}
try:
    _, health = get_json('/api/v1/health')
except Exception:
    pass

pid = ''
try:
    _, accounts = get_json('/api/v1/auth/accounts')
    if isinstance(accounts, list) and accounts and isinstance(accounts[0], dict):
        pid = str(accounts[0].get('person_id') or '')
except Exception:
    pass

def latest_ca_log_reason():
    log_dir = os.path.expanduser(f'~/.shioaji/logs/server-{port}')
    files = sorted(glob.glob(os.path.join(log_dir, 'server.*.log')), key=os.path.getmtime, reverse=True)
    if not files:
        return ''
    try:
        with open(files[0], 'r', encoding='utf-8', errors='replace') as f:
            tail = f.read()[-8192:]
        matches = re.findall(r'Failed to activate CA certificate:\s*([^\r\n]+)', tail, re.I)
        return matches[-1].strip() if matches else ''
    except Exception:
        return ''

if pid:
    q = urllib.parse.quote(pid, safe='')
    try:
        _, ca = get_json(f'/api/v1/auth/ca_expiretime?person_id={q}')
        exp_raw = str(ca.get('expire_time') or '')
        exp_date = exp_raw[:10]
        expired = bool(health.get('ca_expired'))
        days = health.get('ca_expires_in_days')
        if exp_raw:
            try:
                norm = exp_raw.replace('Z', '+00:00')
                dt = datetime.datetime.fromisoformat(norm)
                now = datetime.datetime.now(dt.tzinfo) if dt.tzinfo else datetime.datetime.now()
                delta_days = int((dt - now).total_seconds() // 86400)
                if dt <= now:
                    expired = True
                if not isinstance(days, (int, float)):
                    days = delta_days
            except Exception:
                pass
        if expired:
            suffix = f'（到期日：{exp_date}）' if exp_date else ''
            print(f'WARN\t提醒：正式環境 CA 憑證已過期{suffix}，僅看盤不受影響，實單下單將會被拒。')
        elif isinstance(days, (int, float)) and days <= 30:
            suffix = f'（到期日：{exp_date}）' if exp_date else ''
            print(f'WARN\t提醒：正式環境 CA 憑證將於 {int(days)} 天後到期{suffix}，請留意更新。')
        else:
            suffix = f'（有效至 {exp_date}）' if exp_date else ''
            print(f'OK\t正式環境 CA 憑證已啟用{suffix}。')
        sys.exit(0)
    except urllib.error.HTTPError as e:
        if e.code == 400:
            reason = latest_ca_log_reason()
            detail = f'（原因：{reason}）' if reason else ''
            print(f'WARN\t提醒：目前為正式環境，但 CA 憑證尚未啟用{detail}（僅看盤不受影響，實單下單會回 400）。')
            sys.exit(0)
    except Exception:
        pass

if health.get('ca_expired') is True:
    print('WARN\t提醒：正式環境 CA 憑證已過期，僅看盤不受影響，實單下單將會被拒。')
elif isinstance(health.get('ca_expires_in_days'), (int, float)) and health['ca_expires_in_days'] <= 30:
    print(f\"WARN\t提醒：正式環境 CA 憑證將於 {int(health['ca_expires_in_days'])} 天後到期，請留意更新。\")" "$api_port" 2>/dev/null || true)"

    if [[ -n "$out" ]]; then
        local level msg
        IFS=$'\t' read -r level msg <<<"$out"
        if [[ "$level" == "OK" ]]; then
            log_ok "$msg"
        elif [[ "$level" == "WARN" ]]; then
            log_warn "$msg"
        fi
    fi
}

parse_health_json() {
    local json_text="$1"
    local py_cmd="${PYTHON_EXE:-$(command -v python3 2>/dev/null || command -v python 2>/dev/null || true)}"
    [[ -n "$py_cmd" ]] || return 1
    printf '%s' "$json_text" | "$py_cmd" -c "import json, sys
d = json.load(sys.stdin)
status = str(d.get('status') or '')
stale = '1' if d.get('token_stale') else '0'
ver = str(d.get('version') or '')
print(f'{status}\t{stale}\t{ver}')" 2>/dev/null
}

parse_info_version() {
    local json_text="$1"
    local py_cmd="${PYTHON_EXE:-$(command -v python3 2>/dev/null || command -v python 2>/dev/null || true)}"
    [[ -n "$py_cmd" ]] || return 1
    printf '%s' "$json_text" | "$py_cmd" -c "import json, sys
d = json.load(sys.stdin)
print(str(d.get('version') or ''))" 2>/dev/null
}

cleanup_browser_waiter() {
    if [[ -n "${BROWSER_WAITER_PID:-}" ]] && kill -0 "$BROWSER_WAITER_PID" 2>/dev/null; then
        kill "$BROWSER_WAITER_PID" 2>/dev/null || true
    fi
}

main() {
    init_colors
    local parse_rc=0
    parse_args "$@" || parse_rc=$?
    if (( parse_rc == 10 )); then
        exit 0
    elif (( parse_rc != 0 )); then
        exit "$parse_rc"
    fi

    cd "$SCRIPT_DIR"

    local expected_version_raw=""
    local version_file="${SCRIPT_DIR}/SHIOAJI_VERSION"
    if [[ -f "$version_file" ]]; then
        expected_version_raw="$(tr -d '\r' < "$version_file" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
    fi
    local expected_version
    expected_version="$(convert_to_canon_version "$expected_version_raw")"
    local expected_pip_version="${expected_version_raw#[vV]}"

    log_cyan "========================================"
    log_cyan "  Shioaji Pro App 服務啟動程序"
    log_cyan "========================================"

    # 0. 環境前置檢查（自動檢查並安裝缺少的 Node.js / pnpm / node_modules / Python / shioaji API）
    ensure_nodejs
    ensure_pnpm

    if [[ ! -f "${SCRIPT_DIR}/node_modules/.modules.yaml" ]]; then
        log_info "偵測到缺少或不完整的 node_modules，正在執行 pnpm install..."
        if ! pnpm install; then
            log_err "pnpm install 失敗，請確認網路與 pnpm 設定後重試。"
            exit 1
        fi
    fi

    ensure_python

    local shioaji_cmd cli_ver_raw="" api_pkg_ver="" cli_pkg_ver=""
    shioaji_cmd="$(command -v shioaji 2>/dev/null || true)"
    if [[ -n "$shioaji_cmd" ]]; then
        cli_ver_raw="$(get_cli_shioaji_version)"
    fi

    local inspect_py="$PYTHON_EXE"
    local script_py
    script_py="$(get_shioaji_script_python || true)"
    if [[ -n "$script_py" ]]; then
        inspect_py="$script_py"
    fi

    api_pkg_ver="$(get_pip_package_version "$inspect_py" "shioaji")"
    cli_pkg_ver="$(get_pip_package_version "$inspect_py" "shioaji-cli")"

    local need_cli_install=0
    # 若為 pip/venv 安裝環境，確認 shioaji 與 shioaji-cli 套件都在；若是獨立 binary / uv tool 則至少需有 shioaji 指令
    if [[ -z "$shioaji_cmd" ]]; then
        need_cli_install=1
    elif [[ -n "$script_py" && ( -z "$api_pkg_ver" || -z "$cli_pkg_ver" ) ]]; then
        # uv tool 只裝 shioaji-cli 時，若版本相符仍可直接啟動；若在專用 venv 則維持兩套件齊全
        if [[ "$script_py" == "${MANAGED_VENV_DIR}/bin/"* ]]; then
            need_cli_install=1
        fi
    fi

    local cli_mismatch=0 api_mismatch=0
    if [[ -n "$shioaji_cmd" && -n "$expected_version" && -n "$cli_ver_raw" ]] \
        && [[ "$(convert_to_canon_version "$cli_ver_raw")" != "$expected_version" ]]; then
        cli_mismatch=1
    fi
    if [[ -n "$api_pkg_ver" && -n "$expected_version" ]] \
        && [[ "$(convert_to_canon_version "$api_pkg_ver")" != "$expected_version" ]]; then
        api_mismatch=1
    fi

    if (( need_cli_install == 0 )) && (( cli_mismatch == 1 || api_mismatch == 1 )); then
        local current_ver="${cli_ver_raw:-$api_pkg_ver}"
        log_warn "目前 shioaji 版本為 ${current_ver}，專案需求為 ${expected_version_raw}。"
        local ans="Y"
        if [[ -t 0 ]]; then
            read -r -p "是否立即自動更新為 shioaji / shioaji-cli ${expected_pip_version}？(Y/n) " ans || ans=""
        fi
        if [[ -z "$ans" || "$ans" =~ ^[Yy] ]]; then
            need_cli_install=1
        fi
    fi

    if (( need_cli_install == 1 )); then
        stop_cli_server_if_running "$API_PORT"
        if ! install_shioaji_packages "$expected_pip_version"; then
            exit 1
        fi
        shioaji_cmd="$(command -v shioaji 2>/dev/null || true)"
        if [[ -z "$shioaji_cmd" ]]; then
            log_err "已安裝 shioaji-cli，但仍找不到 shioaji 指令，請確認 ${LOCAL_BIN_DIR} 已加入 PATH。"
            exit 1
        fi
        log_ok "Shioaji API 與 CLI 已就緒。"
    fi

    local env_file="${SCRIPT_DIR}/.env"
    local env_example_file="${SCRIPT_DIR}/.env.example"
    if [[ ! -f "$env_file" && -f "$env_example_file" ]]; then
        cp "$env_example_file" "$env_file"
        log_warn "已建立 .env（從 .env.example 複製）。"
    fi

    # 1. 檢查並啟動 Shioaji API Server (Port 21322)
    local need_start=1
    if is_port_listening "$API_PORT"; then
        local listen_pid="" proc_name="" proc_path="" proc_cmd=""
        listen_pid="$(get_listen_pid "$API_PORT" || true)"
        if [[ -n "$listen_pid" ]]; then
            proc_name="$(get_proc_name "$listen_pid")"
            proc_path="$(get_proc_path "$listen_pid")"
            proc_cmd="$(get_proc_cmdline "$listen_pid")"
        fi

        local is_desktop_sidecar=0 is_cli_server=0
        if is_desktop_sidecar_proc "$proc_path" "$proc_cmd"; then
            is_desktop_sidecar=1
        fi
        if [[ -n "$listen_pid" ]] && is_cli_server_proc "$proc_name" "$proc_path" "$proc_cmd"; then
            is_cli_server=1
        fi

        local healthy=0 actual_version_raw=""
        local health_json=""
        health_json="$(http_get "$HEALTH_URL" 3 2>/dev/null || true)"
        if [[ -n "$health_json" ]]; then
            local parsed status="" token_stale="0"
            parsed="$(parse_health_json "$health_json" || true)"
            if [[ -n "$parsed" ]]; then
                IFS=$'\t' read -r status token_stale actual_version_raw <<<"$parsed"
                if [[ -z "$actual_version_raw" ]]; then
                    local info_json
                    info_json="$(http_get "$INFO_URL" 2 2>/dev/null || true)"
                    if [[ -n "$info_json" ]]; then
                        actual_version_raw="$(parse_info_version "$info_json" || true)"
                    fi
                fi
                local version_ok=1
                if [[ -n "$expected_version" && "$(convert_to_canon_version "$actual_version_raw")" != "$expected_version" ]]; then
                    version_ok=0
                fi
                if [[ "$status" == "healthy" && "$token_stale" == "0" && "$version_ok" == "1" ]]; then
                    healthy=1
                fi
            fi
        fi

        if (( healthy == 1 )); then
            local ver_note="" pid_note=""
            if [[ -n "$actual_version_raw" ]]; then ver_note="v${actual_version_raw}"; fi
            if [[ -n "$listen_pid" ]]; then
                if [[ -n "$ver_note" ]]; then pid_note=", PID: ${listen_pid}"; else pid_note="PID: ${listen_pid}"; fi
            fi
            local detail_note=""
            if [[ -n "${ver_note}${pid_note}" ]]; then detail_note=" (${ver_note}${pid_note})"; fi
            log_ok "Shioaji API Server 已在 127.0.0.1:${API_PORT} 健康運行中${detail_note}"
            warn_running_ca_status "$API_PORT"
            need_start=0
        elif (( is_cli_server == 0 )); then
            local owner_label="未知程序"
            if (( is_desktop_sidecar == 1 )); then
                owner_label="Shioaji Pro 桌面版 (${proc_path:-$proc_cmd})"
            elif [[ -n "$proc_name" ]]; then
                owner_label="${proc_name} (${proc_path:-unknown})"
            fi
            local pid_label="${listen_pid:-unknown}"
            log_err "Port ${API_PORT} 目前被 ${owner_label} (PID: ${pid_label}) 佔用，且未通過健康／版本檢查 (需求: ${expected_version_raw})。"
            log_warn "為避免誤關桌面版或其他服務，請先手動關閉它後再重試。"
            exit 1
        else
            local reason="狀態異常或 Token 已過期"
            if [[ -n "$actual_version_raw" && -n "$expected_version" ]] \
                && [[ "$(convert_to_canon_version "$actual_version_raw")" != "$expected_version" ]]; then
                reason="版本不符 (目前: ${actual_version_raw}, 需求: ${expected_version_raw})"
            fi
            log_warn "偵測到 CLI Shioaji API Server ${reason} (PID: ${listen_pid})，正在重新啟動..."
            shioaji server stop >/dev/null 2>&1 || true
            sleep 1
            if kill -0 "$listen_pid" 2>/dev/null; then
                kill "$listen_pid" 2>/dev/null || true
                sleep 1
            fi
            if kill -0 "$listen_pid" 2>/dev/null; then
                kill -9 "$listen_pid" 2>/dev/null || true
                sleep 1
            fi
            sleep 1
        fi
    fi

    if (( need_start == 1 )); then
        if [[ ! -f "$env_file" ]]; then
            log_err "找不到 .env 與 .env.example，無法啟動 Shioaji API Server。"
            exit 1
        fi
        if ! validate_env_file "$env_file"; then
            log_warn "偵測到 .env 尚未設定有效的 SJ_API_KEY / SJ_SEC_KEY，請先編輯 .env 填入你的金鑰後再重新執行。"
            exit 1
        fi
        warn_env_ca_issues "$env_file"

        if [[ -n "$expected_version" ]]; then
            local cli_ver
            cli_ver="$(get_cli_shioaji_version)"
            if [[ -n "$cli_ver" && "$(convert_to_canon_version "$cli_ver")" != "$expected_version" ]]; then
                log_warn "警告：本機 shioaji CLI 版本為 ${cli_ver}，與專案 SHIOAJI_VERSION (${expected_version_raw}) 不符，美股等新功能可能失敗。"
            fi
        fi

        log_info "正在啟動 Shioaji API Server (127.0.0.1:${API_PORT})..."
        export SJ_BIND_ADDR="127.0.0.1:${API_PORT}"
        export SJ_HTTP_ADDR="127.0.0.1:${API_PORT}"

        local -a server_args=("server" "start" "--no-open")
        if ! env_has_receive_window "$env_file"; then
            # 容許本機時鐘些微誤差（最多 3 分鐘），避免 Sign data is timeout
            server_args+=("--receive-window" "180000")
        fi

        nohup shioaji "${server_args[@]}" >/dev/null 2>&1 &
        local server_pid=$!

        # 等待 API Server 就緒且健康 (最多等待 20 秒)
        local ready=0 started_ver="" server_failed=0
        local i=0
        while (( i < 40 )); do
            i=$((i + 1))
            if ! kill -0 "$server_pid" 2>/dev/null; then
                local wait_rc=0
                wait "$server_pid" 2>/dev/null || wait_rc=$?
                if (( wait_rc != 0 )); then
                    server_failed=1
                    break
                fi
            fi
            sleep 0.5
            if ! is_tcp_port_open "127.0.0.1" "$API_PORT"; then
                continue
            fi
            local health_resp
            health_resp="$(http_get "$HEALTH_URL" 2 2>/dev/null || true)"
            if [[ -n "$health_resp" ]]; then
                local parsed status="" stale="" ver=""
                parsed="$(parse_health_json "$health_resp" || true)"
                if [[ -n "$parsed" ]]; then
                    IFS=$'\t' read -r status stale ver <<<"$parsed"
                    if [[ "$status" == "healthy" ]]; then
                        started_ver="$ver"
                        ready=1
                        break
                    fi
                fi
            fi
        done

        if (( ready == 1 )); then
            local ver_text=""
            if [[ -n "$started_ver" ]]; then
                ver_text=" (v${started_ver})"
            fi
            log_ok "Shioaji API Server 啟動成功且連線健康${ver_text}！"
            warn_running_ca_status "$API_PORT"
        else
            log_err "Shioaji API Server 啟動失敗或健康檢查未通過，請檢查 .env 憑證與金鑰設定。"
            local log_dir="${HOME}/.shioaji/logs/server-${API_PORT}"
            if [[ -d "$log_dir" ]]; then
                local latest_log
                latest_log="$(ls -1t "${log_dir}"/server.*.log 2>/dev/null | head -n 1 || true)"
                if [[ -n "$latest_log" && -f "$latest_log" ]]; then
                    log_info "最新伺服器紀錄 (${latest_log})："
                    tail -n 8 "$latest_log" 2>/dev/null | while IFS= read -r line; do
                        log_detail "$line"
                    done
                fi
            fi
            if (( server_failed == 1 )) || ! kill -0 "$server_pid" 2>/dev/null; then
                exit 1
            fi
        fi
    fi

    # 2. 檢查並啟動前端 Vite 開發伺服器 (Port 5173)，預設以獨立視窗開啟（可透過 --no-open 略過）
    local app_browser=""
    if (( NO_OPEN == 0 )); then
        app_browser="$(find_app_browser || true)"
    fi

    if is_port_listening "$WEB_PORT"; then
        local web_pid
        web_pid="$(get_listen_pid "$WEB_PORT" || true)"
        log_ok "前端 Vite 伺服器已在 ${WEB_URL} 運行中 (PID: ${web_pid:-unknown})"
        if (( NO_OPEN == 1 )); then
            log_cyan "[*] 已停用自動開啟瀏覽器，請自行開啟: ${WEB_URL}"
        else
            log_cyan "[*] 正在開啟視窗: ${WEB_URL}"
            open_terminal_window "$WEB_URL" "$app_browser"
        fi
    else
        log_info "正在啟動前端 Vite 開發伺服器 (${WEB_URL})..."
        if (( NO_OPEN == 1 )); then
            log_cyan "[*] 已停用自動開啟瀏覽器，啟動完成後請自行開啟: ${WEB_URL}"
        else
            trap cleanup_browser_waiter EXIT INT TERM
            (
                local ready_web=0 j=0
                while (( j < 120 )); do
                    j=$((j + 1))
                    if is_tcp_port_open "127.0.0.1" "$WEB_PORT"; then
                        ready_web=1
                        break
                    fi
                    sleep 0.25
                done
                if (( ready_web == 1 )); then
                    open_terminal_window "$WEB_URL" "$app_browser"
                fi
            ) &
            BROWSER_WAITER_PID=$!
        fi

        # 在當前終端前景執行 pnpm dev (按 Ctrl+C 可停止前端)
        pnpm dev
    fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi

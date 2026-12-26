#!/usr/bin/env bash
# Shioaji Pro App — 一鍵重啟開發服務腳本 (Linux Bash)
# 支援 systemd --user 服務 (shioaji-pro-dev.service) 與直接啟動 start-dev.sh 兩種模式。
# 用法：./restart-dev.sh [--skip-install | --install] [--restart-api] [--no-open] [--no-wait]

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

SERVICE_NAME="${SHIOAJI_DEV_SERVICE:-shioaji-pro-dev.service}"
API_PORT=21322
WEB_PORT=5173
HEALTH_URL="http://127.0.0.1:${API_PORT}/api/v1/health"
WEB_URL="http://127.0.0.1:${WEB_PORT}/"
LOG_FILE="${SCRIPT_DIR}/logs/start-dev.log"

SKIP_INSTALL=0
FORCE_INSTALL=0
RESTART_API=0
NO_OPEN=0
NO_WAIT=0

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
Shioaji Pro App — 一鍵重啟開發服務腳本 (Linux Bash)

用法：
  ./restart-dev.sh [選項]

選項：
  --install         強制執行 pnpm install（預設會在 lockfile/package.json 較新或缺漏時自動執行）
  --skip-install    略過 pnpm install，直接重啟服務
  --restart-api     非 systemd 模式下，一併停止並重啟 CLI Shioaji API Server (21322)
                    （systemd 模式預設會重啟整個服務群組，含 API 與 Vite）
  --no-open         非 systemd 模式下，轉傳 --no-open 給 start-dev.sh（不自動開啟瀏覽器）
  --no-wait         重啟後不等待健康檢查完成
  -h, --help        顯示此說明訊息

環境變數：
  SHIOAJI_DEV_SERVICE   指定 systemd --user 服務名稱（預設：shioaji-pro-dev.service）
EOF
}

parse_args() {
    SKIP_INSTALL=0
    FORCE_INSTALL=0
    RESTART_API=0
    NO_OPEN=0
    NO_WAIT=0

    local arg
    for arg in "$@"; do
        case "$arg" in
            --skip-install)
                SKIP_INSTALL=1
                ;;
            --install)
                FORCE_INSTALL=1
                ;;
            --restart-api)
                RESTART_API=1
                ;;
            --no-open|-no-open|--no-browser|-no-browser|-NoOpen|-NoBrowser)
                NO_OPEN=1
                ;;
            --no-wait)
                NO_WAIT=1
                ;;
            -h|--help)
                print_usage
                return 10
                ;;
            *)
                log_err "不支援的參數：$arg（使用 --help 查看可用選項）"
                return 2
                ;;
        esac
    done

    if (( SKIP_INSTALL == 1 && FORCE_INSTALL == 1 )); then
        log_err "--skip-install 與 --install 不能同時使用。"
        return 2
    fi
    return 0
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
    local node_install_dir="${XDG_DATA_HOME:-$HOME/.local/share}/nodejs"
    local candidate
    for candidate in \
        "/usr/local/bin" \
        "$HOME/.npm-global/bin" \
        "$pnpm_home" \
        "$HOME/.local/node/bin" \
        "${node_install_dir}/bin" \
        "$HOME/.local/bin"; do
        add_session_path_entry "$candidate"
    done
}

needs_pnpm_install() {
    local modules_yaml="${SCRIPT_DIR}/node_modules/.modules.yaml"
    if [[ ! -f "$modules_yaml" ]]; then
        return 0
    fi
    if [[ -f "${SCRIPT_DIR}/package.json" && "${SCRIPT_DIR}/package.json" -nt "$modules_yaml" ]]; then
        return 0
    fi
    if [[ -f "${SCRIPT_DIR}/pnpm-lock.yaml" && "${SCRIPT_DIR}/pnpm-lock.yaml" -nt "$modules_yaml" ]]; then
        return 0
    fi
    return 1
}

maybe_run_pnpm_install() {
    if (( SKIP_INSTALL == 1 )); then
        log_info "已依 --skip-install 略過 pnpm install。"
        return 0
    fi

    if (( FORCE_INSTALL == 0 )) && ! needs_pnpm_install; then
        log_ok "依賴套件已是最新，略過 pnpm install（如需強制執行請加 --install）。"
        return 0
    fi

    if ! command -v pnpm >/dev/null 2>&1; then
        log_warn "找不到 pnpm，將由 start-dev.sh 自動檢查並安裝。"
        return 0
    fi

    log_info "偵測到套件設定更新或強制安裝，正在執行 pnpm install..."
    if ! pnpm install; then
        log_err "pnpm install 失敗，請先排查後再重啟。"
        exit 1
    fi
    log_ok "pnpm install 完成。"
}

has_systemd_user_service() {
    command -v systemctl >/dev/null 2>&1 || return 1
    systemctl --user status >/dev/null 2>&1 || [[ "$(systemctl --user is-system-running 2>/dev/null || true)" =~ ^(running|degraded|starting)$ ]] || return 1
    systemctl --user cat "$SERVICE_NAME" >/dev/null 2>&1
}

http_get() {
    local url="$1"
    local timeout_sec="${2:-3}"
    if command -v curl >/dev/null 2>&1; then
        curl -fsS --max-time "$timeout_sec" "$url"
        return $?
    fi
    if command -v wget >/dev/null 2>&1; then
        wget -qO- -T "$timeout_sec" "$url"
        return $?
    fi
    if command -v python3 >/dev/null 2>&1; then
        python3 -c "import sys, urllib.request; print(urllib.request.urlopen(sys.argv[1], timeout=float(sys.argv[2])).read().decode('utf-8'))" "$url" "$timeout_sec" 2>/dev/null
        return $?
    fi
    return 1
}

parse_health_json() {
    local json_text="$1"
    command -v python3 >/dev/null 2>&1 || return 1
    printf '%s' "$json_text" | python3 -c "import json, sys
d = json.load(sys.stdin)
status = str(d.get('status') or '')
stale = '1' if d.get('token_stale') else '0'
ver = str(d.get('version') or '')
print(f'{status}\t{stale}\t{ver}')" 2>/dev/null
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

is_vite_proc() {
    local proc_name="${1:-}"
    local proc_cmd="${2:-}"
    if [[ "$proc_cmd" == *"vite"* && ( "$proc_name" == "node"* || "$proc_cmd" == *"${SCRIPT_DIR}"* ) ]]; then
        return 0
    fi
    return 1
}

stop_pid_gracefully() {
    local pid="$1"
    local label="$2"
    kill "$pid" 2>/dev/null || true
    local i=0
    while (( i < 10 )); do
        i=$((i + 1))
        if ! kill -0 "$pid" 2>/dev/null; then
            return 0
        fi
        sleep 0.3
    done
    log_warn "${label} (PID: ${pid}) 未回應 SIGTERM，改送 SIGKILL..."
    kill -9 "$pid" 2>/dev/null || true
    sleep 0.5
}

stop_vite_if_running() {
    local listen_pid
    listen_pid="$(get_listen_pid "$WEB_PORT" || true)"
    [[ -n "$listen_pid" ]] || return 0

    local proc_name proc_cmd
    proc_name="$(get_proc_name "$listen_pid")"
    proc_cmd="$(get_proc_cmdline "$listen_pid")"

    if is_vite_proc "$proc_name" "$proc_cmd"; then
        log_info "正在停止舊的前端 Vite 伺服器 (PID: ${listen_pid})..."
        stop_pid_gracefully "$listen_pid" "Vite"
    else
        log_err "Port ${WEB_PORT} 被非 Vite 程序佔用：${proc_name:-unknown} (PID: ${listen_pid})，已停止操作避免誤殺。"
        exit 1
    fi
}

stop_cli_api_if_running() {
    local listen_pid
    listen_pid="$(get_listen_pid "$API_PORT" || true)"
    [[ -n "$listen_pid" ]] || return 0

    local proc_name proc_path proc_cmd
    proc_name="$(get_proc_name "$listen_pid")"
    proc_path="$(get_proc_path "$listen_pid")"
    proc_cmd="$(get_proc_cmdline "$listen_pid")"

    if is_cli_server_proc "$proc_name" "$proc_path" "$proc_cmd"; then
        log_info "正在停止舊的 CLI Shioaji API Server (PID: ${listen_pid})..."
        if command -v shioaji >/dev/null 2>&1; then
            shioaji server stop >/dev/null 2>&1 || true
            sleep 1
        fi
        if kill -0 "$listen_pid" 2>/dev/null; then
            stop_pid_gracefully "$listen_pid" "shioaji server"
        fi
    else
        log_err "Port ${API_PORT} 被非 CLI Shioaji 程序佔用：${proc_name:-unknown} (${proc_path:-$proc_cmd}, PID: ${listen_pid})，已停止操作避免誤殺。"
        exit 1
    fi
}

show_recent_logs() {
    if [[ -f "$LOG_FILE" ]]; then
        log_info "最新服務紀錄 (${LOG_FILE})："
        tail -n 15 "$LOG_FILE" 2>/dev/null | while IFS= read -r line; do
            log_detail "$line"
        done
    else
        log_info "可透過以下指令查看紀錄：journalctl --user -u ${SERVICE_NAME} -n 30"
    fi
}

wait_for_services() {
    local api_ready=0 api_ver="" web_ready=0
    local i=0
    while (( i < 50 )); do
        i=$((i + 1))

        if ! systemctl --user is-active --quiet "$SERVICE_NAME"; then
            log_err "服務 ${SERVICE_NAME} 未處於 active 狀態。"
            show_recent_logs
            return 1
        fi

        if (( api_ready == 0 )); then
            local health_json=""
            health_json="$(http_get "$HEALTH_URL" 2 2>/dev/null || true)"
            if [[ -n "$health_json" ]]; then
                local parsed status="" stale="" ver=""
                parsed="$(parse_health_json "$health_json" || true)"
                if [[ -n "$parsed" ]]; then
                    IFS=$'\t' read -r status stale ver <<<"$parsed"
                    if [[ "$status" == "healthy" && "$stale" == "0" ]]; then
                        api_ready=1
                        api_ver="$ver"
                    fi
                fi
            fi
        fi

        if (( web_ready == 0 )); then
            if http_get "$WEB_URL" 2 >/dev/null 2>&1; then
                web_ready=1
            fi
        fi

        if (( api_ready == 1 && web_ready == 1 )); then
            local ver_text=""
            if [[ -n "$api_ver" ]]; then
                ver_text=" (v${api_ver})"
            fi
            log_ok "Shioaji API Server 就緒${ver_text}：http://127.0.0.1:${API_PORT}"
            log_ok "Vite 前端伺服器就緒：${WEB_URL}"
            return 0
        fi

        sleep 0.5
    done

    if (( api_ready == 0 )); then
        log_err "等待 Shioaji API Server (127.0.0.1:${API_PORT}) 健康檢查逾時。"
    fi
    if (( web_ready == 0 )); then
        log_err "等待 Vite 前端伺服器 (${WEB_URL}) 回應逾時。"
    fi
    show_recent_logs
    return 1
}

restart_via_systemd() {
    log_info "正在重啟 systemd 服務：${SERVICE_NAME}..."
    if ! systemctl --user restart "$SERVICE_NAME"; then
        log_err "systemctl --user restart ${SERVICE_NAME} 失敗。"
        show_recent_logs
        exit 1
    fi

    if (( NO_WAIT == 1 )); then
        log_ok "已送出重啟指令（--no-wait）。"
        log_cyan "[*] 查看狀態：systemctl --user status ${SERVICE_NAME}"
        return 0
    fi

    log_info "正在等待 API Server 與 Vite 就緒..."
    if ! wait_for_services; then
        exit 1
    fi

    log_cyan "[*] 查看紀錄：tail -f ${LOG_FILE}"
    log_cyan "[*] 完成後請重新整理瀏覽器頁面。"
}

restart_directly() {
    log_info "未偵測到 systemd 服務 ${SERVICE_NAME}，改用直接重啟流程。"
    if (( RESTART_API == 1 )); then
        stop_cli_api_if_running
    fi
    stop_vite_if_running

    local -a start_args=()
    if (( NO_OPEN == 1 )); then
        start_args+=("--no-open")
    fi

    exec "${SCRIPT_DIR}/start-dev.sh" "${start_args[@]}"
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
    update_session_path

    log_cyan "========================================"
    log_cyan "  Shioaji Pro App 服務重啟程序"
    log_cyan "========================================"

    maybe_run_pnpm_install

    if has_systemd_user_service; then
        restart_via_systemd
    else
        restart_directly
    fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi

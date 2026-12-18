#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

INSTALL_DIR="${INSTALL_DIR:-${HOME}/.neapu-music/server}"
SERVICE_NAME="${SERVICE_NAME:-neapu-music-server}"
SYSTEMD_USER_DIR="${XDG_CONFIG_HOME:-${HOME}/.config}/systemd/user"
SERVICE_FILE="${SYSTEMD_USER_DIR}/${SERVICE_NAME}.service"
CURRENT_USER="${USER:-$(id -un)}"

TMP_DIST_DIR=""

info() {
    printf '[deploy] %s\n' "$*"
}

warn() {
    printf '[deploy] WARNING: %s\n' "$*" >&2
}

die() {
    printf '[deploy] ERROR: %s\n' "$*" >&2
    exit 1
}

cleanup() {
    if [[ -n "${TMP_DIST_DIR}" && -d "${TMP_DIST_DIR}" ]]; then
        rm -rf "${TMP_DIST_DIR}"
    fi
}
trap cleanup EXIT

usage() {
    cat <<EOF
用法: $(basename "$0")

编译 neapu-music-server，安装到用户目录并配置 systemd 用户级服务（开机自启）。

环境变量（可选）:
  INSTALL_DIR   安装目录，默认: \${HOME}/.neapu-music/server
  SERVICE_NAME  systemd 服务名，默认: neapu-music-server
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
    usage
    exit 0
fi

if [[ "${EUID}" -eq 0 ]]; then
    die "请勿使用 root / sudo 运行此脚本；它用于安装当前用户的用户级服务到 \${HOME}/.neapu-music/server。"
fi

# 1. 加载 Node.js 环境（兼容非交互 shell 下通过 nvm 安装的 Node）
load_node_env() {
    if ! command -v node >/dev/null 2>&1; then
        local nvm_dir="${NVM_DIR:-${HOME}/.nvm}"
        if [[ -s "${nvm_dir}/nvm.sh" ]]; then
            # nvm.sh 内部存在未定义变量引用，临时关闭 nounset
            set +u
            # shellcheck source=/dev/null
            source "${nvm_dir}/nvm.sh"
            set -u
        fi
    fi

    if ! command -v node >/dev/null 2>&1; then
        die "未找到 node，请先安装 Node.js（需要支持 node:sqlite 的版本，如 Node 22.5+）。"
    fi

    NODE_BIN="$(command -v node)"
    if command -v readlink >/dev/null 2>&1; then
        NODE_BIN="$(readlink -f "${NODE_BIN}" 2>/dev/null || printf '%s' "${NODE_BIN}")"
    fi

    info "使用 Node.js: ${NODE_BIN} ($("${NODE_BIN}" -v))"
}

# 2. 检测包管理器（优先使用项目指定的 yarn，缺失时回退到 corepack yarn 或 npm）
detect_pkg_manager() {
    if command -v yarn >/dev/null 2>&1; then
        PKG_MGR="yarn"
        YARN_CMD=(yarn)
    elif command -v corepack >/dev/null 2>&1; then
        PKG_MGR="yarn"
        YARN_CMD=(corepack yarn)
    elif command -v npm >/dev/null 2>&1; then
        PKG_MGR="npm"
        warn "未找到 yarn，将回退使用 npm 进行构建与安装。"
    else
        die "未找到 yarn 或 npm，无法安装依赖和编译项目。"
    fi

    if [[ "${PKG_MGR}" == "yarn" ]]; then
        local yarn_ver
        yarn_ver="$("${YARN_CMD[@]}" --version)"
        YARN_MAJOR="${yarn_ver%%.*}"
        info "使用包管理器: yarn ${yarn_ver}"
    else
        info "使用包管理器: npm $(npm --version)"
    fi
}

# 3. 编译 TypeScript
build_project() {
    info "在项目目录安装依赖并编译: ${PROJECT_DIR}"
    (
        cd "${PROJECT_DIR}"
        if [[ "${PKG_MGR}" == "yarn" ]]; then
            if [[ "${YARN_MAJOR}" -ge 2 ]]; then
                "${YARN_CMD[@]}" install --immutable
            else
                "${YARN_CMD[@]}" install --frozen-lockfile
            fi
            rm -rf dist
            "${YARN_CMD[@]}" build
        else
            if [[ -f package-lock.json ]]; then
                npm ci
            else
                npm install
            fi
            rm -rf dist
            npm run build
        fi
    )

    if [[ ! -f "${PROJECT_DIR}/dist/index.js" ]]; then
        die "编译产物 ${PROJECT_DIR}/dist/index.js 不存在，构建失败。"
    fi
}

# 4. 安装到目标目录（保留已有数据库 music.db、音乐文件 music/ 与 .env 配置）
install_files() {
    info "安装到目录: ${INSTALL_DIR}（保留已有数据与 .env）"
    mkdir -p "${INSTALL_DIR}"

    cp "${PROJECT_DIR}/package.json" "${INSTALL_DIR}/package.json"

    if [[ "${PKG_MGR}" == "yarn" ]]; then
        [[ -f "${PROJECT_DIR}/yarn.lock" ]] && cp "${PROJECT_DIR}/yarn.lock" "${INSTALL_DIR}/yarn.lock"
        [[ -f "${PROJECT_DIR}/.yarnrc.yml" ]] && cp "${PROJECT_DIR}/.yarnrc.yml" "${INSTALL_DIR}/.yarnrc.yml"
        if [[ -d "${PROJECT_DIR}/.yarn/releases" ]]; then
            mkdir -p "${INSTALL_DIR}/.yarn"
            cp -a "${PROJECT_DIR}/.yarn/releases" "${INSTALL_DIR}/.yarn/"
        fi
    fi

    info "安装生产依赖到 ${INSTALL_DIR}/node_modules ..."
    (
        # 避免通过 `yarn deploy` 调用时继承父级 Yarn / npm 的上下文环境变量
        unset PROJECT_CWD INIT_CWD npm_config_prefix npm_package_json
        cd "${INSTALL_DIR}"
        if [[ "${PKG_MGR}" == "yarn" ]]; then
            if [[ "${YARN_MAJOR}" -ge 2 ]]; then
                "${YARN_CMD[@]}" workspaces focus --production
            else
                "${YARN_CMD[@]}" install --production --frozen-lockfile
            fi
        else
            npm install --omit=dev --no-audit --no-fund
        fi
    )

    # 先拷贝到临时目录再替换 dist，避免依赖安装失败时破坏现有产物
    TMP_DIST_DIR="${INSTALL_DIR}/.dist.tmp.$$"
    rm -rf "${TMP_DIST_DIR}"
    cp -a "${PROJECT_DIR}/dist" "${TMP_DIST_DIR}"
    rm -rf "${INSTALL_DIR}/dist"
    mv "${TMP_DIST_DIR}" "${INSTALL_DIR}/dist"
    TMP_DIST_DIR=""
}

# 5. 生成用户级 systemd 服务文件
write_systemd_unit() {
    info "写入用户级服务配置: ${SERVICE_FILE}"
    mkdir -p "${SYSTEMD_USER_DIR}"

    cat > "${SERVICE_FILE}" <<EOF
[Unit]
Description=Neapu Music Server
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
Environment=NODE_ENV=production
EnvironmentFile=-${INSTALL_DIR}/.env
ExecStart="${NODE_BIN}" "${INSTALL_DIR}/dist/index.js"
Restart=on-failure
RestartSec=5
TimeoutStopSec=15
StandardOutput=journal
StandardError=journal
SyslogIdentifier=${SERVICE_NAME}

[Install]
WantedBy=default.target
EOF
    chmod 644 "${SERVICE_FILE}"
}

# 6. 开启用户 linger（确保开机未登录时也会自动拉起用户级服务）
enable_linger() {
    if ! command -v loginctl >/dev/null 2>&1; then
        warn "未找到 loginctl，无法自动配置 linger；若需开机未登录自动启动，请手动确认系统支持。"
        return 0
    fi

    local linger_state=""
    linger_state="$(loginctl show-user "${CURRENT_USER}" -p Linger --value 2>/dev/null || true)"
    if [[ "${linger_state}" == "yes" ]]; then
        info "用户 ${CURRENT_USER} 已开启 linger（开机自动启动已就绪）"
        return 0
    fi

    info "为用户 ${CURRENT_USER} 开启 linger（开机无登录自动启动）..."
    if loginctl enable-linger "${CURRENT_USER}" 2>/dev/null; then
        info "已成功开启 linger"
    elif command -v sudo >/dev/null 2>&1 && sudo loginctl enable-linger "${CURRENT_USER}"; then
        info "已通过 sudo 成功开启 linger"
    else
        warn "未能自动开启 linger，系统重启且用户未登录时服务可能不会自启。"
        warn "请手动执行：sudo loginctl enable-linger ${CURRENT_USER}"
    fi
}

# 7. 重载、启用并重启用户级服务
enable_and_start_service() {
    if ! command -v systemctl >/dev/null 2>&1; then
        die "未找到 systemctl，无法配置 systemd 用户级服务。"
    fi

    export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
    if [[ -z "${DBUS_SESSION_BUS_ADDRESS:-}" && -S "${XDG_RUNTIME_DIR}/bus" ]]; then
        export DBUS_SESSION_BUS_ADDRESS="unix:path=${XDG_RUNTIME_DIR}/bus"
    fi

    if ! systemctl --user show-environment >/dev/null 2>&1; then
        die "无法连接到 systemd --user 会话总线（XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR}）。服务文件已写入 ${SERVICE_FILE}，请在有效的 systemd 用户会话中手动执行：systemctl --user daemon-reload && systemctl --user enable --now ${SERVICE_NAME}.service"
    fi

    info "重载 systemd 用户级配置并启用服务..."
    systemctl --user daemon-reload
    systemctl --user enable "${SERVICE_NAME}.service"
    systemctl --user restart "${SERVICE_NAME}.service"

    sleep 1
    if systemctl --user is-active --quiet "${SERVICE_NAME}.service"; then
        info "服务 ${SERVICE_NAME}.service 已启动并运行中！"
    else
        warn "服务 ${SERVICE_NAME}.service 未处于 active 状态，最近日志如下："
        journalctl --user -u "${SERVICE_NAME}.service" -n 20 --no-pager >&2 || true
        die "服务启动失败，请检查上述日志。"
    fi
}

main() {
    load_node_env
    detect_pkg_manager
    build_project
    install_files
    write_systemd_unit
    enable_linger
    enable_and_start_service

    cat <<EOF

部署完成！
  安装目录: ${INSTALL_DIR}
  服务文件: ${SERVICE_FILE}
  查看状态: systemctl --user status ${SERVICE_NAME}
  查看日志: journalctl --user -u ${SERVICE_NAME} -f
  重启服务: systemctl --user restart ${SERVICE_NAME}
  停止服务: systemctl --user stop ${SERVICE_NAME}
EOF
}

main "$@"

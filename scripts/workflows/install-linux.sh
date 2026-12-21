#!/usr/bin/env bash
set -euo pipefail

SERVICE_NAME="kidsguard-desktop-bridge.service"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
SERVER_DIR="$REPO_ROOT/server"
BRIDGE_SCRIPT="$SERVER_DIR/src/scripts/desktop-bridge.js"
TEMPLATE_PATH="$SCRIPT_DIR/kidsguard-desktop-bridge.service.template"
LOGS_DIR="$REPO_ROOT/.local-logs"
UNIT_PATH="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$SERVICE_NAME"

INTERVAL_SECONDS="300"
SAMPLE_SECONDS="15"
API_URL="http://127.0.0.1:3000"
TOKEN_FILE="$REPO_ROOT/.local-desktop-agent-token.json"
DRY_RUN="0"
ACTION="${1:-status}"

usage() {
  cat <<'EOF'
KidsGuard Linux systemd --user Service Installer (kidsguard-desktop-bridge.service)

Usage:
  bash scripts/workflows/install-linux.sh <install|status|uninstall> [options]

Options:
  --interval <seconds>   Sync interval for --watch (30..86400, default: 300)
  --sample <seconds>     Active window sample interval (5..300, default: 15)
  --api <url>            KidsGuard API base URL (default: http://127.0.0.1:3000)
  --token-file <path>    Paired device token file path (default: .local-desktop-agent-token.json)
  --unit-file <path>     Override target systemd user unit path
  --dry-run              Render and print preview without writing or calling systemctl
  --help, -h             Show this help message
EOF
}

if [[ "$ACTION" == "-h" || "$ACTION" == "--help" ]]; then
  usage
  exit 0
fi

if [[ $# -gt 0 ]]; then
  shift
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --interval)
      [[ $# -ge 2 ]] || { echo "Error: --interval requires a value" >&2; exit 1; }
      INTERVAL_SECONDS="$2"
      shift 2
      ;;
    --sample)
      [[ $# -ge 2 ]] || { echo "Error: --sample requires a value" >&2; exit 1; }
      SAMPLE_SECONDS="$2"
      shift 2
      ;;
    --api)
      [[ $# -ge 2 ]] || { echo "Error: --api requires a value" >&2; exit 1; }
      API_URL="$2"
      shift 2
      ;;
    --token-file)
      [[ $# -ge 2 ]] || { echo "Error: --token-file requires a value" >&2; exit 1; }
      TOKEN_FILE="$2"
      shift 2
      ;;
    --unit-file)
      [[ $# -ge 2 ]] || { echo "Error: --unit-file requires a value" >&2; exit 1; }
      UNIT_PATH="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN="1"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: Unknown option '$1'" >&2
      usage >&2
      exit 1
      ;;
  esac
done

replace_literal() {
  local input="$1"
  local token="$2"
  local replacement="$3"
  local result=""
  while [[ "$input" == *"$token"* ]]; do
    result+="${input%%"$token"*}$replacement"
    input="${input#*"$token"}"
  done
  printf '%s%s' "$result" "$input"
}

systemd_escape_quoted() {
  local s="$1"
  s="$(replace_literal "$s" '\' '\\')"
  s="$(replace_literal "$s" '"' '\"')"
  s="$(replace_literal "$s" "%" "%%")"
  printf '%s' "$s"
}

systemd_escape_path() {
  local s="$1"
  s="$(replace_literal "$s" "%" "%%")"
  printf '%s' "$s"
}

validate_inputs() {
  if [[ ! "$INTERVAL_SECONDS" =~ ^[0-9]+$ ]] || (( INTERVAL_SECONDS < 30 || INTERVAL_SECONDS > 86400 )); then
    echo "Error: --interval must be an integer between 30 and 86400." >&2
    exit 1
  fi
  if [[ ! "$SAMPLE_SECONDS" =~ ^[0-9]+$ ]] || (( SAMPLE_SECONDS < 5 || SAMPLE_SECONDS > 300 )); then
    echo "Error: --sample must be an integer between 5 and 300." >&2
    exit 1
  fi
  if [[ ! "$API_URL" =~ ^https?://[^[:space:]]+$ ]]; then
    echo "Error: --api must be a valid http:// or https:// URL without whitespace." >&2
    exit 1
  fi
  API_URL="${API_URL%/}"
  if [[ -z "$TOKEN_FILE" || "$TOKEN_FILE" == *$'\n'* || "$TOKEN_FILE" == *$'\r'* ]]; then
    echo "Error: --token-file path is invalid." >&2
    exit 1
  fi
}

render_unit() {
  local node_bin="$1"
  local log_out="$LOGS_DIR/linux-bridge.out.log"
  local log_err="$LOGS_DIR/linux-bridge.err.log"

  local content
  content="$(<"$TEMPLATE_PATH")"
  content="$(replace_literal "$content" "__NODE_BIN__" "$(systemd_escape_quoted "$node_bin")")"
  content="$(replace_literal "$content" "__BRIDGE_SCRIPT__" "$(systemd_escape_quoted "$BRIDGE_SCRIPT")")"
  content="$(replace_literal "$content" "__INTERVAL_SECONDS__" "$INTERVAL_SECONDS")"
  content="$(replace_literal "$content" "__SAMPLE_SECONDS__" "$SAMPLE_SECONDS")"
  content="$(replace_literal "$content" "__API_URL__" "$(systemd_escape_quoted "$API_URL")")"
  content="$(replace_literal "$content" "__TOKEN_FILE__" "$(systemd_escape_quoted "$TOKEN_FILE")")"
  content="$(replace_literal "$content" "__SERVER_DIR__" "$(systemd_escape_path "$SERVER_DIR")")"
  content="$(replace_literal "$content" "__LOG_OUT__" "$(systemd_escape_path "$log_out")")"
  content="$(replace_literal "$content" "__LOG_ERR__" "$(systemd_escape_path "$log_err")")"
  printf '%s\n' "$content"
}

cmd_install() {
  validate_inputs
  if [[ "$(uname -s)" != "Linux" && "$DRY_RUN" != "1" ]]; then
    echo "Error: install-linux.sh must run on Linux (use --dry-run to preview elsewhere)." >&2
    exit 1
  fi
  if [[ ! -f "$TEMPLATE_PATH" ]]; then
    echo "Error: Template not found at '$TEMPLATE_PATH'." >&2
    exit 1
  fi
  if [[ ! -f "$BRIDGE_SCRIPT" ]]; then
    echo "Error: Bridge script not found at '$BRIDGE_SCRIPT'." >&2
    exit 1
  fi

  local node_bin
  node_bin="$(command -v node || true)"
  if [[ -z "$node_bin" ]]; then
    echo "Error: Node.js 22+ ('node') was not found in PATH." >&2
    exit 1
  fi

  if [[ ! -f "$TOKEN_FILE" ]]; then
    echo "Warning: Token file not found at '$TOKEN_FILE'." >&2
    echo "  Pair first: cd \"$SERVER_DIR\" && npm run desktop:sync -- --pair-code XXXX-XXXX" >&2
  fi

  local rendered
  rendered="$(render_unit "$node_bin")"

  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[Dry-Run] Target systemd user unit: $UNIT_PATH"
    printf '%s\n' "$rendered"
    exit 0
  fi

  if ! command -v systemctl >/dev/null 2>&1; then
    echo "Error: systemctl is not available on this host." >&2
    exit 1
  fi

  mkdir -p "$LOGS_DIR" "$(dirname "$UNIT_PATH")"
  local tmp_unit="${UNIT_PATH}.tmp.$$"
  umask 077
  printf '%s\n' "$rendered" > "$tmp_unit"
  chmod 600 "$tmp_unit"
  mv -f "$tmp_unit" "$UNIT_PATH"

  systemctl --user daemon-reload
  systemctl --user enable --now "$SERVICE_NAME"

  echo "Installed and enabled systemd user service '$SERVICE_NAME'."
  echo "  Unit : $UNIT_PATH"
  echo "  Logs : $LOGS_DIR/linux-bridge.{out,err}.log"
  echo "  Note : On X11, install 'xdotool' or 'xprop' for active-window tracking."
}

cmd_status() {
  echo "=== KidsGuard Linux systemd --user Status ($SERVICE_NAME) ==="
  if [[ -f "$UNIT_PATH" ]]; then
    echo "  Installed : Yes ($UNIT_PATH)"
  else
    echo "  Installed : No ($UNIT_PATH)"
  fi
  if [[ -f "$TOKEN_FILE" ]]; then
    echo "  TokenFile : $TOKEN_FILE (present)"
  else
    echo "  TokenFile : $TOKEN_FILE (missing)"
  fi
  echo "  LogsDir   : $LOGS_DIR"

  if [[ "$(uname -s)" == "Linux" ]] && command -v systemctl >/dev/null 2>&1; then
    systemctl --user status "$SERVICE_NAME" --no-pager || true
  fi
}

cmd_uninstall() {
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[Dry-Run] Would disable/stop '$SERVICE_NAME' and remove '$UNIT_PATH'."
    exit 0
  fi

  if [[ "$(uname -s)" == "Linux" ]] && command -v systemctl >/dev/null 2>&1; then
    systemctl --user disable --now "$SERVICE_NAME" >/dev/null 2>&1 || true
  fi

  if [[ -f "$UNIT_PATH" ]]; then
    rm -f "$UNIT_PATH"
    echo "Removed systemd user unit '$UNIT_PATH'."
  else
    echo "Systemd user unit '$UNIT_PATH' was not installed."
  fi

  if [[ "$(uname -s)" == "Linux" ]] && command -v systemctl >/dev/null 2>&1; then
    systemctl --user daemon-reload >/dev/null 2>&1 || true
  fi
}

case "$ACTION" in
  install)
    cmd_install
    ;;
  status)
    cmd_status
    ;;
  uninstall)
    cmd_uninstall
    ;;
  *)
    echo "Error: Unsupported action '$ACTION'. Use install, status, or uninstall." >&2
    usage >&2
    exit 1
    ;;
esac

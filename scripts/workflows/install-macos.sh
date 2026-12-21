#!/usr/bin/env bash
set -euo pipefail

LABEL="com.kidsguard.desktop-bridge"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
SERVER_DIR="$REPO_ROOT/server"
BRIDGE_SCRIPT="$SERVER_DIR/src/scripts/desktop-bridge.js"
TEMPLATE_PATH="$SCRIPT_DIR/com.kidsguard.desktop-bridge.plist.template"
LOGS_DIR="$REPO_ROOT/.local-logs"
PLIST_PATH="$HOME/Library/LaunchAgents/$LABEL.plist"

INTERVAL_SECONDS="300"
SAMPLE_SECONDS="15"
API_URL="http://127.0.0.1:3000"
TOKEN_FILE="$REPO_ROOT/.local-desktop-agent-token.json"
DRY_RUN="0"
ACTION="${1:-status}"

usage() {
  cat <<'EOF'
KidsGuard macOS LaunchAgent Installer (com.kidsguard.desktop-bridge)

Usage:
  bash scripts/workflows/install-macos.sh <install|status|uninstall> [options]

Options:
  --interval <seconds>   Sync interval for --watch (30..86400, default: 300)
  --sample <seconds>     Active window sample interval (5..300, default: 15)
  --api <url>            KidsGuard API base URL (default: http://127.0.0.1:3000)
  --token-file <path>    Paired device token file path (default: .local-desktop-agent-token.json)
  --plist <path>         Override target LaunchAgent plist path
  --dry-run              Render and print preview without writing or calling launchctl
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
    --plist)
      [[ $# -ge 2 ]] || { echo "Error: --plist requires a value" >&2; exit 1; }
      PLIST_PATH="$2"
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

xml_escape() {
  local s="$1"
  s="$(replace_literal "$s" "&" "&amp;")"
  s="$(replace_literal "$s" "<" "&lt;")"
  s="$(replace_literal "$s" ">" "&gt;")"
  s="$(replace_literal "$s" '"' "&quot;")"
  s="$(replace_literal "$s" "'" "&apos;")"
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

render_plist() {
  local node_bin="$1"
  local log_out="$LOGS_DIR/macos-bridge.out.log"
  local log_err="$LOGS_DIR/macos-bridge.err.log"
  local path_env="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  local node_dir
  node_dir="$(dirname "$node_bin")"
  if [[ ":$path_env:" != *":$node_dir:"* ]]; then
    path_env="$node_dir:$path_env"
  fi

  local content
  content="$(<"$TEMPLATE_PATH")"
  content="$(replace_literal "$content" "__NODE_BIN__" "$(xml_escape "$node_bin")")"
  content="$(replace_literal "$content" "__BRIDGE_SCRIPT__" "$(xml_escape "$BRIDGE_SCRIPT")")"
  content="$(replace_literal "$content" "__INTERVAL_SECONDS__" "$(xml_escape "$INTERVAL_SECONDS")")"
  content="$(replace_literal "$content" "__SAMPLE_SECONDS__" "$(xml_escape "$SAMPLE_SECONDS")")"
  content="$(replace_literal "$content" "__API_URL__" "$(xml_escape "$API_URL")")"
  content="$(replace_literal "$content" "__TOKEN_FILE__" "$(xml_escape "$TOKEN_FILE")")"
  content="$(replace_literal "$content" "__SERVER_DIR__" "$(xml_escape "$SERVER_DIR")")"
  content="$(replace_literal "$content" "__LOG_OUT__" "$(xml_escape "$log_out")")"
  content="$(replace_literal "$content" "__LOG_ERR__" "$(xml_escape "$log_err")")"
  content="$(replace_literal "$content" "__PATH_ENV__" "$(xml_escape "$path_env")")"
  printf '%s\n' "$content"
}

cmd_install() {
  validate_inputs
  if [[ "$(uname -s)" != "Darwin" && "$DRY_RUN" != "1" ]]; then
    echo "Error: install-macos.sh must run on macOS (use --dry-run to preview elsewhere)." >&2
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
  rendered="$(render_plist "$node_bin")"

  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[Dry-Run] Target LaunchAgent: $PLIST_PATH"
    printf '%s\n' "$rendered"
    exit 0
  fi

  mkdir -p "$LOGS_DIR" "$(dirname "$PLIST_PATH")"
  local tmp_plist="${PLIST_PATH}.tmp.$$"
  umask 077
  printf '%s\n' "$rendered" > "$tmp_plist"
  chmod 600 "$tmp_plist"
  mv -f "$tmp_plist" "$PLIST_PATH"

  local uid_num
  uid_num="$(id -u)"
  launchctl bootout "gui/$uid_num/$LABEL" >/dev/null 2>&1 || launchctl unload "$PLIST_PATH" >/dev/null 2>&1 || true
  if ! launchctl bootstrap "gui/$uid_num" "$PLIST_PATH" >/dev/null 2>&1; then
    launchctl load -w "$PLIST_PATH"
  fi

  echo "Installed and started LaunchAgent '$LABEL'."
  echo "  Plist : $PLIST_PATH"
  echo "  Logs  : $LOGS_DIR/macos-bridge.{out,err}.log"
  echo "  Note  : Grant Accessibility (and optional Full Disk Access for Screen Time) in System Settings -> Privacy & Security."
}

cmd_status() {
  echo "=== KidsGuard macOS LaunchAgent Status ($LABEL) ==="
  if [[ -f "$PLIST_PATH" ]]; then
    echo "  Installed : Yes ($PLIST_PATH)"
  else
    echo "  Installed : No ($PLIST_PATH)"
  fi
  if [[ -f "$TOKEN_FILE" ]]; then
    echo "  TokenFile : $TOKEN_FILE (present)"
  else
    echo "  TokenFile : $TOKEN_FILE (missing)"
  fi
  echo "  LogsDir   : $LOGS_DIR"

  if [[ "$(uname -s)" == "Darwin" ]] && command -v launchctl >/dev/null 2>&1; then
    local uid_num
    uid_num="$(id -u)"
    if launchctl print "gui/$uid_num/$LABEL" >/dev/null 2>&1; then
      echo "  Service   : Loaded in gui/$uid_num"
      launchctl print "gui/$uid_num/$LABEL" | grep -E 'state =|pid =|last exit code =' || true
    else
      echo "  Service   : Not loaded"
    fi
  fi
}

cmd_uninstall() {
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[Dry-Run] Would unload '$LABEL' and remove '$PLIST_PATH'."
    exit 0
  fi

  if [[ "$(uname -s)" == "Darwin" ]] && command -v launchctl >/dev/null 2>&1; then
    local uid_num
    uid_num="$(id -u)"
    launchctl bootout "gui/$uid_num/$LABEL" >/dev/null 2>&1 || launchctl unload "$PLIST_PATH" >/dev/null 2>&1 || true
  fi

  if [[ -f "$PLIST_PATH" ]]; then
    rm -f "$PLIST_PATH"
    echo "Removed LaunchAgent '$PLIST_PATH'."
  else
    echo "LaunchAgent '$PLIST_PATH' was not installed."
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

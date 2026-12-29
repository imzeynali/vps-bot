#!/usr/bin/env bash
# ╔══════════════════════════════════════════════════════════════════════╗
# ║  VPS Bot — One-command installer & manager for Ubuntu                ║
# ║                                                                      ║
# ║  bash <(curl -Ls https://raw.githubusercontent.com/OWNER/REPO/main/install.sh)
# ╚══════════════════════════════════════════════════════════════════════╝
#
# Optional environment overrides:
#   VPSBOT_REPO          GitHub "owner/repo" (or a full git URL)
#   VPSBOT_BRANCH        Branch to deploy (default: main)
#   VPSBOT_NPM_REGISTRY  npm registry mirror (useful on restricted networks)

set -uo pipefail
cd /tmp 2>/dev/null || true

# ───────────────────────────── Settings ─────────────────────────────
INSTALLER_VERSION="1.13.0"
DEFAULT_REPO="YOUR_GITHUB_USERNAME/vps-bot-next"   # ← replace with your own repo
APP_USER="vpsbot"
INSTALL_ROOT="/opt/vps-bot"
APP_DIR="$INSTALL_ROOT/app"
ENV_FILE="$APP_DIR/.env.local"
META_FILE="$INSTALL_ROOT/install.conf"
BACKUP_DIR="$INSTALL_ROOT/backups"
SERVICE="vpsbot"
BILLING="vpsbot-billing"
BLU_SERVICE="vpsbot-blu"
BLU_USER_SYS="vpsblu"
BLU_HOME="/opt/vps-blu"            # code (root-owned)
BLU_DATA="/var/lib/vps-blu"        # bank session (vpsblu only)
BLU_ENV="/etc/vps-blu.env"
BLU_REPO="https://github.com/ErfanRayan2/blu-api.git"
BLU_COMMIT="161b26946be9a974438a360f363fd89c7a4c5339"  # pinned: review before changing
NGINX_CONF="/etc/nginx/sites-available/vpsbot.conf"
NGINX_LINK="/etc/nginx/sites-enabled/vpsbot.conf"
DB_NAME="vpsbot"
DB_USER="vpsbot"
LOG_FILE="/var/log/vpsbot-installer.log"
CMD_PATH="/usr/local/bin/vpsbot"

REPO="${VPSBOT_REPO:-$DEFAULT_REPO}"
BRANCH="${VPSBOT_BRANCH:-main}"
DOMAIN=""
PORT="3000"
CGI_AUTH_URL=""; CGI_APP_CRED_ID=""; CGI_APP_CRED_SECRET=""; CGI_SECURITY_GROUP="allow_all"
CGI_LOCS=(paris nl lv fi)
H3C_AUTH_URL=""; H3C_USERNAME=""; H3C_PASSWORD=""; H3C_USER_DOMAIN="Default"; H3C_PROJECT=""; H3C_PROJECT_DOMAIN="Default"
VIRTUA_API_KEY=""
UPCLOUD_TOKEN=""
XZ_API_KEY=""
XZ_SIGNING_SECRET=""
ZOHAL_TOKEN=""
ZYPHER_API_KEY=""; ZYPHER_API_SECRET=""
H3C_LOCS=(mia dfw sfo waw ala mnl)
h3c_default_region() { case "$1" in mia) echo Miami;; dfw) echo Dallas;; sfo) echo SanFrancisco;; waw) echo Warsaw;; ala) echo Almaty;; mnl) echo Manila;; *) echo "-";; esac; }
h3c_title() { case "$1" in mia) echo "🇺🇸 Miami";; dfw) echo "🇺🇸 Dallas";; sfo) echo "🇺🇸 San Francisco";; waw) echo "🇵🇱 Warsaw";; ala) echo "🇰🇿 Almaty";; mnl) echo "🇵🇭 Manila";; *) echo "$1";; esac; }
cgi_title() { case "$1" in paris) echo "🇫🇷 Paris";; nl) echo "🇳🇱 Netherlands";; lv) echo "🇱🇻 Latvia";; fi) echo "🇫🇮 Finland";; *) echo "$1";; esac; }

# ───────────────────────────── Colors ─────────────────────────────
if [[ -t 1 ]]; then
  R=$'\033[0m'; B=$'\033[1m'; D=$'\033[2m'
  RED=$'\033[38;5;203m'; GRN=$'\033[38;5;78m'; YLW=$'\033[38;5;221m'
  BLU=$'\033[38;5;75m';  CYN=$'\033[38;5;87m'; MAG=$'\033[38;5;177m'; GRY=$'\033[38;5;244m'
else
  R=""; B=""; D=""; RED=""; GRN=""; YLW=""; BLU=""; CYN=""; MAG=""; GRY=""
fi
SPIN=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)

cleanup() { printf '\033[?25h'; }
trap cleanup EXIT
trap 'printf "\n"; echo "  ${YLW}Interrupted.${R}"; exit 130' INT TERM

# ───────────────────────────── UI helpers ─────────────────────────────
hr()   { printf "  ${GRY}%s${R}\n" "──────────────────────────────────────────────────────────────"; }
ok()   { printf "  ${GRN}✔${R} %s\n" "$*"; }
info() { printf "  ${BLU}ℹ${R} %s\n" "$*"; }
warn() { printf "  ${YLW}⚠${R} %s\n" "$*"; }
err()  { printf "  ${RED}✘${R} %s\n" "$*"; }
die()  { err "$*"; exit 1; }
pause() { printf "\n  ${D}Press Enter to continue…${R}"; read -r _ </dev/tty || true; }

banner() {
  clear 2>/dev/null || true
  printf "${CYN}${B}"
  cat <<'ART'

   __     ______  ____    ____   ___ _____
   \ \   / /  _ \/ ___|  | __ ) / _ \_   _|
    \ \ / /| |_) \___ \  |  _ \| | | || |
     \ V / |  __/ ___) | | |_) | |_| || |
      \_/  |_|   |____/  |____/ \___/ |_|
ART
  printf "${R}"
  printf "   ${MAG}Telegram VPS Seller${R} ${GRY}•${R} ${D}Installer & Manager v%s${R}\n\n" "$INSTALLER_VERSION"
}

section() { printf "\n  ${B}${BLU}▌ %s${R}\n" "$*"; hr; }

# Runs a command in the background with a spinner; output goes to the log file.
run_step() {
  local msg="$1"; shift
  printf '\n──── %s ────\n' "$msg" >>"$LOG_FILE"
  ( set -e; "$@" ) >>"$LOG_FILE" 2>&1 &
  local pid=$! i=0
  printf '\033[?25l'
  while kill -0 "$pid" 2>/dev/null; do
    printf "\r  ${CYN}%s${R} %s" "${SPIN[i++ % 10]}" "$msg"
    sleep 0.1
  done
  wait "$pid"; local rc=$?
  printf '\r\033[K\033[?25h'
  if (( rc == 0 )); then
    ok "$msg"
  else
    err "$msg ${RED}(failed)${R}"
    printf "\n  ${D}Last log lines (%s):${R}\n" "$LOG_FILE"
    tail -n 12 "$LOG_FILE" | sed "s/^/    ${GRY}/;s/$/${R}/"
    return "$rc"
  fi
}

clean() { printf '%s' "$1" | tr -d '"$`\\\r\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'; }

# prompt VAR "Label" "default" "regex" "hint"
prompt() {
  local __var="$1" label="$2" def="${3:-}" re="${4:-}" hint="${5:-Invalid value, try again.}" val
  [[ -r /dev/tty ]] || die "No interactive terminal available."
  while true; do
    if [[ -n "$def" ]]; then
      printf "  ${CYN}?${R} %s ${D}[%s]${R}: " "$label" "$def"
    else
      printf "  ${CYN}?${R} %s: " "$label"
    fi
    IFS= read -r val </dev/tty || exit 1
    val="$(clean "$val")"; val="${val:-$def}"
    if [[ -z "$re" || "$val" =~ $re ]]; then printf -v "$__var" '%s' "$val"; return; fi
    warn "$hint"
  done
}

confirm() { # confirm "Question" [default y|n]
  local def="${2:-y}" a hint="Y/n"; [[ "$def" == n ]] && hint="y/N"
  printf "  ${CYN}?${R} %s ${D}[%s]${R}: " "$1" "$hint"
  IFS= read -r a </dev/tty || exit 1
  a="${a:-$def}"; [[ "$a" =~ ^[Yy] ]]
}

# ───────────────────────────── System helpers ─────────────────────────────
need_root() { [[ $EUID -eq 0 ]] || die "Please run as root.  Try:  sudo -i   and then run the command again."; }

check_os() {
  [[ -f /etc/os-release ]] || die "Unsupported system."
  # shellcheck disable=SC1091
  . /etc/os-release
  if [[ "${ID:-}" != "ubuntu" && "${ID_LIKE:-}" != *ubuntu* && "${ID:-}" != "debian" ]]; then
    die "This installer supports Ubuntu (20.04 or newer). Detected: ${PRETTY_NAME:-unknown}"
  fi
  [[ "$(uname -m)" =~ ^(x86_64|aarch64)$ ]] || die "Unsupported CPU architecture: $(uname -m)"
}

is_installed() { [[ -f "$META_FILE" && -d "$APP_DIR/.git" ]]; }
# A failed install leaves meta + code behind but never reaches the systemd step; that is a PARTIAL install, not a finished one.
install_complete() { is_installed && [[ -f "/etc/systemd/system/${SERVICE}.service" ]]; }

load_meta() {
  [[ -f "$META_FILE" ]] || return 0
  # shellcheck disable=SC1090
  . "$META_FILE"
}

save_meta() {
  mkdir -p "$INSTALL_ROOT"
  cat >"$META_FILE" <<EOF
DOMAIN="$DOMAIN"
PORT="$PORT"
REPO="$REPO"
BRANCH="$BRANCH"
EOF
  chmod 600 "$META_FILE"
}

as_app() {
  runuser -u "$APP_USER" -- env HOME="$INSTALL_ROOT" NEXT_TELEMETRY_DISABLED=1 \
    ${VPSBOT_NPM_REGISTRY:+npm_config_registry="$VPSBOT_NPM_REGISTRY"} "$@"
}
app_run() { as_app bash -c "cd '$APP_DIR' && $*"; }

# Running npm/build as root by hand leaves root-owned files (node_modules, .next) that the service user cannot update.
fix_perms() {
  chown -R "$APP_USER":"$APP_USER" "$APP_DIR" 2>/dev/null
  [[ -d "$INSTALL_ROOT/.npm" ]] && chown -R "$APP_USER":"$APP_USER" "$INSTALL_ROOT/.npm" 2>/dev/null
  [[ -f "$ENV_FILE" ]] && chmod 600 "$ENV_FILE"
  return 0
}

repo_url() {
  if [[ "$REPO" == *"://"* || "$REPO" == git@* ]]; then echo "$REPO"; else echo "https://github.com/${REPO}.git"; fi
}

env_get() { grep -m1 "^$1=" "$ENV_FILE" 2>/dev/null | cut -d= -f2- | sed 's/^"//;s/"$//'; }
env_set() {
  local k="$1" v; v="$(clean "$2")"
  local tmp; tmp="$(mktemp)"
  grep -v "^${k}=" "$ENV_FILE" >"$tmp" 2>/dev/null || true
  printf '%s="%s"\n' "$k" "$v" >>"$tmp"
  cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
}

# Like env_set but keeps the value byte-for-byte (used for secrets; callers validate the characters first).
env_put() {
  local k="$1" v="$2" tmp; tmp="$(mktemp)"
  grep -v "^${k}=" "$ENV_FILE" >"$tmp" 2>/dev/null || true
  printf '%s="%s"\n' "$k" "$v" >>"$tmp"
  cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
}

# prompt_secret VAR "Label"  — hidden input, only trims whitespace/CR; rejects characters that would corrupt .env.local
prompt_secret() {
  local __var="$1" label="$2" val
  [[ -r /dev/tty ]] || die "No interactive terminal available."
  while true; do
    printf "  ${CYN}?${R} %s: " "$label"
    IFS= read -rs val </dev/tty || exit 1; printf '\n'
    val="$(printf '%s' "$val" | tr -d '\r\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
    if [[ ${#val} -ge 8 && "$val" != *[\"\$\`\\[:space:]]* ]]; then printf -v "$__var" '%s' "$val"; return; fi
    warn "At least 8 characters; no spaces, quotes, \$ or backslash."
  done
}

public_ip() { curl -4fsS --max-time 6 https://api.ipify.org 2>/dev/null || curl -4fsS --max-time 6 https://ifconfig.me 2>/dev/null || true; }

port_in_use() { ss -H -ltn "sport = :$1" 2>/dev/null | grep -q .; }

tg_api() { # tg_api METHOD  (uses BOT_TOKEN from .env.local)
  curl -fsS --max-time 15 "https://api.telegram.org/bot$(env_get BOT_TOKEN)/$1" 2>/dev/null
}

svc_state() {
  if ! is_installed; then echo "not installed"
  elif systemctl is-active --quiet "$SERVICE"; then echo "running"
  else echo "stopped"; fi
}

status_dot() {
  case "$(svc_state)" in
    running)         printf "${GRN}● running${R}" ;;
    stopped)         printf "${RED}● stopped${R}" ;;
    *)               printf "${GRY}○ not installed${R}" ;;
  esac
}

# ───────────────────────────── Install steps ─────────────────────────────
step_packages() {
  export DEBIAN_FRONTEND=noninteractive
  apt-get -o DPkg::Lock::Timeout=900 update -y
  apt-get -o DPkg::Lock::Timeout=900 install -y --no-install-recommends \
    curl ca-certificates gnupg git openssl nginx certbot python3-certbot-nginx \
    postgresql postgresql-contrib iproute2 dnsutils
}

step_node() {
  export DEBIAN_FRONTEND=noninteractive
  local major=0
  command -v node >/dev/null 2>&1 && major="$(node -p 'process.versions.node.split(".")[0]')"
  if (( major >= 20 )); then return 0; fi
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get -o DPkg::Lock::Timeout=900 install -y nodejs
}

step_swap() {
  local mem_mb; mem_mb="$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)"
  if (( mem_mb < 1800 )) && [[ -z "$(swapon --show --noheadings 2>/dev/null)" ]]; then
    fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
  fi
  return 0
}

step_user() {
  id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$INSTALL_ROOT" --shell /usr/sbin/nologin "$APP_USER"
  mkdir -p "$INSTALL_ROOT" "$BACKUP_DIR"
  chown -R "$APP_USER":"$APP_USER" "$INSTALL_ROOT"
}

step_database() {
  systemctl enable --now postgresql
  local i
  for i in $(seq 1 30); do runuser -u postgres -- pg_isready -q && break; sleep 1; done
  if runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1; then
    runuser -u postgres -- psql -v ON_ERROR_STOP=1 -c "ALTER ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASS}'"
  else
    runuser -u postgres -- psql -v ON_ERROR_STOP=1 -c "CREATE ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASS}'"
  fi
  if ! runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1; then
    runuser -u postgres -- createdb -O "$DB_USER" "$DB_NAME"
  fi
}

step_clone() {
  rm -rf "$APP_DIR"
  as_app git clone --depth 1 --branch "$BRANCH" "$(repo_url)" "$APP_DIR"
}

step_env() {
  umask 077
  cat >"$ENV_FILE" <<EOF
BOT_TOKEN="${BOT_TOKEN}"
WEBHOOK_SECRET="${WEBHOOK_SECRET}"
APP_URL="https://${DOMAIN}"
DATABASE_URL="postgresql://${DB_USER}:${DB_PASS}@127.0.0.1:5432/${DB_NAME}"
ADMIN_IDS="${ADMIN_IDS}"
SUPPORT_USERNAME="${SUPPORT}"
MIN_TOPUP="${MIN_TOPUP}"
MIN_BALANCE_TO_BUY="${MIN_BALANCE}"
REF_PERCENT="${REF_PERCENT}"
CRON_SECRET="${CRON_SECRET}"
VIRT_URL="${VIRT_URL}"
VIRT_API_KEY="${VIRT_API_KEY}"
VIRT_API_PASS="${VIRT_API_PASS}"
VIRT_INSECURE_TLS="${VIRT_INSECURE}"
VIRT_TYPE="kvm"
VIRT_USER_PREFIX="${VIRT_USER_PREFIX}"
VIRT_USER_DOMAIN="${VIRT_USER_DOMAIN}"
VIRT_USER_START="1001"
VPS_HOSTNAME_TEMPLATE="${VPS_HOSTNAME_TEMPLATE}"
EOF
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
}

step_env_cgi() {
  [[ -n "$CGI_APP_CRED_ID" ]] || return 0
  env_put CGI_AUTH_URL "$CGI_AUTH_URL"
  env_put CGI_APP_CRED_ID "$CGI_APP_CRED_ID"
  env_put CGI_APP_CRED_SECRET "$CGI_APP_CRED_SECRET"
  env_put CGI_SECURITY_GROUP "$CGI_SECURITY_GROUP"
  env_put CGI_REGION "eu-north3"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
}

cgi_configured() { [[ -n "$(env_get CGI_APP_CRED_ID)" && -n "$(env_get CGI_APP_CRED_SECRET)" && -n "$(env_get CGI_AUTH_URL)" ]]; }

# HTTP status of a Keystone application-credential login (201 = good, 401 = rejected)
cgi_auth_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H 'Content-Type: application/json' \
    -d "{\"auth\":{\"identity\":{\"methods\":[\"application_credential\"],\"application_credential\":{\"id\":\"$2\",\"secret\":\"$3\"}}}}" \
    "${1%/}/auth/tokens" 2>/dev/null || echo 000
}

# Asks for the HostVDS (OpenStack) credentials; leaving the ID empty skips CGI entirely.
ask_cgi_credentials() {
  local code
  CGI_AUTH_URL="https://os-api.hostvds.com/identity/v3"; CGI_APP_CRED_ID=""; CGI_APP_CRED_SECRET=""; CGI_SECURITY_GROUP="allow_all"
  info "Create it in Horizon: ${B}Identity → Application Credentials${R} (the secret is shown only once). Leave the ID empty to skip."
  prompt CGI_APP_CRED_ID "Application Credential ID" "" '^([A-Za-z0-9-]{8,64})?$' "Letters, digits and dashes only (or leave empty)."
  [[ -n "$CGI_APP_CRED_ID" ]] || { CGI_AUTH_URL=""; return 0; }
  while true; do
    prompt_secret CGI_APP_CRED_SECRET "Application Credential Secret (hidden)"
    prompt CGI_AUTH_URL "Keystone URL" "$CGI_AUTH_URL" '^https?://[^ ]+$' "Enter a full URL, e.g. https://os-api.hostvds.com/identity/v3"
    code="$(cgi_auth_code "$CGI_AUTH_URL" "$CGI_APP_CRED_ID" "$CGI_APP_CRED_SECRET")"
    if [[ "$code" == "201" ]]; then ok "HostVDS login works"; break
    elif [[ "$code" == "401" ]]; then warn "HostVDS rejected the credential (HTTP 401). Check the ID/secret."
    else
      warn "Could not verify (HTTP ${code}) — network/proxy?"
      confirm "Use these values anyway?" n && break
    fi
    confirm "Re-enter the secret?" y || { CGI_APP_CRED_ID=""; CGI_AUTH_URL=""; return 0; }
  done
  prompt CGI_SECURITY_GROUP "Security group name (fully open in/out)" "$CGI_SECURITY_GROUP" '^[A-Za-z0-9._-]+$' "Letters, digits, . _ - only."
}

# Interactive CGI wiring: reads the account's regions, maps menu locations to regions, imports the catalog,
# sets bandwidth prices and (optionally) runs a live test. Works on a fresh install and as `vpsbot cgi`.
cgi_setup() {
  cgi_configured || { warn "CGI credentials are not set. Run ${B}vpsbot${R} → Bot settings and fill CGI_* first."; return 1; }
  local tmp; tmp="$(mktemp -d)"; chown "$APP_USER":"$APP_USER" "$tmp"
  section "CGI (HostVDS) — locations, catalog, prices"
  info "Reading the regions of your HostVDS account (about 30 seconds)…"
  if ! app_run "npm run --silent cgi:regions -- --out '$tmp'"; then
    err "Could not read the regions. Check the CGI_* values, then run: ${B}vpsbot cgi${R}"; rm -rf "$tmp"; return 1
  fi
  echo
  info "Country comes from an IP lookup and is only a guess — verify before you accept."

  local auto map first
  auto="$(cat "$tmp/auto.tsv" 2>/dev/null | tr -d '\n')"
  info "Proposed locations (one per region; several regions of one country become lv, lv2, …):"
  info "  ${B}${auto:-none detected}${R}"
  info "Format: <country><n>=<region>[:<City>] separated by commas. Press Enter to accept, edit it, or type '-' to hide everything."
  while true; do
    prompt map "CGI_REGION_MAP" "${auto:--}" '^(-|[a-z]{2,5}[0-9]*=[A-Za-z0-9_-]+(:[A-Za-z][A-Za-z .-]{0,30})?(,[a-z]{2,5}[0-9]*=[A-Za-z0-9_-]+(:[A-Za-z][A-Za-z .-]{0,30})?)*)$' "Like fi=eu-north3,lv=eu-north1,lv2=eu-north1b,fr=eu-west2"
    [[ "$map" == "-" ]] && { map=""; break; }
    # every region must be one of the readable regions above
    local bad="" pair reg
    for pair in ${map//,/ }; do
      reg="${pair#*=}"; reg="${reg%%:*}"
      awk -F'\t' -v r="$reg" '$1==r{f=1} END{exit !f}' "$tmp/regions.tsv" || bad+="$reg "
    done
    [[ -z "$bad" ]] && break
    warn "Unknown region(s): ${bad}— use the codes listed above."
  done
  rm -rf "$tmp"
  [[ -n "$map" ]] || { warn "No location mapped — the CGI buy menu will stay empty. Run ${B}vpsbot cgi${R} again later."; return 1; }
  first="${map%%,*}"; first="${first#*=}"; first="${first%%:*}"
  env_put CGI_REGION_MAP "$map"; env_put CGI_REGION "$first"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
  ok "Saved  CGI_REGION_MAP=${map}"

  run_step "Importing the CGI catalog (plans, Ubuntu images, locations)" app_run "npm run --silent cgi:seed" || return 1

  echo
  info "Bandwidth prices decide what users pay per hour. A plan WITHOUT them stays hidden in the CGI menu."
  info "Format: hourly price at 100 / 1000 / 10000 Mbps, e.g. ${B}2782/3154/3898${R} (monthly = hourly × 720). Empty = set later with /setbw."
  local plan price
  for plan in hostvds-1 hostvds-2 hostvds-4; do
    prompt price "Bandwidth prices for ${plan}" "" '^([0-9]{1,9}/[0-9]{1,9}/[0-9]{1,9})?$' "Three numbers separated by /, or empty."
    [[ -n "$price" ]] && { run_step "Saving bandwidth prices for ${plan}" app_run "npm run --silent cgi:bw -- ${plan} ${price}" || warn "Not saved — use /setbw ${plan} ${price} in the bot."; }
  done

  if systemctl is-active --quiet "$SERVICE" 2>/dev/null; then systemctl restart "$SERVICE" && ok "Bot restarted with the new CGI settings."; fi

  echo
  warn "The live test creates ONE real server on HostVDS (small hourly cost) to prove ordering works end to end."
  if confirm "Run the live create test now?" n; then
    local out; out="$(mktemp)"
    app_run "npm run --silent cgi:smoke -- create" 2>&1 | tee "$out"
    local sid; sid="$(grep -o 'delete [0-9]\+' "$out" | tail -1 | awk '{print $2}')"; rm -f "$out"
    if [[ -n "$sid" ]] && confirm "Delete the test server #${sid} now?" y; then
      app_run "npm run --silent cgi:smoke -- delete ${sid}" || warn "Delete failed — run: cd $APP_DIR && npm run cgi:smoke -- delete ${sid}"
    fi
  fi
  return 0
}

do_cgi() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  load_meta
  fix_perms
  if ! cgi_configured; then
    info "CGI is not configured yet."
    ask_cgi_credentials
    [[ -n "$CGI_APP_CRED_ID" ]] || { info "Skipped."; return 0; }
    step_env_cgi
  fi
  cgi_setup
}

step_env_h3c() {
  [[ -n "$H3C_USERNAME" ]] || return 0
  [[ -n "$H3C_AUTH_URL" ]] && env_put H3C_AUTH_URL "$H3C_AUTH_URL"
  env_put H3C_USERNAME "$H3C_USERNAME"
  env_put H3C_PASSWORD "$H3C_PASSWORD"
  env_put H3C_USER_DOMAIN "$H3C_USER_DOMAIN"
  env_put H3C_PROJECT "$H3C_PROJECT"
  env_put H3C_PROJECT_DOMAIN "$H3C_PROJECT_DOMAIN"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
}

h3c_configured() { [[ -n "$(env_get H3C_USERNAME)" && -n "$(env_get H3C_PASSWORD)" && -n "$(env_get H3C_PROJECT)" ]]; }

# HTTP status of a Keystone password login scoped to the project (201 = good, 401 = rejected)
h3c_auth_code() {
  local proj="{\"name\":\"$5\",\"domain\":{\"name\":\"$6\"}}"
  [[ "$5" =~ ^[0-9a-fA-F]{32}$ ]] && proj="{\"id\":\"$5\"}"
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H 'Content-Type: application/json' \
    -d "{\"auth\":{\"identity\":{\"methods\":[\"password\"],\"password\":{\"user\":{\"name\":\"$2\",\"domain\":{\"name\":\"$4\"},\"password\":\"$3\"}}},\"scope\":{\"project\":$proj}}}" \
    "${1%/}/auth/tokens" 2>/dev/null || echo 000
}

# Each 3HCloud region has its own Keystone; some may be unreachable from this server (HTTP 403 from their nginx).
# Sets H3C_OK to the space-separated codes that answer HTTP 200 (credentials are NOT sent).
H3C_OK=""
h3c_probe_regions() {
  local c name code
  H3C_OK=" "
  info "Checking which 3HCloud regions are reachable from this server…"
  for c in "${H3C_LOCS[@]}"; do
    name="$(h3c_default_region "$c")"
    code="$(curl -s -o /dev/null -m 12 -w '%{http_code}' "https://identity.api.os.${c}.3hcloud.com/v3" 2>/dev/null || echo 000)"
    if [[ "$code" == "200" ]]; then H3C_OK+="$c "; printf "    ${GRN}✔${R} %-13s reachable\n" "$name"
    else printf "    ${RED}✘${R} %-13s HTTP %s (blocked or unreachable from this server)\n" "$name" "$code"; fi
  done
}

# Explains a non-201/401 login result: is the Keystone endpoint reachable at all from this server (no credentials sent)?
h3c_probe() {
  local u="https://identity.api.os.mia.3hcloud.com/v3" f; f="$(mktemp)"
  local c1 c2
  c1="$(curl -s -m 15 -o "$f" -w '%{http_code}' "$u" 2>/dev/null || echo 000)"
  c2="$(curl -s -m 15 -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36' "$u" 2>/dev/null || echo 000)"
  info "Probe without credentials: GET ${u} → HTTP ${c1} (browser User-Agent: HTTP ${c2})"
  [[ -s "$f" ]] && info "Response: $(head -c 200 "$f" | tr '\n' ' ')"
  rm -f "$f"
  if [[ "$c1" == "200" ]]; then
    warn "The endpoint is reachable, so only the login itself is refused — re-check username, password and project ID."
  elif [[ "$c1" == "403" || "$c2" == "403" ]]; then
    warn "403 even without credentials: this server's IP (or curl) is blocked by 3HCloud's firewall/WAF. Try from another network, or ask 3HCloud support to allow this server's IP."
  elif [[ "$c1" == "000" ]]; then
    warn "No answer: DNS or outbound connection to identity.api.os.mia.3hcloud.com is blocked from this server."
  fi
}

# Asks for the 3HCloud API user. The SAME user/password/project works in every region (each region has its own Keystone,
# https://identity.api.os.<code>.3hcloud.com — the installer derives it). Values come from any region's RC file. Empty username skips.
ask_h3c_credentials() {
  local code
  H3C_AUTH_URL=""; H3C_USERNAME=""; H3C_PASSWORD=""; H3C_USER_DOMAIN="Default"; H3C_PROJECT=""; H3C_PROJECT_DOMAIN="Default"
  info "Create an API user in the 3HCloud panel (${B}Account → Access → API → Create user${R}); the password is shown only once."
  info "Open any region's ${B}RC file${R}: OS_USERNAME and OS_PROJECT_ID are the same in all regions. Leave the username empty to skip."
  prompt H3C_USERNAME "API username (OS_USERNAME)" "" '^([A-Za-z0-9@._-]{2,128})?$' "Letters, digits and @ . _ - only (or leave empty)."
  [[ -n "$H3C_USERNAME" ]] || return 0
  while true; do
    prompt_secret H3C_PASSWORD "API password (hidden)"
    prompt H3C_PROJECT "Project ID (OS_PROJECT_ID, 32 characters) or project name" "$H3C_PROJECT" '^[A-Za-z0-9@._ -]{1,128}$' "Letters, digits, spaces and @ . _ - only."
    if [[ ! "$H3C_PROJECT" =~ ^[0-9a-fA-F]{32}$ ]]; then
      prompt H3C_USER_DOMAIN "User domain (OS_USER_DOMAIN_NAME)" "$H3C_USER_DOMAIN" '^[A-Za-z0-9._-]{1,64}$' "Letters, digits and . _ - only."
      prompt H3C_PROJECT_DOMAIN "Project domain name" "$H3C_PROJECT_DOMAIN" '^[A-Za-z0-9._-]{1,64}$' "Letters, digits and . _ - only."
    fi
    [[ "$H3C_OK" == " " || -z "$H3C_OK" ]] && h3c_probe_regions
    local rc; rc="$(echo $H3C_OK | awk '{print $1}')"
    if [[ -z "$rc" ]]; then
      warn "No 3HCloud region is reachable from this server (see list above). Ask 3HCloud support to allow this server's IP: $(curl -s -m 6 https://api.ipify.org 2>/dev/null)"
      confirm "Save the credentials anyway and continue?" y && break
      H3C_USERNAME=""; return 0
    fi
    code="$(h3c_auth_code "https://identity.api.os.${rc}.3hcloud.com/v3" "$H3C_USERNAME" "$H3C_PASSWORD" "$H3C_USER_DOMAIN" "$H3C_PROJECT" "$H3C_PROJECT_DOMAIN")"
    if [[ "$code" == "201" ]]; then ok "3HCloud login works (checked against $(h3c_default_region "$rc"))"; break
    elif [[ "$code" == "401" ]]; then warn "3HCloud rejected the login (HTTP 401). Check username/password/project."
    else
      warn "Could not verify (HTTP ${code})."
      confirm "Use these values anyway? (the bot will report the exact error later with: npm run h3c:discover)" n && break
    fi
    confirm "Try again?" y || { H3C_USERNAME=""; return 0; }
  done
}

# 3HCloud wiring: shows what the account has (regions, flavors, networks, disk types), maps menu locations to Region[/Zone],
# imports the catalog and (optionally) runs a live test. Works on a fresh install and as `vpsbot h3c`.
h3c_setup() {
  h3c_configured || { warn "3HCloud credentials are not set. Run ${B}vpsbot h3c${R} to enter them."; return 1; }
  section "3HCloud — regions, catalog"
  info "Reading your 3HCloud account…"
  if ! app_run "npm run --silent h3c:discover"; then
    err "Could not read the account. Check the H3C_* values, then run: ${B}vpsbot h3c${R}"; return 1
  fi
  echo
  h3c_probe_regions
  info "Each location maps to a region name (OS_REGION_NAME). Enter accepts the default; unreachable regions default to '-' (hidden). Optional zone: ${B}Region/Zone${R}."
  local code ref map="" first="" net sg vt
  for code in "${H3C_LOCS[@]}"; do
    local dref; dref="$(h3c_default_region "$code")"; [[ "$H3C_OK" == *" $code "* ]] || dref="-"
    prompt ref "Region for $(h3c_title "$code")  ('-' hides it)" "$dref" '^(-|[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)?)$' "Use Region or Region/Zone, or - to hide."
    [[ "$ref" == "-" ]] && continue
    map+="${map:+,}${code}=${ref}"; [[ -n "$first" ]] || first="${ref%%/*}"
  done
  [[ -n "$map" ]] || { warn "No location mapped — the 3HCloud menu stays empty. Run ${B}vpsbot h3c${R} again later."; return 1; }
  env_put H3C_REGION_MAP "$map"; env_put H3C_REGION "$first"
  prompt net "Public (external) network name — empty = auto-detect router:external" "$(env_get H3C_NETWORK)" '^([A-Za-z0-9._ -]{1,64})?$' "Letters, digits, spaces and . _ - only."
  [[ -n "$net" ]] && env_put H3C_NETWORK "$net"
  prompt sg "Security group (fully open in/out; create it in Virtual firewalls)" "$(env_get H3C_SECURITY_GROUP || true)" '^([A-Za-z0-9._-]{1,64})?$' "Letters, digits and . _ - only."
  env_put H3C_SECURITY_GROUP "${sg:-allow_all}"
  prompt vt "System disk type (see 'disk types' above) — empty = default" "$(env_get H3C_VOLUME_TYPE)" '^([A-Za-z0-9._ -]{1,64})?$' "Letters, digits, spaces and . _ - only."
  [[ -n "$vt" ]] && env_put H3C_VOLUME_TYPE "$vt"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
  ok "Saved  H3C_REGION_MAP=${map}"

  run_step "Importing the 3HCloud catalog (plans, Ubuntu images, locations)" app_run "npm run --silent h3c:seed" || return 1
  info "Plans are created ${B}inactive${R}: set their hourly price in the bot's admin panel (or H3C_PRICES=name=price,… then vpsbot h3c)."

  if systemctl is-active --quiet "$SERVICE" 2>/dev/null; then systemctl restart "$SERVICE" && ok "Bot restarted with the new 3HCloud settings."; fi

  echo
  warn "The live test creates ONE real server on 3HCloud (small hourly cost) to prove ordering works end to end."
  if confirm "Run the live create test now?" n; then
    local out; out="$(mktemp)"
    app_run "npm run --silent h3c:smoke -- create" 2>&1 | tee "$out"
    local sid; sid="$(grep -o 'delete [0-9]\+' "$out" | tail -1 | awk '{print $2}')"; rm -f "$out"
    if [[ -n "$sid" ]] && confirm "Delete the test server #${sid} now?" y; then
      app_run "npm run --silent h3c:smoke -- delete ${sid}" || warn "Delete failed — run: cd $APP_DIR && npm run h3c:smoke -- delete ${sid}"
    fi
  fi
  return 0
}

do_h3c() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  load_meta
  fix_perms
  if ! h3c_configured; then
    info "3HCloud is not configured yet."
    ask_h3c_credentials
    [[ -n "$H3C_USERNAME" ]] || { info "Skipped."; return 0; }
    step_env_h3c
  fi
  h3c_setup
}

step_env_virtua() {
  [[ -n "$VIRTUA_API_KEY" ]] || return 0
  env_put VIRTUA_API_KEY "$VIRTUA_API_KEY"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
}

virtua_configured() { [[ -n "$(env_get VIRTUA_API_KEY)" ]]; }

# HTTP status of GET /account with the API key (200 = good, 401/403 = rejected)
virtua_auth_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H "Authorization: Basic $1" "https://api.virtua.cloud/account" 2>/dev/null || echo 000
}

ask_virtua_credentials() {
  local code
  VIRTUA_API_KEY=""
  info "Virtua.Cloud (France): create an API key in the customer area (manager.virtua.cloud). It is used as 'Authorization: Basic <key>'."
  while true; do
    prompt_secret VIRTUA_API_KEY "Virtua API key (hidden)"
    code="$(virtua_auth_code "$VIRTUA_API_KEY")"
    if [[ "$code" == "200" ]]; then ok "Virtua login works"; break
    elif [[ "$code" == "401" || "$code" == "403" ]]; then warn "Virtua rejected the key (HTTP ${code})."
    else
      warn "Could not verify (HTTP ${code}) — network problem?"
      confirm "Use this key anyway?" n && break
    fi
    confirm "Try again?" y || { VIRTUA_API_KEY=""; return 0; }
  done
}

# Virtua wiring: shows the account (limits, projects, offers, systems, raw field names), imports the catalog,
# optionally runs a live test. Works on a fresh install and as `vpsbot virtua`.
virtua_setup() {
  virtua_configured || { warn "Virtua API key is not set. Run ${B}vpsbot virtua${R}."; return 1; }
  section "Virtua.Cloud — account, catalog"
  info "Reading your Virtua account…"
  app_run "npm run --silent virtua:discover" || { err "Could not read the account. Check VIRTUA_API_KEY, then run: ${B}vpsbot virtua${R}"; return 1; }
  echo
  local proj pf
  prompt proj "Project UUID (empty = first project of the account)" "$(env_get VIRTUA_PROJECT)" '^([0-9a-fA-F-]{8,64})?$' "A UUID (or leave empty)."
  [[ -n "$proj" ]] && env_put VIRTUA_PROJECT "$proj"
  prompt pf "Server-detail field that holds the root password (empty if unknown, e.g. root_password)" "$(env_get VIRTUA_PASSWORD_FIELD)" '^([A-Za-z0-9_.]{1,64})?$' "Letters, digits, _ and . only."
  [[ -n "$pf" ]] && env_put VIRTUA_PASSWORD_FIELD "$pf"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"

  run_step "Importing the Virtua catalog (plans, Ubuntu systems, location)" app_run "npm run --silent virtua:seed" || return 1
  info "Plans are created ${B}inactive${R}: set their hourly price in the bot's admin panel ${B}only after${R} the live test below succeeds."
  warn "The docs do not say how the root password is set. The live test proves it: if it fails with a password message, see README → Virtua."

  if systemctl is-active --quiet "$SERVICE" 2>/dev/null; then systemctl restart "$SERVICE" && ok "Bot restarted with the new Virtua settings."; fi

  echo
  warn "The live test orders ONE real server on Virtua (small hourly cost)."
  if confirm "Run the live create test now?" n; then
    local out; out="$(mktemp)"
    app_run "npm run --silent virtua:smoke -- create" 2>&1 | tee "$out"
    local sid; sid="$(grep -o 'delete [0-9]\+' "$out" | tail -1 | awk '{print $2}')"; rm -f "$out"
    if [[ -n "$sid" ]] && confirm "Delete the test server #${sid} now?" y; then
      app_run "npm run --silent virtua:smoke -- delete ${sid}" || warn "Delete failed — run: cd $APP_DIR && npm run virtua:smoke -- delete ${sid}"
    fi
  fi
  return 0
}

do_virtua() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  load_meta
  fix_perms
  if ! virtua_configured; then
    info "Virtua.Cloud is not configured yet."
    ask_virtua_credentials
    [[ -n "$VIRTUA_API_KEY" ]] || { info "Skipped."; return 0; }
    step_env_virtua
  fi
  virtua_setup
}

step_env_upcloud() {
  [[ -n "$UPCLOUD_TOKEN" ]] || return 0
  env_put UPCLOUD_TOKEN "$UPCLOUD_TOKEN"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
}

upcloud_configured() { [[ -n "$(env_get UPCLOUD_TOKEN)" ]]; }

# HTTP status of GET /1.3/account with the API token (200 = good, 401/403 = rejected)
upcloud_auth_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H "Authorization: Bearer $1" "https://api.upcloud.com/1.3/account" 2>/dev/null || echo 000
}

ask_upcloud_credentials() {
  local code
  UPCLOUD_TOKEN=""
  info "UpCloud: create an API token in the Hub: ${B}Account → API tokens${R} (starts with ${B}ucat_${R}, shown only once)."
  info "If you restrict the token to IP addresses, allow THIS server's IP: $(curl -s -m 6 https://api.ipify.org 2>/dev/null)"
  while true; do
    prompt_secret UPCLOUD_TOKEN "UpCloud API token (hidden)"
    code="$(upcloud_auth_code "$UPCLOUD_TOKEN")"
    if [[ "$code" == "200" ]]; then ok "UpCloud login works"; break
    elif [[ "$code" == "401" || "$code" == "403" ]]; then warn "UpCloud rejected the token (HTTP ${code}). Check the token and its IP restriction."
    else
      warn "Could not verify (HTTP ${code}) — network problem?"
      confirm "Use this token anyway?" n && break
    fi
    confirm "Try again?" y || { UPCLOUD_TOKEN=""; return 0; }
  done
}

# UpCloud wiring: shows the account (credit, zones, plans, Ubuntu templates, raw field names), maps zones, imports the catalog,
# optionally runs a live test. Works on a fresh install and as `vpsbot upcloud`.
upcloud_setup() {
  upcloud_configured || { warn "UpCloud token is not set. Run ${B}vpsbot upcloud${R}."; return 1; }
  section "UpCloud — account, catalog"
  info "Reading your UpCloud account…"
  app_run "npm run --silent upcloud:discover" || { err "Could not read the account. Check UPCLOUD_TOKEN (and its IP restriction), then run: ${B}vpsbot upcloud${R}"; return 1; }
  echo
  local zones mode
  prompt zones "Zones to sell (comma separated; empty = ALL zones above, countries are created automatically)" "$(env_get UPCLOUD_ZONES || true)" '^([a-z0-9,-]{3,200})?$' "Zone ids like fi-hel1,de-fra1 separated by commas (or leave empty for all zones)."
  [[ -n "$zones" ]] && env_put UPCLOUD_ZONES "$zones"
  local pf pfdef='^STARTER-'
  if grep -q '^UPCLOUD_PLAN_FILTER=' "$ENV_FILE" 2>/dev/null; then pfdef="$(env_get UPCLOUD_PLAN_FILTER)"; [[ -z "$pfdef" ]] && pfdef="-"; fi
  prompt pf "Plan name filter (regex). Default ^STARTER- = only STARTER plans, '-' = ALL plans" "$pfdef" '^(-|[A-Za-z0-9^|_.()-]{1,80})$' "A regex like ^STARTER- or ^(STARTER|PREMIUM)-, or - for all plans."
  [[ "$pf" == "-" ]] && pf=""
  env_put UPCLOUD_PLAN_FILTER "$pf"
  prompt mode "Root password mode: userdata (bot password via cloud-init) or api (UpCloud generates it)" "$(env_get UPCLOUD_PASSWORD_MODE || true)" '^(userdata|api)?$' "Type userdata or api."
  env_put UPCLOUD_PASSWORD_MODE "${mode:-userdata}"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"

  local rp=""
  warn "Random placeholder prices make EVERY purchasable plan visible in the bot right away (scaled by CPU/RAM/disk, ±random). They are NOT UpCloud's real cost."
  confirm "Assign random placeholder prices to all plans without a price?" n && rp=" -- --random-prices"
  run_step "Importing the UpCloud catalog (all plans, Linux templates, all zones/countries)" app_run "npm run --silent upcloud:seed${rp}" || return 1
  if [[ -n "$rp" ]]; then
    warn "Prices are placeholders: edit them in the bot's admin panel (plans) ${B}before real sales${R}. Existing admin prices are never overwritten."
  else
    info "Plans are created ${B}inactive${R}: set their hourly price in the bot's admin panel ${B}only after${R} the live test below succeeds."
  fi
  warn "The docs say cloud-init templates are normally SSH-key only. The live test proves root password login works; if it does not, try the other password mode (vpsbot upcloud)."

  if systemctl is-active --quiet "$SERVICE" 2>/dev/null; then systemctl restart "$SERVICE" && ok "Bot restarted with the new UpCloud settings."; fi

  echo
  warn "The live test creates ONE real server on UpCloud (small hourly cost; it is stopped and deleted afterwards)."
  if confirm "Run the live create test now?" n; then
    local out; out="$(mktemp)"
    app_run "npm run --silent upcloud:smoke -- create" 2>&1 | tee "$out"
    local sid; sid="$(grep -o 'delete [0-9]\+' "$out" | tail -1 | awk '{print $2}')"; rm -f "$out"
    if [[ -n "$sid" ]] && confirm "Delete the test server #${sid} now?" y; then
      app_run "npm run --silent upcloud:smoke -- delete ${sid}" || warn "Delete failed — run: cd $APP_DIR && npm run upcloud:smoke -- delete ${sid}"
    fi
  fi
  return 0
}

do_upcloud() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  load_meta
  fix_perms
  if ! upcloud_configured; then
    info "UpCloud is not configured yet."
    ask_upcloud_credentials
    [[ -n "$UPCLOUD_TOKEN" ]] || { info "Skipped."; return 0; }
    step_env_upcloud
  fi
  upcloud_setup
}

step_env_xzone() {
  [[ -n "$XZ_API_KEY" ]] || return 0
  env_put XZ_API_KEY "$XZ_API_KEY"
  [[ -n "$XZ_SIGNING_SECRET" ]] && env_put XZ_SIGNING_SECRET "$XZ_SIGNING_SECRET"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
}

xzone_configured() { [[ -n "$(env_get XZ_API_KEY)" ]]; }

# HTTP status of GET /api/v1/reseller/products with the API key (200 = good, 401/403 = rejected). GET requests are not signed.
xzone_auth_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H "Authorization: Bearer $1" "https://my.x-zoneservers.com/api/v1/reseller/products?limit=1" 2>/dev/null || echo 000
}

ask_xzone_credentials() {
  local code
  XZ_API_KEY=""; XZ_SIGNING_SECRET=""
  info "X-ZoneServers (Reseller API): reseller portal → ${B}API Settings${R}. You need TWO secrets:"
  info "  1) the API key (starts with ${B}rsk_${R}, shown only once), 2) the ${B}Signing secret${R} (64 hex characters) used to sign every create/delete/power request."
  info "Tick scopes: ${B}read, orders, services, destructive${R} (scopes cannot be added later). If you set an IP allowlist, allow THIS server: $(curl -s -m 6 https://api.ipify.org 2>/dev/null)"
  while true; do
    prompt_secret XZ_API_KEY "X-Zone API key rsk_… (hidden)"
    code="$(xzone_auth_code "$XZ_API_KEY")"
    if [[ "$code" == "200" ]]; then ok "X-Zone login works"; break
    elif [[ "$code" == "401" || "$code" == "403" ]]; then warn "X-Zone rejected the key (HTTP ${code}). Check the key (rsk_…), that the reseller profile is active, and the IP allowlist."
    else
      warn "Could not verify (HTTP ${code}) — network problem?"
      confirm "Use this key anyway?" n && break
    fi
    confirm "Try again?" y || { XZ_API_KEY=""; return 0; }
  done
  while true; do
    prompt_secret XZ_SIGNING_SECRET "X-Zone Signing secret (64 hex, hidden)"
    [[ "$XZ_SIGNING_SECRET" =~ ^[0-9a-fA-F]{64}$ ]] && { ok "Signing secret format looks right (it is verified by the live test)"; break; }
    warn "The Signing secret must be exactly 64 hex characters (it is NOT the rsk_ key)."
    confirm "Try again?" y || { XZ_SIGNING_SECRET=""; return 0; }
  done
}

# X-Zone wiring: shows scopes, credit, locations, products and the server-count limits, imports the catalog, optional live test.
# Works on a fresh install and as `vpsbot xzone`.
xzone_setup() {
  xzone_configured || { warn "X-Zone API key is not set. Run ${B}vpsbot xzone${R}."; return 1; }
  section "X-ZoneServers — account, catalog, limits"
  info "Reading your X-Zone account…"
  app_run "npm run --silent xzone:discover" || { err "Could not read the account. Check XZ_API_KEY / XZ_SIGNING_SECRET (scopes / IP allowlist), then run: ${B}vpsbot xzone${R}"; return 1; }
  echo
  local locs
  prompt locs "Locations to sell (comma separated values from the list above; empty = all available)" "$(env_get XZ_LOCATIONS || true)" '^([a-z0-9_,-]{2,200})?$' "Location values like romania,germany separated by commas (or leave empty)."
  [[ -n "$locs" ]] && env_put XZ_LOCATIONS "$locs"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"

  local rp=""
  warn "Random placeholder prices make EVERY purchasable plan visible in the bot right away (scaled by CPU/RAM/disk, ±random). They are NOT X-Zone's real cost."
  confirm "Assign random placeholder prices to all plans without a price?" n && rp=" -- --random-prices"
  run_step "Importing the X-Zone catalog (all VPS plans, Linux images, countries/locations)" app_run "npm run --silent xzone:seed${rp}" || return 1
  if [[ -n "$rp" ]]; then
    warn "Prices are placeholders: edit them in the bot's admin panel (plans) ${B}before real sales${R}. Existing admin prices are never overwritten."
  else
    info "Plans are created ${B}inactive${R}: set their hourly price in the bot's admin panel ${B}only after${R} the live test below succeeds."
  fi
  warn "Orders are billed to your reseller account per its payment mode (keep the payment method/credit valid); note the API rate limit (hourly window per key, see X-RateLimit headers)."

  if systemctl is-active --quiet "$SERVICE" 2>/dev/null; then systemctl restart "$SERVICE" && ok "Bot restarted with the new X-Zone settings."; fi

  echo
  warn "The live test orders ONE real hourly server on X-Zone (billed to your reseller account, terminated right after)."
  if confirm "Run the live create test now?" n; then
    local out; out="$(mktemp)"
    app_run "npm run --silent xzone:smoke -- create" 2>&1 | tee "$out"
    local sid; sid="$(grep -o 'delete [0-9]\+' "$out" | tail -1 | awk '{print $2}')"; rm -f "$out"
    if [[ -n "$sid" ]] && confirm "Delete the test server #${sid} now?" y; then
      app_run "npm run --silent xzone:smoke -- delete ${sid}" || warn "Delete failed — run: cd $APP_DIR && npm run xzone:smoke -- delete ${sid}"
    fi
  fi
  return 0
}

do_xzone() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  load_meta
  fix_perms
  if ! xzone_configured; then
    info "X-Zone is not configured yet."
    ask_xzone_credentials
    [[ -n "$XZ_API_KEY" ]] || { info "Skipped."; return 0; }
    step_env_xzone
  fi
  xzone_setup
}

# ── Zohal (Shahkar identity check, required before buying an Iran server) ──
zohal_configured() { [[ -n "$(env_get ZOHAL_TOKEN)" ]]; }

ask_zohal_token() {
  ZOHAL_TOKEN=""
  info "Buyers of Iran servers (Pishgaman / Respina / Fanava) must pass a one-time identity check (national code ↔ mobile)."
  info "Get the API token from ${B}dashboard.zohal.io${R} and allow THIS server's IP there: ${B}$(public_ip)${R}"
  warn "Without a token nobody can be verified, so Iran servers cannot be bought."
  confirm "Enter the Zohal API token now?" y || return 0
  prompt_secret ZOHAL_TOKEN "Zohal API token (hidden)"
}

step_env_zohal() {
  [[ -n "$ZOHAL_TOKEN" ]] || return 0
  env_put ZOHAL_TOKEN "$ZOHAL_TOKEN"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
}

do_zohal() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  load_meta
  section "Zohal — identity verification"
  zohal_configured && info "A token is already set; entering a new one replaces it."
  ask_zohal_token
  [[ -n "$ZOHAL_TOKEN" ]] || { info "Skipped."; return 0; }
  step_env_zohal
  systemctl restart "$SERVICE" && ok "Saved and restarted."
}

step_npm_install() { app_run "npm ci --no-audit --no-fund || npm install --no-audit --no-fund"; }
step_migrate()     { app_run "npm run migrate"; }
step_build()       { app_run "npm run build"; }

step_systemd() {
  local node_bin; node_bin="$(command -v node)"
  cat >"/etc/systemd/system/${SERVICE}.service" <<EOF
[Unit]
Description=VPS Telegram Bot (Next.js)
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
ExecStart=${node_bin} ${APP_DIR}/node_modules/next/dist/bin/next start -H 127.0.0.1 -p ${PORT}
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

  cat >"/etc/systemd/system/${BILLING}.service" <<EOF
[Unit]
Description=VPS Bot hourly billing tick
After=${SERVICE}.service

[Service]
Type=oneshot
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/bin/curl -fsS -m 55 -H "Authorization: Bearer \${CRON_SECRET}" http://127.0.0.1:${PORT}/api/cron/billing
EOF

  cat >"/etc/systemd/system/${BILLING}.timer" <<EOF
[Unit]
Description=Run VPS Bot billing every minute

[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
AccuracySec=1s
Unit=${BILLING}.service

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now "${SERVICE}.service" "${BILLING}.timer"
}

step_nginx() {
  cat >"$NGINX_CONF" <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name __DOMAIN__;

    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:__PORT__;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
}
EOF
  sed -i "s/__DOMAIN__/${DOMAIN}/g; s/__PORT__/${PORT}/g" "$NGINX_CONF"
  ln -sf "$NGINX_CONF" "$NGINX_LINK"
  nginx -t
  systemctl enable --now nginx
  systemctl reload nginx
}

step_firewall() {
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow 80/tcp
    ufw allow 443/tcp
  fi
  return 0
}

step_ssl() {
  local mail_args=(--register-unsafely-without-email)
  [[ -n "${SSL_EMAIL:-}" ]] && mail_args=(-m "$SSL_EMAIL")
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect "${mail_args[@]}"
}

wait_for_app() {
  local i
  for i in $(seq 1 45); do
    curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:${PORT}/" && return 0
    sleep 1
  done
  return 1
}

step_webhook() {
  local out; out="$(app_run "npm run webhook" 2>&1)"
  echo "$out"
  grep -q '"ok":true' <<<"$out" || grep -q "ok: true" <<<"$out"
}

# ── Zypher (crypto payment gateway for wallet top-ups) ──
zypher_configured() { [[ -n "$(env_get ZYPHER_API_KEY)" && -n "$(env_get ZYPHER_API_SECRET)" ]]; }

ask_zypher_credentials() {
  ZYPHER_API_KEY=""; ZYPHER_API_SECRET=""
  info "Crypto wallet top-ups go through the Zypher gateway."
  info "Get the API key and API secret (API pass) from ${B}https://zypher.exchange/merchant${R}. If your store has an IP allowlist, add: ${B}$(public_ip)${R}"
  info "A key starting with test_ is sandbox mode: only admins can use the crypto button."
  warn "Without them crypto top-up stays off."
  confirm "Enter the Zypher API key and secret now?" y || return 0
  prompt_secret ZYPHER_API_KEY "Zypher API key (hidden)"
  prompt_secret ZYPHER_API_SECRET "Zypher API secret / API pass (hidden)"
}

step_env_zypher() {
  [[ -n "$ZYPHER_API_KEY" && -n "$ZYPHER_API_SECRET" ]] || return 0
  env_put ZYPHER_API_KEY "$ZYPHER_API_KEY"
  env_put ZYPHER_API_SECRET "$ZYPHER_API_SECRET"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
}

zypher_next_steps() {
  info "Set this webhook URL in your Zypher store: ${B}$(env_get APP_URL)/api/zypher/webhook${R}"
  info "Then set the USDT rate (Toman) in the bot: Admin Panel → settings. Crypto stays off while it is 0."
}

do_zypher() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  load_meta
  section "Zypher — crypto payments"
  zypher_configured && info "Credentials are already set; entering new ones replaces them."
  ask_zypher_credentials
  [[ -n "$ZYPHER_API_KEY" ]] || { info "Skipped."; return 0; }
  step_env_zypher
  systemctl restart "$SERVICE" && ok "Saved and restarted."
  zypher_next_steps
}

step_command() {
  local src="$APP_DIR/install.sh"
  [[ -f "$src" ]] || return 0
  install -m 0755 "$src" "${CMD_PATH}.new"
  mv -f "${CMD_PATH}.new" "$CMD_PATH"
}

step_virt_test() { app_run "npm run --silent virt:discover"; }

do_virt() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  section "Virtualizor connection"
  app_run "npm run --silent virt:discover" || err "Connection failed. Check VIRT_URL / VIRT_API_KEY / VIRT_API_PASS."
  echo
  info "Define what users can buy from the bot (Telegram, as admin):"
  printf "    ${CYN}/addloc iran|🇮🇷 Iran|<serid>${R}\n    ${CYN}/addos u22|Ubuntu 22.04|<osid>${R}\n"
}

# ───────────────────────────── Install flow ─────────────────────────────
# ───────────────────────────── Card-to-card (Blu Bank) ─────────────────────────────
blu_env_get() { grep -m1 "^$1=" "$BLU_ENV" 2>/dev/null | cut -d= -f2- | sed 's/^"//;s/"$//'; }
blu_configured() { [[ -f "/etc/systemd/system/${BLU_SERVICE}.service" && -n "$(env_get BLU_API_KEY)" ]]; }
# Runs the bridge as the isolated bank user with the settings from $BLU_ENV
blu_run() {
  (
    set -a; . "$BLU_ENV"; set +a
    cd "$BLU_HOME" && runuser -u "$BLU_USER_SYS" -- "$(command -v node)" bridge.js "$@"
  )
}

step_blu_install() {
  id -u "$BLU_USER_SYS" >/dev/null 2>&1 || useradd --system --home-dir "$BLU_DATA" --shell /usr/sbin/nologin "$BLU_USER_SYS" || return 1
  install -d -m 700 -o "$BLU_USER_SYS" -g "$BLU_USER_SYS" "$BLU_DATA" || return 1
  install -d -m 755 "$BLU_HOME" "$BLU_HOME/blu-api" || return 1
  local d="$BLU_HOME/blu-api"
  [[ -d "$d/.git" ]] || git -C "$d" init -q || return 1
  git -C "$d" fetch -q --depth 1 "$BLU_REPO" "$BLU_COMMIT" || return 1
  git -C "$d" checkout -q --force FETCH_HEAD || return 1
  ( cd "$d" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund ${VPSBOT_NPM_REGISTRY:+--registry="$VPSBOT_NPM_REGISTRY"} ) || return 1
  install -m 644 "$APP_DIR/blu/bridge.js" "$BLU_HOME/bridge.js" || return 1
  chmod -R a+rX "$BLU_HOME"
}

step_blu_service() {
  cat >"/etc/systemd/system/${BLU_SERVICE}.service" <<EOF
[Unit]
Description=VPS Bot - Blu Bank read-only bridge
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${BLU_USER_SYS}
WorkingDirectory=${BLU_HOME}
EnvironmentFile=${BLU_ENV}
ExecStart=$(command -v node) ${BLU_HOME}/bridge.js serve
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${BLU_DATA}

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "${BLU_SERVICE}.service" && systemctl restart "${BLU_SERVICE}.service"
}

blu_setup() {
  local card owner proxy account key port user pass
  info "Needs: a Blu Bank account (card number, owner name, app username and password, the phone for the SMS code)."
  info "Type these here on the server only. They are stored in ${BLU_DATA} (readable by ${BLU_USER_SYS} and root)."
  prompt card    "Blu card number (16 digits)" "$(env_get BLU_CARD_NUMBER)" '^([0-9]{4}-?){4}$' "16 digits."
  prompt owner   "Card owner name"             "$(env_get BLU_CARD_OWNER)"  '.+' "Cannot be empty."
  info "The bank only answers from Iran. If this server is outside Iran, enter a proxy that exits in Iran."
  prompt proxy   "Proxy, e.g. socks5h://user:pass@host:1080 (empty = direct)" "$(blu_env_get BLU_PROXY)" '^((socks5h?|https?)://[^ ]+)?$' "Start with socks5h:// or http://"
  prompt account "Blu account number (empty = main personal account)" "$(blu_env_get BLU_ACCOUNT)" '^[0-9]*$' "Digits only."

  run_step "Installing the Blu bridge (pinned blu-api)" step_blu_install || return 1

  key="$(env_get BLU_API_KEY)"; [[ ${#key} -ge 16 ]] || key="$(openssl rand -hex 24)"
  port="$(blu_env_get PORT)"
  if [[ -z "$port" ]]; then port=8088; while port_in_use "$port" || [[ "$port" == "$PORT" ]]; do port=$((port + 1)); done; fi
  ( umask 077; cat >"$BLU_ENV" <<EOF
BLU_PROXY="${proxy}"
BLU_ACCOUNT="${account}"
BLU_API_KEY="${key}"
BLU_DATA_DIR="${BLU_DATA}"
BLU_API_DIR="${BLU_HOME}/blu-api"
PORT="${port}"
EOF
  )
  env_set BLU_CARD_NUMBER "$card"; env_set BLU_CARD_OWNER "$owner"
  env_set BLU_API_URL "http://127.0.0.1:${port}"; env_put BLU_API_KEY "$key"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"

  if confirm "Log in to Blu now? (answer n to keep the current login)" y; then
    prompt user "Blu username" "" '.+' "Cannot be empty."
    printf "  ${CYN}?${R} Blu password (hidden): "; IFS= read -rs pass </dev/tty || return 1; printf '\n'
    if ! ( export BLU_USER="$user" BLU_PASS="$pass"; blu_run login </dev/tty ); then
      err "Login failed. Card-to-card will not work until you run: vpsbot blu"; return 1
    fi
  fi
  run_step "Starting the Blu bridge service" step_blu_service || return 1
}

do_blu() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  load_meta
  section "Card-to-card (Blu Bank)"
  blu_setup || return 1
  systemctl restart "$SERVICE" && ok "Saved and restarted."
}

do_install() {
  need_root; check_os
  banner
  if is_installed; then
    if install_complete; then
      warn "The bot is already installed."
      info "Use ${B}Update${R} to upgrade, or ${B}Uninstall${R} first to start over."
      return
    fi
    warn "A previous installation did not finish (the bot service was never created)."
    confirm "Start the installation again? (the app folder is re-downloaded; the database user is reused)" y || return
  fi

  if [[ "$REPO" == *YOUR_GITHUB_USERNAME* ]]; then
    warn "No GitHub repository configured in this installer."
    prompt REPO "GitHub repository (owner/name)" "" '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$' "Format: owner/repo"
  fi

  section "Configuration"
  info "Have your ${B}BotFather token${R}, your ${B}numeric Telegram ID${R} and a ${B}domain${R} (A-record → this server) ready."
  echo

  # Bot token (verified against Telegram when reachable)
  local bot_user="" code
  while true; do
    prompt BOT_TOKEN "Bot token" "" '^[0-9]{6,12}:[A-Za-z0-9_-]{30,}$' "That doesn't look like a valid token (123456:ABC…)."
    code="$(curl -s -o /tmp/.vpsbot_getme -w '%{http_code}' --max-time 10 "https://api.telegram.org/bot${BOT_TOKEN}/getMe" || true)"
    if [[ "$code" == "200" ]]; then
      bot_user="$(grep -o '"username":"[^"]*"' /tmp/.vpsbot_getme | head -1 | cut -d'"' -f4)"
      ok "Token accepted — bot: ${B}@${bot_user}${R}"; break
    elif [[ "$code" == "401" || "$code" == "404" ]]; then
      warn "Telegram rejected this token. Please check it."
    else
      warn "Could not reach Telegram to verify the token (network/proxy?). Continuing anyway."; break
    fi
  done
  rm -f /tmp/.vpsbot_getme

  prompt ADMIN_IDS "Admin numeric ID(s), comma separated" "" '^[0-9]+(,[0-9]+)*$' "Use digits only, e.g. 123456789 or 111,222."
  prompt DOMAIN "Domain name (e.g. bot.example.com)" "" '^([A-Za-z0-9-]+\.)+[A-Za-z]{2,}$' "Enter a valid domain name."
  DOMAIN="$(tr 'A-Z' 'a-z' <<<"$DOMAIN")"

  local sip dip
  sip="$(public_ip)"; dip="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk '{print $1; exit}')"
  if [[ -z "$dip" ]]; then
    warn "${DOMAIN} does not resolve yet. SSL issuance will fail until DNS points to ${sip:-this server}."
    confirm "Continue anyway?" n || { info "Aborted."; return; }
  elif [[ -n "$sip" && "$dip" != "$sip" ]]; then
    warn "${DOMAIN} resolves to ${dip}, but this server is ${sip}."
    confirm "Continue anyway?" n || { info "Aborted."; return; }
  else
    ok "DNS looks good (${DOMAIN} → ${dip})"
  fi

  prompt SSL_EMAIL      "E-mail for SSL notices (optional)" "" '^([^@ ]+@[^@ ]+\.[^@ ]+)?$' "Enter a valid e-mail or leave empty."
  prompt SUPPORT        "Support username"        "@support" '^@?[A-Za-z0-9_]{3,}$' "Example: @my_support"
  [[ "$SUPPORT" == @* ]] || SUPPORT="@${SUPPORT}"
  prompt MIN_TOPUP      "Minimum top-up (Toman)"  "10000"  '^[0-9]+$' "Numbers only."
  prompt MIN_BALANCE    "Minimum balance to buy (Toman)" "100000" '^[0-9]+$' "Numbers only."
  prompt REF_PERCENT    "Referral commission (%)" "10"     '^[0-9]{1,2}$' "A number between 0 and 99."

  section "Virtualizor panel (VPS provider)"
  info "Admin API credentials: Virtualizor Admin → ${B}Configuration → API Credentials${R}. Leave URL empty to set it up later."
  prompt VIRT_URL "Panel URL (e.g. https://panel.example.com:4085)" "" '^(https?://[^ ]+)?$' "Enter a full URL starting with http(s)://"
  VIRT_URL="${VIRT_URL%/}"
  VIRT_API_KEY=""; VIRT_API_PASS=""; VIRT_INSECURE="0"
  VIRT_USER_PREFIX="vpsuser"; VIRT_USER_DOMAIN=""; VPS_HOSTNAME_TEMPLATE="s{n}.${DOMAIN}"
  if [[ -n "$VIRT_URL" ]]; then
    prompt VIRT_API_KEY  "API key"  "" '^[A-Za-z0-9]{8,}$' "Letters and digits only."
    prompt VIRT_API_PASS "API pass" "" '^[A-Za-z0-9]{8,}$' "Letters and digits only."
    info "Every purchase gets its own panel user:  <prefix><N>@<domain>   (N starts at 1001)"
    prompt VIRT_USER_PREFIX "Panel user e-mail prefix" "$VIRT_USER_PREFIX" '^[A-Za-z0-9._-]{2,30}$' "Letters, digits, . _ - only."
    prompt VIRT_USER_DOMAIN "Panel user e-mail domain (e.g. mizban.com)" "" '^([A-Za-z0-9-]+\.)+[A-Za-z]{2,}$' "Enter a valid domain."
    prompt VPS_HOSTNAME_TEMPLATE "VPS hostname template ({n} = number)" "$VPS_HOSTNAME_TEMPLATE" '^[A-Za-z0-9.{}-]*\{n\}[A-Za-z0-9.{}-]*$' "Must contain {n}, e.g. tetacloud.s{n}.com"
    confirm "Does the panel use a self-signed / invalid SSL certificate?" n && VIRT_INSECURE="1"
  fi

  section "Identity verification (Zohal)"
  ask_zohal_token

  section "Crypto payments (Zypher)"
  ask_zypher_credentials

  section "International providers (all optional)"
  info "Choose which providers to set up now. Skipped ones stay hidden from users; add them any time later with:"
  info "${B}vpsbot cgi${R}  |  ${B}vpsbot h3c${R}  |  ${B}vpsbot virtua${R}  |  ${B}vpsbot upcloud${R}  |  ${B}vpsbot xzone${R}"
  printf "   ${CYN}1${R}  CGI (HostVDS)\n   ${CYN}2${R}  3HCloud\n   ${CYN}3${R}  Virtua.Cloud\n   ${CYN}4${R}  UpCloud\n   ${CYN}5${R}  X-ZoneServers\n"
  local PICK=""
  prompt PICK "Numbers separated by commas (e.g. 1,3) — Enter = skip all" "" '^([1-5](,[1-5])*)?$' "Use numbers 1-5 separated by commas (e.g. 1,3), or leave empty to skip all."
  if [[ ",$PICK," == *,1,* ]]; then section "International servers — CGI (HostVDS / OpenStack)"; ask_cgi_credentials; else ok "CGI skipped"; fi
  if [[ ",$PICK," == *,2,* ]]; then section "International servers — 3HCloud (OpenStack)"; ask_h3c_credentials; else ok "3HCloud skipped"; fi
  if [[ ",$PICK," == *,3,* ]]; then section "International servers — Virtua.Cloud"; ask_virtua_credentials; else ok "Virtua.Cloud skipped"; fi
  if [[ ",$PICK," == *,4,* ]]; then section "International servers — UpCloud"; ask_upcloud_credentials; else ok "UpCloud skipped"; fi
  if [[ ",$PICK," == *,5,* ]]; then section "International servers — X-ZoneServers"; ask_xzone_credentials; else ok "X-ZoneServers skipped"; fi

  PORT=3000; while port_in_use "$PORT"; do PORT=$((PORT + 1)); done
  WEBHOOK_SECRET="$(openssl rand -hex 24)"
  CRON_SECRET="$(openssl rand -hex 24)"
  DB_PASS="$(openssl rand -hex 16)"

  section "Summary"
  printf "  %-18s %s\n" "Bot"        "${bot_user:+@$bot_user}"
  printf "  %-18s %s\n" "Admin IDs"  "$ADMIN_IDS"
  printf "  %-18s %s\n" "Domain"     "https://${DOMAIN}"
  printf "  %-18s %s\n" "Repository" "$(repo_url) (${BRANCH})"
  printf "  %-18s %s\n" "Virtualizor" "${VIRT_URL:-not configured (set later)}"
  printf "  %-18s %s\n" "CGI HostVDS" "$([[ -n "$CGI_APP_CRED_ID" ]] && echo "configured (locations are mapped in the next step)" || echo "not configured (run: vpsbot cgi later)")"
  printf "  %-18s %s\n" "3HCloud"     "$([[ -n "$H3C_USERNAME" ]] && echo "configured (locations are mapped in the next step)" || echo "not configured (run: vpsbot h3c later)")"
  printf "  %-18s %s\n" "Virtua.Cloud" "$([[ -n "$VIRTUA_API_KEY" ]] && echo "configured (catalog is imported in the next step)" || echo "not configured (run: vpsbot virtua later)")"
  printf "  %-18s %s\n" "UpCloud"     "$([[ -n "$UPCLOUD_TOKEN" ]] && echo "configured (catalog is imported in the next step)" || echo "not configured (run: vpsbot upcloud later)")"
  printf "  %-18s %s\n" "X-ZoneServers" "$([[ -n "$XZ_API_KEY" ]] && echo "configured (catalog is imported in the next step)" || echo "not configured (run: vpsbot xzone later)")"
  printf "  %-18s %s\n" "Zohal (KYC)" "$([[ -n "$ZOHAL_TOKEN" ]] && echo "configured" || echo "not configured (run: vpsbot zohal later)")"
  printf "  %-18s %s\n" "Zypher (crypto)" "$([[ -n "$ZYPHER_API_KEY" ]] && echo "configured" || echo "not configured (run: vpsbot zypher later)")"
  printf "  %-18s %s\n" "App port"   "127.0.0.1:${PORT}"
  printf "  %-18s %s\n" "Install dir" "$APP_DIR"
  echo
  confirm "Start installation?" y || { info "Aborted."; return; }

  : >"$LOG_FILE"
  section "Installing"
  run_step "Installing system packages (nginx, postgresql, certbot…)" step_packages || return 1
  run_step "Installing Node.js 22"                                     step_node     || return 1
  run_step "Preparing swap space (low-memory servers only)"            step_swap
  run_step "Creating service user"                                     step_user     || return 1
  run_step "Setting up PostgreSQL database"                            step_database || return 1
  run_step "Downloading project from GitHub"                           step_clone    || { warn "Check that VPSBOT_REPO ('$REPO') exists and is public."; return 1; }
  run_step "Writing configuration (.env.local)"                        step_env      || return 1
  run_step "Writing CGI configuration"                                 step_env_cgi  || return 1
  run_step "Writing 3HCloud configuration"                             step_env_h3c  || return 1
  run_step "Writing Virtua configuration"                              step_env_virtua || return 1
  run_step "Writing UpCloud configuration"                             step_env_upcloud || return 1
  run_step "Writing X-Zone configuration"                              step_env_xzone || return 1
  run_step "Writing Zohal configuration"                               step_env_zohal || return 1
  run_step "Writing Zypher configuration"                              step_env_zypher || return 1
  save_meta
  run_step "Installing dependencies (npm)"                             step_npm_install || return 1
  run_step "Creating database tables"                                  step_migrate  || return 1
  if [[ -n "$CGI_APP_CRED_ID" ]]; then
    cgi_setup || warn "CGI setup is incomplete — finish it any time with: ${B}vpsbot cgi${R}"
    echo; section "Installing"
  fi
  if [[ -n "$H3C_USERNAME" ]]; then
    h3c_setup || warn "3HCloud setup is incomplete — finish it any time with: ${B}vpsbot h3c${R}"
    echo; section "Installing"
  fi
  if [[ -n "$VIRTUA_API_KEY" ]]; then
    virtua_setup || warn "Virtua setup is incomplete — finish it any time with: ${B}vpsbot virtua${R}"
    echo; section "Installing"
  fi
  if [[ -n "$UPCLOUD_TOKEN" ]]; then
    upcloud_setup || warn "UpCloud setup is incomplete — finish it any time with: ${B}vpsbot upcloud${R}"
    echo; section "Installing"
  fi
  if [[ -n "$XZ_API_KEY" ]]; then
    xzone_setup || warn "X-Zone setup is incomplete — finish it any time with: ${B}vpsbot xzone${R}"
    echo; section "Installing"
  fi
  run_step "Building the application (this can take a few minutes)"    step_build    || return 1
  run_step "Registering systemd services + billing timer"              step_systemd  || return 1
  run_step "Configuring nginx reverse proxy"                           step_nginx    || return 1
  run_step "Opening firewall ports 80/443"                             step_firewall
  if ! run_step "Issuing free SSL certificate (Let's Encrypt)"         step_ssl; then
    warn "SSL failed — Telegram webhooks require HTTPS. Fix DNS, then run: ${B}vpsbot${R} → Settings → SSL retry (or: certbot --nginx -d ${DOMAIN})"
  fi
  run_step "Waiting for the app to come online"                        wait_for_app  || warn "App is slow to start; check logs with: vpsbot logs"
  if ! run_step "Registering Telegram webhook"                         step_webhook; then
    warn "Webhook not set (Telegram unreachable or SSL missing). Retry later: ${B}vpsbot webhook${R}"
  fi
  run_step "Installing the 'vpsbot' management command"                step_command
  if [[ -n "$VIRT_URL" ]]; then
    run_step "Testing Virtualizor API connection"                      step_virt_test \
      || warn "Could not reach Virtualizor — check URL/API keys: ${B}vpsbot → Bot settings${R}"
  fi

  section "Card-to-card (Blu Bank)"
  if confirm "Set up automatic card-to-card top-up now?" y; then
    blu_setup && systemctl restart "$SERVICE" || warn "Finish it later with: ${B}vpsbot blu${R}"
  fi

  section "Done"
  printf "  ${GRN}${B}✔ Installation complete!${R}\n\n"
  printf "  ${B}Bot${R}       %s\n" "${bot_user:+https://t.me/$bot_user}"
  printf "  ${B}Website${R}   https://%s\n" "$DOMAIN"
  printf "  ${B}Manage${R}    run ${CYN}vpsbot${R} anywhere to open this menu\n"
  printf "  ${B}Logs${R}      ${CYN}vpsbot logs${R}\n\n"
  printf "  ${D}Open your bot in Telegram, send /start, then use the ${R}${B}🛠 Admin Panel${R}${D} button.${R}\n"
  if [[ -n "$CGI_APP_CRED_ID" ]]; then
    printf "  ${D}International (CGI): test the buy menu as a user. Bandwidth prices: /bw and /setbw in the bot. Re-run the wizard: ${R}${CYN}vpsbot cgi${R}\n"
  fi
  printf "  ${D}Iran (Virtualizor): define locations/OS in the bot with /addloc and /addos (see: vpsbot virt).${R}\n"
  if zypher_configured; then zypher_next_steps; fi
}

# ───────────────────────────── Update ─────────────────────────────
do_backup() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  mkdir -p "$BACKUP_DIR"
  local f; f="$BACKUP_DIR/${DB_NAME}-$(date +%Y%m%d-%H%M%S).sql.gz"
  if runuser -u postgres -- pg_dump "$DB_NAME" | gzip >"$f"; then
    chmod 600 "$f"; ok "Backup saved: ${B}${f}${R} ($(du -h "$f" | cut -f1))"
    ls -1t "$BACKUP_DIR"/*.sql.gz 2>/dev/null | tail -n +11 | xargs -r rm -f   # keep last 10
  else
    err "Backup failed."; return 1
  fi
}

# Asks only for the credentials that are not in .env.local yet. Sets CREDS_ADDED=1 if something was saved.
ask_missing_credentials() {
  if ! zohal_configured; then
    section "Identity verification (Zohal)"
    ask_zohal_token
    step_env_zohal
    [[ -n "$ZOHAL_TOKEN" ]] && CREDS_ADDED=1
  fi
  if ! zypher_configured; then
    section "Crypto payments (Zypher)"
    ask_zypher_credentials
    step_env_zypher
    [[ -n "$ZYPHER_API_KEY" ]] && CREDS_ADDED=1
  fi
  return 0
}

do_update() {
  need_root
  is_installed || { err "Not installed yet — choose Install first."; return 1; }
  load_meta
  # Set when an older copy of this script fetched the code and handed over to the new one.
  local resumed="${VPSBOT_UPDATE_FROM:-}" asked=0
  unset VPSBOT_UPDATE_FROM
  CREDS_ADDED=0
  : >>"$LOG_FILE"
  local old new
  if [[ -n "$resumed" ]]; then
    old="$resumed"
    new="$(as_app git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null)"
  else
    banner; section "Update"
    old="$(as_app git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null)"
    run_step "Backing up the database"        do_backup || warn "Continuing without a fresh backup."
    run_step "Fetching latest code"           app_run "git fetch --depth 1 origin '$BRANCH' && git reset --hard FETCH_HEAD" || return 1
    new="$(as_app git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null)"
    if [[ "$old" == "$new" ]]; then
      info "Already on the latest version (${new})."
      ask_missing_credentials; asked=1
      if ! confirm "Rebuild and restart anyway?" n; then
        if [[ "$CREDS_ADDED" == 1 ]]; then
          run_step "Restarting the bot" systemctl restart "$SERVICE" || return 1
          if zypher_configured; then zypher_next_steps; fi
        fi
        return 0
      fi
    elif ! cmp -s "$APP_DIR/install.sh" "${BASH_SOURCE[0]}"; then
      # The installer itself changed: continue with the new one, so new questions appear in this same run.
      run_step "Loading the new installer"    step_command
      VPSBOT_UPDATE_FROM="$old" exec bash "$APP_DIR/install.sh" update
    fi
  fi
  # Manual receipt approval no longer exists: unreviewed receipts must be handled before the restart
  local pend
  pend="$(runuser -u postgres -- psql -d "$DB_NAME" -tAc "SELECT count(*) FROM payments WHERE status='pending' AND receipt_file_id IS NOT NULL" 2>/dev/null || true)"
  if [[ "$pend" =~ ^[1-9][0-9]*$ ]]; then
    warn "${pend} card receipt(s) are still waiting for approval. After this update they can no longer be approved."
    warn "Approve or reject them in the bot or web panel now (still the old version), then continue."
    confirm "Continue the update?" n || { info "Stopped. Run 'vpsbot update' again when done."; return 1; }
  fi
  run_step "Fixing file permissions"        fix_perms
  sed -i '/^CARD_NUMBER=/d;/^CARD_OWNER=/d' "$ENV_FILE"
  run_step "Installing dependencies"        step_npm_install || return 1
  run_step "Applying database migrations"   step_migrate     || return 1
  if cgi_configured; then
    if [[ -z "$(env_get CGI_REGION_MAP)" ]]; then
      warn "CGI is configured but locations are not mapped yet — run: ${B}vpsbot cgi${R}"
    else
      run_step "Refreshing the CGI catalog"  app_run "npm run --silent cgi:seed" || warn "CGI catalog refresh failed (see $LOG_FILE)."
    fi
  fi
  if xzone_configured; then
    run_step "Refreshing the X-Zone catalog" app_run "npm run --silent xzone:seed" || warn "X-Zone catalog refresh failed (see $LOG_FILE)."
  fi
  if upcloud_configured; then
    run_step "Refreshing the UpCloud catalog" app_run "npm run --silent upcloud:seed" || warn "UpCloud catalog refresh failed (see $LOG_FILE)."
  fi
  if virtua_configured; then
    run_step "Refreshing the Virtua catalog" app_run "npm run --silent virtua:seed" || warn "Virtua catalog refresh failed (see $LOG_FILE)."
  fi
  if h3c_configured; then
    if [[ -z "$(env_get H3C_REGION_MAP)" ]]; then
      warn "3HCloud is configured but locations are not mapped yet — run: ${B}vpsbot h3c${R}"
    else
      run_step "Refreshing the 3HCloud catalog" app_run "npm run --silent h3c:seed" || warn "3HCloud catalog refresh failed (see $LOG_FILE)."
    fi
  fi
  [[ "$asked" == 1 ]] || ask_missing_credentials
  run_step "Building the application"       step_build       || return 1
  if blu_configured; then
    run_step "Updating the Blu bridge"      step_blu_install || warn "Blu bridge update failed (see $LOG_FILE)."
    run_step "Restarting the Blu bridge"    step_blu_service || warn "Run: vpsbot blu"
  elif confirm "Card-to-card is now automatic (Blu Bank). Set it up now?" y; then
    blu_setup || warn "Finish it later with: ${B}vpsbot blu${R}"
  fi
  run_step "Restarting the bot"             systemctl restart "$SERVICE" || return 1
  run_step "Refreshing the 'vpsbot' command" step_command
  if zypher_configured; then zypher_next_steps; fi
  echo; ok "Updated ${GRY}${old}${R} → ${B}${new}${R}"
}

# ───────────────────────────── Service control ─────────────────────────────
show_status() {
  section "Status"
  printf "  %-14s " "Bot service";   status_dot; echo
  printf "  %-14s %s\n" "Domain"    "${DOMAIN:-—}"
  printf "  %-14s %s\n" "Port"      "${PORT:-—}"
  printf "  %-14s %s\n" "Version"   "$(as_app git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null || echo —)"
  printf "  %-14s %s\n" "Nginx"     "$(systemctl is-active nginx 2>/dev/null)"
  printf "  %-14s %s\n" "PostgreSQL" "$(systemctl is-active postgresql 2>/dev/null)"
  printf "  %-14s %s\n" "Billing timer" "$(systemctl is-active ${BILLING}.timer 2>/dev/null)"
  local wh; wh="$(tg_api getWebhookInfo || true)"
  if [[ -n "$wh" ]]; then
    printf "  %-14s %s\n" "Webhook URL"  "$(grep -o '"url":"[^"]*"' <<<"$wh" | head -1 | cut -d'"' -f4)"
    printf "  %-14s %s\n" "Pending"      "$(grep -o '"pending_update_count":[0-9]*' <<<"$wh" | cut -d: -f2)"
    local le; le="$(grep -o '"last_error_message":"[^"]*"' <<<"$wh" | cut -d'"' -f4)"
    [[ -n "$le" ]] && printf "  %-14s ${RED}%s${R}\n" "Last error" "$le"
  else
    printf "  %-14s ${YLW}%s${R}\n" "Webhook" "could not query Telegram"
  fi
}

service_menu() {
  need_root
  is_installed || { err "Not installed."; pause; return; }
  while true; do
    banner; section "Service control"
    printf "  Current state: "; status_dot; echo; echo
    printf "   ${CYN}1${R}  Start\n   ${CYN}2${R}  Stop\n   ${CYN}3${R}  Restart\n   ${CYN}4${R}  Full status\n   ${CYN}0${R}  Back\n\n"
    printf "  ${B}Select${R} ▸ "; read -r c </dev/tty || return
    case "$c" in
      1) systemctl start "$SERVICE" && ok "Started"; pause ;;
      2) systemctl stop "$SERVICE" && ok "Stopped"; pause ;;
      3) systemctl restart "$SERVICE" && ok "Restarted"; pause ;;
      4) show_status; pause ;;
      0|"") return ;;
    esac
  done
}

show_logs() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  info "Live logs — press ${B}Ctrl+C${R} to return."
  trap ':' INT
  journalctl -u "$SERVICE" -n 80 -f --no-hostname -o cat
  trap 'printf "\n"; echo "  ${YLW}Interrupted.${R}"; exit 130' INT
  echo
}

# ───────────────────────────── Settings ─────────────────────────────
do_webhook() {
  need_root
  is_installed || { err "Not installed."; return 1; }
  run_step "Registering Telegram webhook" step_webhook \
    && ok "Webhook set to ${B}$(env_get APP_URL)/api/telegram${R}" \
    || warn "Failed. Make sure HTTPS works and Telegram is reachable from this server."
}

settings_menu() {
  need_root
  is_installed || { err "Not installed."; pause; return; }
  load_meta
  local keys=(BOT_TOKEN ADMIN_IDS SUPPORT_USERNAME BLU_CARD_NUMBER BLU_CARD_OWNER MIN_TOPUP MIN_BALANCE_TO_BUY REF_PERCENT VIRT_URL VIRT_API_KEY VIRT_API_PASS VIRT_INSECURE_TLS VIRT_USER_PREFIX VIRT_USER_DOMAIN VIRT_USER_START VPS_HOSTNAME_TEMPLATE CGI_AUTH_URL CGI_APP_CRED_ID CGI_APP_CRED_SECRET CGI_SECURITY_GROUP CGI_REGION CGI_REGION_MAP H3C_AUTH_URL H3C_USERNAME H3C_PASSWORD H3C_PROJECT H3C_USER_DOMAIN H3C_PROJECT_DOMAIN H3C_REGION_MAP H3C_NETWORK H3C_SECURITY_GROUP H3C_VOLUME_TYPE H3C_PRICES VIRTUA_API_KEY VIRTUA_PROJECT VIRTUA_PASSWORD_FIELD VIRTUA_PRICES UPCLOUD_TOKEN UPCLOUD_ZONES UPCLOUD_PASSWORD_MODE UPCLOUD_PRICES XZ_API_KEY XZ_SIGNING_SECRET XZ_LOCATIONS XZ_PRICES ZOHAL_TOKEN ZYPHER_API_KEY ZYPHER_API_SECRET)
  local labels=("Bot token" "Admin IDs" "Support username" "Blu card number" "Blu card owner" "Minimum top-up" "Minimum balance to buy" "Referral percent" "Virtualizor URL" "Virtualizor API key" "Virtualizor API pass" "Self-signed SSL (1/0)" "Panel user e-mail prefix" "Panel user e-mail domain" "First user number" "VPS hostname template" "CGI Keystone URL" "CGI credential ID" "CGI credential secret" "CGI security group" "CGI default region" "CGI location→region map" "3HCloud Keystone URL template ({code})" "3HCloud API username" "3HCloud API password" "3HCloud project" "3HCloud user domain" "3HCloud project domain" "3HCloud location→region map" "3HCloud public network" "3HCloud security group" "3HCloud disk type" "3HCloud flavor prices" "Virtua API key" "Virtua project UUID" "Virtua password field" "Virtua offer prices" "UpCloud API token" "UpCloud zones" "UpCloud password mode" "UpCloud plan prices" "X-Zone API key" "X-Zone signing secret" "X-Zone locations" "X-Zone plan prices" "Zohal API token" "Zypher API key" "Zypher API secret")
  while true; do
    banner; section "Bot settings"
    local i v
    for i in "${!keys[@]}"; do
      v="$(env_get "${keys[$i]}")"
      [[ "${keys[$i]}" == BOT_TOKEN ]] && v="${v%%:*}:••••••••"
      [[ ( "${keys[$i]}" == VIRT_API_* || "${keys[$i]}" == CGI_APP_CRED_SECRET || "${keys[$i]}" == H3C_PASSWORD || "${keys[$i]}" == VIRTUA_API_KEY || "${keys[$i]}" == UPCLOUD_TOKEN || "${keys[$i]}" == XZ_API_KEY || "${keys[$i]}" == XZ_SIGNING_SECRET || "${keys[$i]}" == ZOHAL_TOKEN || "${keys[$i]}" == ZYPHER_API_* ) && -n "$v" ]] && v="${v:0:4}••••••••"
      printf "   ${CYN}%d${R}  %-24s ${D}%s${R}\n" "$((i + 1))" "${labels[$i]}" "$v"
    done
    printf "   ${CYN}e${R}  Edit .env.local in nano\n"
    printf "   ${CYN}b${R}  Card-to-card wizard (Blu Bank card, proxy, login)\n"
    printf "   ${CYN}v${R}  Test Virtualizor connection / list node & OS IDs\n"
    printf "   ${CYN}x${R}  X-ZoneServers wizard (read account & limits, import catalog, live test)\n"
    printf "   ${CYN}p${R}  UpCloud wizard (read account, import catalog, live test)\n"
    printf "   ${CYN}u${R}  Virtua.Cloud wizard (read account, import catalog, live test)\n"
    printf "   ${CYN}h${R}  3HCloud wizard (read account, map locations, import catalog)\n"
    printf "   ${CYN}c${R}  CGI wizard (read regions, map locations, import catalog, bandwidth prices)\n"
    printf "   ${CYN}s${R}  Retry SSL certificate\n"
    printf "   ${CYN}0${R}  Back\n\n"
    printf "  ${B}Select${R} ▸ "; read -r c </dev/tty || return
    case "$c" in
      0|"") return ;;
      [0-9]|[1-9][0-9])
        (( c >= 1 && c <= ${#keys[@]} )) || continue
        local k="${keys[$((c - 1))]}" nv
        if [[ "$k" == CGI_APP_CRED_SECRET || "$k" == H3C_PASSWORD || "$k" == VIRTUA_API_KEY || "$k" == UPCLOUD_TOKEN || "$k" == XZ_API_KEY || "$k" == XZ_SIGNING_SECRET || "$k" == ZOHAL_TOKEN || "$k" == ZYPHER_API_* ]]; then prompt_secret nv "New value for ${labels[$((c - 1))]} (hidden)"; env_put "$k" "$nv"
        else prompt nv "New value for ${labels[$((c - 1))]}" "" '.+' "Cannot be empty."; env_set "$k" "$nv"; fi
        systemctl restart "$SERVICE" && ok "Saved and restarted."
        [[ "$k" == BOT_TOKEN ]] && do_webhook
        pause ;;
      e|E) command -v nano >/dev/null || apt-get install -y nano >/dev/null 2>&1
         nano "$ENV_FILE"; systemctl restart "$SERVICE" && ok "Restarted."; pause ;;
      b|B) do_blu; pause ;;
      v|V) do_virt; pause ;;
      c|C) do_cgi; pause ;;
      h|H) do_h3c; pause ;;
      u|U) do_virtua; pause ;;
      p|P) do_upcloud; pause ;;
      x|X) do_xzone; pause ;;
      s|S) DOMAIN="${DOMAIN}"; SSL_EMAIL=""; run_step "Issuing SSL certificate" step_ssl && do_webhook; pause ;;
    esac
  done
}

# ───────────────────────────── Uninstall ─────────────────────────────
do_uninstall() {
  need_root
  is_installed || { err "Nothing to uninstall."; return 1; }
  load_meta
  banner; section "Uninstall"
  warn "This removes the bot, its services and nginx site."
  local drop_db=n
  confirm "Also DELETE the database and all users/services data?" n && drop_db=y
  printf "\n  Type ${B}${RED}uninstall${R} to confirm: "
  local a; read -r a </dev/tty || return
  [[ "$a" == "uninstall" ]] || { info "Cancelled."; return; }

  : >>"$LOG_FILE"
  if [[ "$drop_db" == y ]]; then
    local f; f="/root/vpsbot-final-backup-$(date +%Y%m%d-%H%M%S).sql.gz"
    runuser -u postgres -- pg_dump "$DB_NAME" 2>/dev/null | gzip >"$f" && ok "Final backup saved: ${B}${f}${R}"
  fi
  tg_api deleteWebhook >/dev/null 2>&1 || true
  run_step "Stopping services" bash -c "systemctl disable --now ${SERVICE}.service ${BILLING}.timer 2>/dev/null; true"
  run_step "Removing service files" bash -c "rm -f /etc/systemd/system/${SERVICE}.service /etc/systemd/system/${BILLING}.service /etc/systemd/system/${BILLING}.timer; systemctl daemon-reload"
  if [[ -f "$BLU_ENV" ]]; then
    blu_run logout >/dev/null 2>&1 || warn "Could not log out of Blu; end the session from the Blu app."
    run_step "Removing the Blu bridge" bash -c "systemctl disable --now ${BLU_SERVICE}.service 2>/dev/null; rm -rf '$BLU_HOME' '$BLU_DATA' '$BLU_ENV' '/etc/systemd/system/${BLU_SERVICE}.service'; userdel '$BLU_USER_SYS' 2>/dev/null; systemctl daemon-reload; true"
  fi
  run_step "Removing nginx site" bash -c "rm -f '$NGINX_LINK' '$NGINX_CONF'; nginx -t && systemctl reload nginx; true"
  if [[ "$drop_db" == y ]]; then
    run_step "Dropping database" bash -c "runuser -u postgres -- psql -c 'DROP DATABASE IF EXISTS ${DB_NAME}'; runuser -u postgres -- psql -c 'DROP ROLE IF EXISTS ${DB_USER}'"
  fi
  run_step "Deleting files and user" bash -c "rm -rf '$INSTALL_ROOT'; userdel '$APP_USER' 2>/dev/null; true"
  rm -f "$CMD_PATH"
  echo; ok "Uninstalled. ${D}(SSL certificate for ${DOMAIN} was left in /etc/letsencrypt)${R}"
}

# ───────────────────────────── Main menu ─────────────────────────────
main_menu() {
  while true; do
    load_meta
    banner
    printf "  ${B}Status${R}   "; status_dot
    if is_installed; then
      printf "     ${B}Domain${R}  %s\n" "${DOMAIN:-—}"
      printf "  ${B}Version${R}  %s" "$(as_app git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null || echo —)"
      printf "             ${B}Port${R}    %s\n" "${PORT:-—}"
    else
      echo
    fi
    echo; hr
    printf "   ${CYN}${B}1${R}  ⚡  Install\n"
    printf "   ${CYN}${B}2${R}  ⬆️   Update to latest version\n"
    printf "   ${CYN}${B}3${R}  🎛  Service control (start / stop / restart)\n"
    printf "   ${CYN}${B}4${R}  📜  View live logs\n"
    printf "   ${CYN}${B}5${R}  ⚙️   Bot settings\n"
    printf "   ${CYN}${B}6${R}  🔗  Re-set Telegram webhook\n"
    printf "   ${CYN}${B}7${R}  💾  Backup database\n"
    printf "   ${CYN}${B}8${R}  🗑  Uninstall\n"
    printf "   ${CYN}${B}0${R}  🚪  Exit\n"
    hr
    printf "  ${B}Select an option${R} ▸ "
    local c; read -r c </dev/tty || exit 0
    case "$c" in
      1) do_install;      pause ;;
      2) do_update;       pause ;;
      3) service_menu ;;
      4) show_logs ;;
      5) settings_menu ;;
      6) do_webhook;      pause ;;
      7) do_backup;       pause ;;
      8) do_uninstall;    pause ;;
      0|q|Q) echo; exit 0 ;;
      *) ;;
    esac
  done
}

usage() {
  cat <<EOF
Usage: vpsbot [command]

  (no command)   open the interactive menu
  install        run the guided installer
  update         update to the latest version
  start|stop|restart
  status         show service & webhook status
  logs           follow live logs
  webhook        re-register the Telegram webhook
  virt           test the Virtualizor connection and list node/OS IDs
  cgi            CGI (HostVDS) wizard: regions → locations, catalog import, bandwidth prices, live test
  h3c            3HCloud wizard: read account → locations (Region/Zone), catalog import, live test
  virtua         Virtua.Cloud wizard: read account, catalog import, live test
  upcloud        UpCloud wizard: read account, zones, catalog import, live test
  xzone          X-ZoneServers wizard: read account & limits, catalog import, live test
  zohal          set or replace the Zohal API token (identity check for Iran servers)
  zypher         set or replace ZYPHER_API_KEY / ZYPHER_API_SECRET (crypto payments)
  blu            card-to-card wizard (Blu Bank card, proxy, login)
  backup         dump the database to ${BACKUP_DIR}
  uninstall      remove the bot
EOF
}

# ───────────────────────────── Entry point ─────────────────────────────
need_root
mkdir -p "$(dirname "$LOG_FILE")"; touch "$LOG_FILE"; chmod 600 "$LOG_FILE"
load_meta

case "${1:-menu}" in
  menu|"")        check_os; main_menu ;;
  install)        do_install ;;
  update)         do_update ;;
  start)          systemctl start "$SERVICE" && ok "Started" ;;
  stop)           systemctl stop "$SERVICE" && ok "Stopped" ;;
  restart)        systemctl restart "$SERVICE" && ok "Restarted" ;;
  status)         show_status ;;
  logs)           show_logs ;;
  webhook)        do_webhook ;;
  virt)           do_virt ;;
  cgi)            do_cgi ;;
  h3c)            do_h3c ;;
  virtua)         do_virtua ;;
  upcloud)        do_upcloud ;;
  xzone)          do_xzone ;;
  zohal)          do_zohal ;;
  zypher)         do_zypher ;;
  blu)            do_blu ;;
  backup)         do_backup ;;
  uninstall)      do_uninstall ;;
  -h|--help|help) usage ;;
  *)              usage; exit 1 ;;
esac

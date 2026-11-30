#!/data/data/com.termux/files/usr/bin/bash
# Termux/Codespaces deployment helper. Secrets are always entered through Wrangler prompts.
set -Eeuo pipefail
IFS=$'\n\t'
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"
DB_NAME="${DB_NAME:-nkps-production}"
KV_NAME="${KV_NAME:-nkps-rate-limit}"
R2_NAME="${R2_NAME:-nkps-backups}"

usage(){ cat <<'USAGE'
Usage:
  bash deploy-termux.sh --resources   Create D1/KV/R2 resources and show IDs to copy into wrangler.toml.
  bash deploy-termux.sh --deploy      Validate config, apply schema, prompt for Worker secrets, deploy.
  bash deploy-termux.sh --help        Show this help.

Never run with shell tracing enabled. Do not paste secret values into shell commands or commit them.
USAGE
}
need(){ command -v "$1" >/dev/null 2>&1 || { printf 'Missing dependency: %s\n' "$1" >&2; exit 1; }; }
install_wrangler(){
  need node; need npm
  if ! command -v wrangler >/dev/null 2>&1; then npm install --global wrangler; fi
  wrangler --version
}
resources(){
  install_wrangler
  wrangler login
  printf '\nCreating Cloudflare resources. Save each returned ID in wrangler.toml.\n'
  wrangler d1 create "$DB_NAME"
  wrangler kv namespace create "$KV_NAME"
  wrangler r2 bucket create "$R2_NAME"
  printf '\nNext: update production D1/KV IDs, hostnames, and Turnstile public key in wrangler.toml.\n'
  printf 'Then run: bash deploy-termux.sh --deploy\n'
}
assert_config(){
  if grep -Eq 'REPLACE_WITH|YOUR-PRODUCTION-HOSTNAME' wrangler.toml; then
    printf 'wrangler.toml still contains placeholders. Set production bindings and origin first.\n' >&2; exit 2
  fi
}
set_secret(){
  local name="$1"
  printf '\nWrangler will prompt securely for %s. Do not paste it into this terminal command.\n' "$name"
  wrangler secret put "$name"
}
deploy(){
  install_wrangler; wrangler login; assert_config
  printf 'Applying D1 schema to the remote production database…\n'
  wrangler d1 execute "$DB_NAME" --remote --file=schema.sql
  printf '\nInstall four Worker secrets. For ADMIN_PASSWORD_HASH, generate the PBKDF2 verifier in DEPLOYMENT_AND_DB_GUIDE.md.\n'
  set_secret ADMIN_PASSWORD_HASH
  set_secret JWT_SECRET
  set_secret BACKUP_HMAC_KEY
  set_secret TURNSTILE_SECRET
  printf '\nDeploying Worker and static assets…\n'
  wrangler deploy
  printf '\nVerify with: curl -i https://YOUR-WORKER-HOST/api/health\n'
}
case "${1:---help}" in
  --resources) resources ;;
  --deploy) deploy ;;
  --help|-h) usage ;;
  *) usage >&2; exit 64 ;;
esac

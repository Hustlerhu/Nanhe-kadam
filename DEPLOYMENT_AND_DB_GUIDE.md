# Nanhe Kadam Public School — deployment, database and security handoff

This project combines a Cloudflare Worker REST API, D1 SQLite, KV rate limiting, R2 backup objects, and static assets served by Workers Static Assets. It stores information about children and guardians; do not use real family data until privacy, retention, access-control and incident-response policies have been reviewed by the school.

> **Never commit or place a password, password verifier, Turnstile secret, JWT key, or backup HMAC key in `public/`, `wrangler.toml`, browser JavaScript, a ZIP shared publicly, or shell command arguments.** Cloudflare Worker secrets are the only supported location for these values.

## 1. Requirements and project preparation

Use Node.js 20+ and npm. Termux users can install the prerequisites with:

```sh
pkg update
pkg install nodejs-lts npm git openssl
```

From this directory, install Wrangler and authenticate:

```sh
npm install --global wrangler
wrangler --version
wrangler login
wrangler whoami
```

Keep a private record of the Cloudflare account, deployment hostnames and resource IDs. Review `wrangler.toml`; production and staging resources must be separate. `ALLOWED_ORIGIN` must be the exact HTTPS origin serving the frontend, with no trailing slash (for example `https://school.example.in`). The public Turnstile site key is not a secret; add your production hostname to its allowed hostnames in Cloudflare Turnstile.

## 2. Create production D1 and apply the schema

Create the D1 database, copy its `database_id` from the output into the production `[[d1_databases]]` binding in `wrangler.toml`, then apply and inspect the schema:

```sh
wrangler d1 create nkps-production
# Edit wrangler.toml and replace REPLACE_WITH_PRODUCTION_D1_DATABASE_ID.
wrangler d1 execute nkps-production --remote --file=schema.sql
wrangler d1 execute nkps-production --remote --command="SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
wrangler d1 execute nkps-production --remote --command="SELECT key,value FROM site_settings ORDER BY key"
```

For a local development database, replace `--remote` with `--local`. The root `schema.sql` is idempotent for a fresh/current schema and creates `enquiries`, `notices`, `site_settings`, `admin_audit_logs` and `rate_limits`, plus indexes and safe school/session settings. Back up production before applying any future schema change. For ongoing changes, create ordered migration SQL files and use Wrangler D1 migrations rather than making ad-hoc production edits.

## 3. Create KV and R2 resources

```sh
wrangler kv namespace create nkps-rate-limit
# Copy the returned namespace id into the production RATE_KV binding in wrangler.toml.
wrangler r2 bucket create nkps-backups
wrangler r2 bucket list
```

The `BACKUPS` R2 binding is private by default. Do not enable public bucket access for the backup bucket: snapshots contain guardian contact details and enquiry data. The scheduled job runs at `17 18 * * *` UTC (23:47 India Standard Time) and stores a JSON snapshot under `daily/YYYY-MM-DD.json`; the HMAC-SHA-256 signature and record count are stored in the R2 object's custom metadata. Test a restore and signature verification before relying on a backup. Configure retention and lifecycle rules according to the school's approved data-retention policy.

## 4. Generate the admin PBKDF2-SHA512 verifier

The Worker accepts verifier records formatted as `pbkdf2-sha512$100000$<32 hex salt>$<128 hex derived key>`. The following interactive shell command reads the password without echoing it, pipes the value over stdin to Node (not as a command-line argument), uses a cryptographically random 16-byte salt, and prints only the verifier:

```sh
read -r -s -p 'New admin password: ' ADMIN_PASSWORD; printf '\n'
printf '%s' "$ADMIN_PASSWORD" | node -e '
const crypto = require("node:crypto");
const chunks = [];
process.stdin.on("data", b => chunks.push(b));
process.stdin.on("end", () => {
  const password = Buffer.concat(chunks);
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512");
  console.log(`pbkdf2-sha512$100000$${salt.toString("hex")}$${derived.toString("hex")}`);
  password.fill(0);
});'
unset ADMIN_PASSWORD
```

The same verifier can be generated from an application with Node's `crypto.pbkdf2Sync(password,salt,100000,64,'sha512')`. Do not store the plaintext password in a file or password manager entry called “hash”; store the generated verifier as a Worker secret.

Generate independent high-entropy secrets. OpenSSL's output is safe to copy into a secret manager; do not commit it:

```sh
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 32   # BACKUP_HMAC_KEY
```

Set each secret using Wrangler's secure prompt. Paste the generated verifier at the `ADMIN_PASSWORD_HASH` prompt, not the plaintext password:

```sh
wrangler secret put ADMIN_PASSWORD_HASH
wrangler secret put JWT_SECRET
wrangler secret put BACKUP_HMAC_KEY
wrangler secret put TURNSTILE_SECRET
```

`TURNSTILE_SECRET` is the **server-side secret** from the Turnstile widget settings. `TURNSTILE_SITE_KEY` belongs in `wrangler.toml` and `public/js/config.js`; it is a public key only. Rotate the JWT secret to revoke active sessions. Rotate the backup HMAC key only after recording which key verifies older snapshots.

## 5. Configure Turnstile and frontend failover

1. Create a Turnstile widget with the production hostname and a separate staging widget.
2. Put the production public site key in both `wrangler.toml` (`TURNSTILE_SITE_KEY`) and `public/js/config.js` (`turnstileSiteKey`). The frontend renders the widget with action `admin_login`; the Worker verifies that action and token server-side.
3. Ensure the frontend CSP permits `https://challenges.cloudflare.com` for the widget script/frame and the Worker can fetch the Turnstile verification endpoint.
4. The browser API client tries the same-origin Worker first, then up to four operator-configured backup origins. Before loading `config.js`, an operator may define `window.NKPS_FAILOVER_ORIGINS = ['https://backup-a.example', ...]`; only HTTPS URLs should be used. The hostnames must be deployed and actively health-checked Workers.
5. Configure up to four HTTPS backup origins in `public/js/config.js` (`backupOrigins`) in priority order. `publicSnapshotUrl` is optional and must point only to a **sanitized public read-only bootstrap snapshot**. Never point it at a private D1 export or a backup containing enquiry records. If no snapshot is configured, the offline path returns cached public school text or a safe demonstration response. Enquiry POSTs and all admin operations fail closed while offline.

For normal operation, route frontend and `/api/*` through the same Worker origin. A cross-site backup domain cannot transparently inherit the primary domain's `SameSite=Strict` admin cookie; browser failover is for service continuity, not seamless multi-origin admin authentication.

## 6. Five-account Cloudflare failover — actual limitations and setup

The browser can try up to five API origins, but Cloudflare does not let a Worker in Account A directly bind to Account B–E's D1, KV or R2. Separate accounts do not automatically share D1 data. A five-account design therefore requires operator-owned replication and a tested promotion plan:

- **Account A (primary):** production Worker, D1 primary, KV, private R2 backups.
- **Accounts B–E (standby):** independently deployed compatible Worker, separate D1/KV/R2, dedicated health endpoints and the same reviewed code release.
- Configure a Cloudflare Load Balancer/DNS health-check pool for `/api/health` if available for the account and product plan. Otherwise use an external monitor and a documented DNS change procedure. Set TTLs and alerts.
- Replicate D1 content using a server-side process with narrowly scoped Cloudflare API credentials held only as Worker secrets in the replication service. D1 has no cross-account synchronous replication; define and test a recovery point objective, write-freeze/promotion process, and conflict policy.
- Use a dedicated private backup/copy service for secondary-account R2. A bucket name or account ID is not authorization. Never place Cloudflare API tokens in `public/js/config.js`.
- Add verified Worker URLs to `NKPS_FAILOVER_ORIGINS`, then test primary outage, backup health, reads, write rejection/handling, restore and rollback in staging. Admin cookies remain origin-specific.

The bundled browser failover code retries endpoints; it is not, by itself, multi-account replication, database promotion, globally consistent writes, or a replacement for health checks.

## 7. Deploy production and staging

After replacing the production D1/KV IDs and hostname/key placeholders, apply the schema and deploy:

```sh
wrangler d1 execute nkps-production --remote --file=schema.sql
wrangler deploy
```

The Worker serves files from `public/` and runs API routes before static asset lookup. Configure the production custom domain in Cloudflare and set `ALLOWED_ORIGIN` to that exact origin. Confirm:

```sh
curl -i https://YOUR-PRODUCTION-HOST/api/health
curl -i https://YOUR-PRODUCTION-HOST/api/public/bootstrap
```

Create separate staging resources before deploying staging. Replace the staging D1/KV IDs, staging bucket name if needed, staging hostname and staging Turnstile key in `[env.staging]`; set the four staging secrets separately:

```sh
wrangler d1 create nkps-staging
wrangler kv namespace create nkps-staging-rate-limit
wrangler r2 bucket create nkps-staging-backups
wrangler d1 execute nkps-staging --remote --file=schema.sql
wrangler secret put ADMIN_PASSWORD_HASH --env staging
wrangler secret put JWT_SECRET --env staging
wrangler secret put BACKUP_HMAC_KEY --env staging
wrangler secret put TURNSTILE_SECRET --env staging
wrangler deploy --env staging
```

Do not deploy staging while its binding placeholders remain unchanged: the environments must not share production D1 data or production secrets.

## 8. Termux helper

The helper is deliberately split into resource creation and deployment so IDs can be reviewed rather than guessed:

```sh
bash deploy-termux.sh --resources
# Copy the CLI-returned D1/KV IDs into wrangler.toml; configure hostname/site key.
bash deploy-termux.sh --deploy
```

The deploy mode applies `schema.sql`, opens Wrangler prompts for the four secrets, and deploys static assets plus the Worker. The helper never writes secrets into source code or shell history.

## 9. Security, privacy and verification checklist

- Serve over HTTPS and check the actual response headers in browser developer tools. The HTML meta CSP is a baseline; prefer a reviewed response-header CSP at the edge. The 3D renderer requires the configured Three.js module CDN and Cloudflare Turnstile; reduce those origins to the exact approved hosts.
- `nkps_session` is `HttpOnly; Secure; SameSite=Strict`, HMAC-SHA256 signed, one-hour lifetime, and bound to the connecting IP plus User-Agent. A changing mobile IP can invalidate a session. Use an authenticated same-origin route for the admin UI.
- Login requires the server-side password verifier and Turnstile. Login and enquiry attempts are rate-limited through KV, with a D1 fallback that fails closed if both stores are unavailable.
- API data is selected by route; public bootstrap never returns enquiries. Staff bootstrap, CSV, settings, notices, audit and enquiry actions require the signed admin cookie. CSV protects against spreadsheet-formula injection.
- Enquiry submission requires explicit guardian consent and validates fields server-side. Before launch, publish a privacy notice, restrict staff accounts, decide retention/deletion periods, arrange incident response, and get appropriate legal/privacy review for data about minors.
- Use `wrangler tail` for operational debugging. Do not log passwords, verifier values, session tokens, Turnstile tokens, or personal enquiry content.
- Run `node --check` against browser scripts and module sources, `bash -n deploy-termux.sh`, and execute the SQL schema locally before deployment. Test the site on real low-end phones, keyboard-only navigation, reduced-motion settings and assistive technologies.

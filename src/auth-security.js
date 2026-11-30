const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SESSION_COOKIE = 'nkps_session';
const PBKDF2_ITERATIONS = 100_000;
const JWT_TTL_SECONDS = 60 * 60;

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store, max-age=0', ...headers }
  });
}
export function safeText(value, max = 1000) {
  return String(value ?? '').normalize('NFKC').replace(/[<>"'`]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
export function randomId() { return crypto.randomUUID(); }
export async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
function toBase64Url(value) {
  const bytes = value instanceof Uint8Array ? value : encoder.encode(String(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function fromBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
async function hmacKey(secret) {
  if (!secret || String(secret).length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
export async function signJwt(payload, secret) {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = toBase64Url(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(signingInput));
  return `${signingInput}.${toBase64Url(new Uint8Array(signature))}`;
}
export async function verifyJwt(token, secret) {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3 || parts.some(part => !part || part.length > 8192)) return null;
    const header = JSON.parse(decoder.decode(fromBase64Url(parts[0])));
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromBase64Url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(parts[1])));
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(payload.exp) || payload.exp <= now || !Number.isFinite(payload.iat) || payload.iat > now + 60) return null;
    return payload;
  } catch { return null; }
}
function constantTimeEqual(left, right) {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}
export async function verifyPassword(password, record) {
  try {
    const [algorithm, iterationText, saltHex, expectedHex, extra] = String(record || '').split('$');
    if (extra !== undefined || algorithm !== 'pbkdf2-sha512' || Number(iterationText) !== PBKDF2_ITERATIONS) return false;
    if (!/^[a-f0-9]{32}$/i.test(saltHex || '') || !/^[a-f0-9]{128}$/i.test(expectedHex || '')) return false;
    const input = encoder.encode(String(password).slice(0, 1024));
    const key = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveBits']);
    const salt = Uint8Array.from(saltHex.match(/.{2}/g), byte => parseInt(byte, 16));
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations: PBKDF2_ITERATIONS }, key, 512);
    const actual = Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, '0')).join('');
    return constantTimeEqual(actual, expectedHex.toLowerCase());
  } catch { return false; }
}

// KV sliding window is primary. D1 is the durable fallback; if both are unhealthy, fail closed.
export async function rateLimit(env, key, limit = 8, windowSeconds = 300) {
  const now = Date.now();
  const kvKey = `nkps:rl:${key}`;
  if (env.RATE_KV) {
    try {
      const state = await env.RATE_KV.get(kvKey, 'json');
      const previous = Array.isArray(state) ? state : (Array.isArray(state?.timestamps) ? state.timestamps : []);
      const active = previous.filter(timestamp => Number.isFinite(timestamp) && now - timestamp < windowSeconds * 1000);
      active.push(now);
      // Keep the most recent limit+1 events: older timestamps cannot affect the allow/deny result.
      const stored = active.slice(-(limit + 1));
      await env.RATE_KV.put(kvKey, JSON.stringify({ timestamps: stored }), { expirationTtl: Math.max(windowSeconds * 2, 60) });
      return active.length <= limit;
    } catch { /* proceed to D1 fallback */ }
  }
  try {
    const row = await env.DB.prepare('SELECT count, window_started, locked_until FROM rate_limits WHERE key = ?').bind(key).first();
    if (row && Number(row.locked_until) > now) return false;
    const active = row && now - Number(row.window_started) < windowSeconds * 1000;
    const count = active ? Number(row.count) + 1 : 1;
    const windowStarted = active ? Number(row.window_started) : now;
    const lockedUntil = count > limit ? now + windowSeconds * 1000 : 0;
    await env.DB.prepare(`INSERT INTO rate_limits(key,count,window_started,locked_until) VALUES(?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET count=excluded.count,window_started=excluded.window_started,locked_until=excluded.locked_until`)
      .bind(key, count, windowStarted, lockedUntil).run();
    return count <= limit;
  } catch { return false; }
}
export async function verifyTurnstile(token, secret, ip, expectedAction = 'admin_login') {
  if (!secret || !token || String(token).length > 4096) return false;
  try {
    const form = new FormData(); form.set('secret', secret); form.set('response', token);
    if (ip) form.set('remoteip', ip);
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: form, signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) return false;
    const result = await response.json();
    return result.success === true && (!result.action || result.action === expectedAction);
  } catch { return false; }
}
export function fingerprint(request) {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || 'unknown-ip';
  const userAgent = request.headers.get('user-agent') || 'unknown-agent';
  return `${ip}|${userAgent}`;
}
export function sessionCookie(value, maxAge = JWT_TTL_SECONDS) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}; Priority=High`;
}
export function readCookie(request, name = SESSION_COOKIE) {
  const cookies = (request.headers.get('cookie') || '').split(';');
  for (const raw of cookies) { const part = raw.trim(); const index = part.indexOf('='); if (index > 0 && part.slice(0, index) === name) return part.slice(index + 1); }
  return '';
}
export async function requireAdmin(request, env) {
  if (!env.JWT_SECRET) return null;
  const token = readCookie(request);
  if (!token) return null;
  const claims = await verifyJwt(token, env.JWT_SECRET);
  if (!claims || claims.sub !== 'school-admin' || typeof claims.fp !== 'string') return null;
  return constantTimeEqual(claims.fp, await sha256(fingerprint(request))) ? claims : null;
}
export function responseSecurityHeaders(origin, allowedOrigin) {
  const headers = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self' https://challenges.cloudflare.com;"
  };
  if (origin && allowedOrigin && origin === allowedOrigin) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-allow-credentials'] = 'true';
    headers['access-control-expose-headers'] = 'content-disposition, x-nkps-offline';
    headers.vary = 'Origin';
  }
  return headers;
}
export function originAllowed(request, env) {
  const origin = request.headers.get('origin');
  if (!origin) return true; // non-browser clients; session cookie remains SameSite=Strict
  return Boolean(env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN);
}
export async function audit(env, actor, action, resource, details = {}, ip = '') {
  try {
    await env.DB.prepare('INSERT INTO admin_audit_logs(id,actor,action,resource,details,ip_hash) VALUES(?,?,?,?,?,?)')
      .bind(randomId(), safeText(actor, 80), safeText(action, 80), safeText(resource, 120), JSON.stringify(details).slice(0, 3000), ip ? await sha256(ip) : '').run();
  } catch { /* Audit table availability must not disclose request data or break safe user-facing flows. */ }
}

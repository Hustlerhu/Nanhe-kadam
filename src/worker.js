import {
  audit, fingerprint, json, originAllowed, randomId, rateLimit, readCookie, requireAdmin,
  responseSecurityHeaders, safeText, sessionCookie, sha256, signJwt, verifyPassword, verifyTurnstile
} from './auth-security.js';
import { scheduledBackup } from './cron-backup.js';

const CLASS_ALLOWLIST = new Set(['Playgroup','Nursery','LKG','UKG','Primary Wing Class 1–5','Smart Class']);
const SESSION_ALLOWLIST = new Set(['2026–27','2027–28']);
const SETTING_ALLOWLIST = new Set(['main_gate_feed','authorize_visitor','broadcast_notice','theme']);
const ADMIN_COOKIE = 'nkps_session';
const MAX_JSON_BYTES = 16 * 1024;
const id = () => randomId();
const fail = (message, status = 400, headers = {}) => json({ error: message }, status, headers);

async function readJson(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.toLowerCase().includes('application/json')) return { error: 'Content-Type must be application/json.', status: 415 };
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_JSON_BYTES) return { error: 'Request body is too large.', status: 413 };
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_JSON_BYTES) return { error: 'Request body is too large.', status: 413 };
  try { const value = JSON.parse(text); return value && typeof value === 'object' && !Array.isArray(value) ? { value } : { error: 'A JSON object is required.', status: 400 }; }
  catch { return { error: 'Invalid JSON.', status: 400 }; }
}
function apiHeaders(request, env) { return responseSecurityHeaders(request.headers.get('origin'), env.ALLOWED_ORIGIN); }
function isIsoDate(value) {
  if (value === '') return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
function ipOf(request) { return request.headers.get('cf-connecting-ip') || 'unknown'; }
function noStore(headers = {}) { return { 'cache-control': 'no-store, max-age=0', ...headers }; }
async function publicBootstrap(env) {
  const [settingRows, noticeRows] = await Promise.all([
    env.DB.prepare("SELECT key,value FROM site_settings WHERE key IN ('school_name','location','session','theme')").all(),
    env.DB.prepare("SELECT id,title,body,created_at FROM notices WHERE active=1 AND audience IN ('all','families') ORDER BY created_at DESC LIMIT 20").all()
  ]);
  return {
    school: { name: env.SCHOOL_NAME || 'Nanhe Kadam Public School', location: 'Bihar Sharif, Nalanda, Bihar' },
    settings: settingRows.results || [], notices: noticeRows.results || [], generatedAt: new Date().toISOString()
  };
}
async function submitEnquiry(request, env) {
  const ip = ipOf(request);
  const key = `enquiry:${await sha256(ip)}`;
  if (!await rateLimit(env, key, 5, 3600)) return fail('Too many admission enquiries. Please try again later.', 429);
  const parsed = await readJson(request); if (parsed.error) return fail(parsed.error, parsed.status);
  const body = parsed.value;
  const applicant = safeText(body.applicant_name, 100);
  const guardian = safeText(body.guardian_name, 100);
  const email = safeText(body.email, 160).toLowerCase();
  const phone = safeText(body.phone, 24);
  const className = safeText(body.class_name, 80);
  const session = safeText(body.session, 20);
  const visitDate = safeText(body.visit_date, 10);
  const message = safeText(body.message, 1000);
  const consent = body.guardian_consent === true;
  if (!applicant || !guardian || !/^\S+@\S+\.\S{2,}$/.test(email) || !/^[+\d][\d ()-]{7,22}$/.test(phone)) return fail('Please enter a valid child, guardian, email and phone number.');
  if (!CLASS_ALLOWLIST.has(className) || !SESSION_ALLOWLIST.has(session)) return fail('Please choose a valid class and academic session.');
  if (!isIsoDate(visitDate) || !consent) return fail('A valid visit date and guardian consent are required.');
  const enquiryId = id();
  await env.DB.prepare(`INSERT INTO enquiries
    (id,applicant_name,guardian_name,email,phone,class_name,visit_date,session,message,guardian_consent,consent_at)
    VALUES(?,?,?,?,?,?,?,?,?,1,strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
    .bind(enquiryId, applicant, guardian, email, phone, className, visitDate, session, message).run();
  return json({ ok: true, id: enquiryId, message: 'Admission enquiry received.' }, 201);
}
async function login(request, env) {
  if (!env.ADMIN_PASSWORD_HASH || !env.JWT_SECRET || !env.TURNSTILE_SECRET) return fail('Admin authentication is not configured.', 503);
  const ip = ipOf(request);
  if (!await rateLimit(env, `admin-login:${await sha256(ip)}`, 6, 900)) return fail('Too many sign-in attempts. Try again later.', 429);
  const parsed = await readJson(request); if (parsed.error) return fail(parsed.error, parsed.status);
  const password = String(parsed.value.password || '').slice(0, 1024);
  const token = safeText(parsed.value.turnstile_token, 4096);
  // Do not short-circuit one verifier based on the other; both checks run before a generic failure.
  const [captchaOk, passwordOk] = await Promise.all([
    verifyTurnstile(token, env.TURNSTILE_SECRET, ip, 'admin_login'),
    verifyPassword(password, env.ADMIN_PASSWORD_HASH)
  ]);
  if (!captchaOk || !passwordOk) return fail('Sign-in failed. Check your details and try again.', 401);
  const now = Math.floor(Date.now() / 1000);
  const deviceFingerprint = await sha256(fingerprint(request));
  const session = await signJwt({ sub: 'school-admin', iat: now, exp: now + 3600, fp: deviceFingerprint }, env.JWT_SECRET);
  await audit(env, 'school-admin', 'login', 'session', {}, ip);
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(session, 3600), ...noStore() });
}
async function requireSession(request, env) {
  const user = await requireAdmin(request, env);
  return user || null;
}
async function adminBootstrap(env) {
  const [enquiries, notices, settings, today, audits] = await Promise.all([
    env.DB.prepare(`SELECT id,applicant_name,guardian_name,email,phone,class_name,visit_date,session,status,documents_status,created_at,updated_at
      FROM enquiries ORDER BY created_at DESC LIMIT 100`).all(),
    env.DB.prepare('SELECT id,title,body,audience,active,created_at FROM notices ORDER BY created_at DESC LIMIT 50').all(),
    env.DB.prepare('SELECT key,value,updated_at FROM site_settings ORDER BY key').all(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM enquiries WHERE date(created_at)=date('now')").first(),
    env.DB.prepare('SELECT id,actor,action,resource,details,created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 30').all()
  ]);
  return { enquiries: enquiries.results || [], notices: notices.results || [], settings: settings.results || [], today: today?.count || 0, audits: audits.results || [] };
}
function csvCell(value) {
  let text = String(value ?? '').replace(/[\r\n]+/g, ' ');
  // Protect spreadsheet consumers against formula injection in user-supplied fields.
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
async function exportCsv(request, env, user) {
  const result = await env.DB.prepare(`SELECT id,applicant_name,guardian_name,email,phone,class_name,visit_date,session,status,documents_status,created_at
    FROM enquiries ORDER BY created_at DESC`).all();
  const fields = ['id','applicant_name','guardian_name','email','phone','class_name','visit_date','session','status','documents_status','created_at'];
  const rows = [fields.join(','), ...(result.results || []).map(row => fields.map(key => csvCell(row[key])).join(','))];
  await audit(env, user.sub, 'export', 'enquiries', { count: result.results?.length || 0 }, ipOf(request));
  return new Response(`\uFEFF${rows.join('\r\n')}`, { status: 200, headers: noStore({ ...apiHeaders(request, env), 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="nanhe-kadam-enquiries.csv"' }) });
}
async function updateEnquiry(request, env, user, enquiryId) {
  const parsed = await readJson(request); if (parsed.error) return fail(parsed.error, parsed.status);
  const status = parsed.value.status === undefined ? undefined : safeText(parsed.value.status, 20);
  const documents = parsed.value.documents_status === undefined ? undefined : safeText(parsed.value.documents_status, 20);
  if (status === undefined && documents === undefined) return fail('No editable fields were supplied.');
  if (status !== undefined && !['pending','verified','contacted','closed'].includes(status)) return fail('Invalid enquiry status.');
  if (documents !== undefined && !['pending','verified'].includes(documents)) return fail('Invalid document status.');
  const changes = [];
  if (status !== undefined) changes.push({ field: 'status', value: status });
  if (documents !== undefined) changes.push({ field: 'documents_status', value: documents });
  const assignments = changes.map(change => `${change.field} = ?`).join(', ');
  const values = changes.map(change => change.value);
  await env.DB.prepare(`UPDATE enquiries SET ${assignments}, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`)
    .bind(...values, enquiryId).run();
  await audit(env, user.sub, 'update', 'enquiry', { id: enquiryId, fields: changes.map(c => c.field) }, ipOf(request));
  return json({ ok: true });
}
async function createNotice(request, env, user) {
  const parsed = await readJson(request); if (parsed.error) return fail(parsed.error, parsed.status);
  const title = safeText(parsed.value.title, 120), body = safeText(parsed.value.body, 1000), audience = safeText(parsed.value.audience || 'all', 30);
  if (!title || !body || !['all','families','staff'].includes(audience)) return fail('A title, message and valid audience are required.');
  const noticeId = id();
  await env.DB.prepare('INSERT INTO notices(id,title,body,audience,active) VALUES(?,?,?,?,1)').bind(noticeId, title, body, audience).run();
  await audit(env, user.sub, 'create', 'notice', { id: noticeId, audience }, ipOf(request));
  return json({ ok: true, id: noticeId }, 201);
}
async function updateSetting(request, env, user) {
  const parsed = await readJson(request); if (parsed.error) return fail(parsed.error, parsed.status);
  const key = safeText(parsed.value.key, 60);
  if (!SETTING_ALLOWLIST.has(key)) return fail('Unknown setting.');
  let value;
  if (key === 'theme') {
    value = safeText(parsed.value.value, 20);
    if (!['sunset','night'].includes(value)) return fail('Theme must be sunset or night.');
  } else {
    if (!['true','false'].includes(String(parsed.value.value))) return fail('Toggle value must be true or false.');
    value = String(parsed.value.value);
  }
  await env.DB.prepare(`INSERT INTO site_settings(key,value,updated_at) VALUES(?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`).bind(key, value).run();
  await audit(env, user.sub, 'update', 'setting', { key, value }, ipOf(request));
  return json({ ok: true, key, value });
}
async function adminRoute(request, env, url, user) {
  const path = url.pathname, method = request.method;
  if (path === '/api/admin/bootstrap' && method === 'GET') return json(await adminBootstrap(env));
  if (path === '/api/admin/export.csv' && method === 'GET') return exportCsv(request, env, user);
  if (path === '/api/admin/audit' && method === 'GET') {
    const result = await env.DB.prepare('SELECT id,actor,action,resource,details,created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 100').all();
    return json({ logs: result.results || [] });
  }
  if (path === '/api/admin/notices' && method === 'POST') return createNotice(request, env, user);
  if (path === '/api/admin/settings' && method === 'PATCH') return updateSetting(request, env, user);
  const match = path.match(/^\/api\/admin\/enquiries\/([\da-f-]{36})$/i);
  if (match && method === 'PATCH') return updateEnquiry(request, env, user, match[1]);
  if (match && method === 'DELETE') {
    const result = await env.DB.prepare('DELETE FROM enquiries WHERE id=?').bind(match[1]).run();
    await audit(env, user.sub, 'delete', 'enquiry', { id: match[1], changes: result.meta?.changes || 0 }, ipOf(request));
    return json({ ok: true });
  }
  if (path.startsWith('/api/admin/')) return fail('Not found.', 404);
  return fail('Method not allowed.', 405);
}
async function route(request, env, ctx) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  if (!path.startsWith('/api/')) {
    if (!env.ASSETS) return new Response('Static asset binding is not configured.', { status: 503 });
    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    headers.set('content-security-policy', "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; upgrade-insecure-requests; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'sha256-9obGj8z39p4m6ucsIZcewQIRZID5j0XExW7oVQyyKu0=' https://cdn.jsdelivr.net https://challenges.cloudflare.com; connect-src 'self' https://cdn.jsdelivr.net https://challenges.cloudflare.com https:; frame-src https://challenges.cloudflare.com; media-src 'self' blob:");
    return new Response(asset.body,{status:asset.status,statusText:asset.statusText,headers});
  }
  if (!originAllowed(request, env)) return fail('Origin is not allowed.', 403, apiHeaders(request, env));
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    ...apiHeaders(request, env), 'access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS',
    'access-control-allow-headers':'content-type', 'access-control-max-age':'600'
  }});
  if (path === '/api/health' && method === 'GET') {
    await env.DB.prepare('SELECT 1 AS ok').first();
    return json({ ok:true, service:'nkps-api', time:new Date().toISOString() });
  }
  if (path === '/api/public/bootstrap' && method === 'GET') return json(await publicBootstrap(env));
  if (path === '/api/enquiries' && method === 'POST') return submitEnquiry(request, env);
  if (path === '/api/admin/login' && method === 'POST') return login(request, env);
  if (path === '/api/admin/logout' && method === 'POST') return json({ok:true},200,{'set-cookie':sessionCookie('',0)});
  if (path.startsWith('/api/admin/')) {
    const user = await requireSession(request, env);
    if (!user) return fail('Authentication required.',401);
    if (!await rateLimit(env, `admin:${user.sub}:${await sha256(fingerprint(request))}`, 120, 60)) return fail('Too many administrative requests.',429);
    return adminRoute(request, env, url, user);
  }
  return fail('Not found.',404);
}
function decorateApi(response, request, env) {
  if (!new URL(request.url).pathname.startsWith('/api/')) return response;
  const headers = new Headers(response.headers);
  for (const [name,value] of Object.entries(apiHeaders(request, env))) headers.set(name,value);
  headers.set('cache-control','no-store, max-age=0');
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
export default {
  async fetch(request, env, ctx) {
    try { return decorateApi(await route(request, env, ctx), request, env); }
    catch (error) {
      console.error('NKPS worker request failed:', error?.name || 'Error');
      return decorateApi(json({error:'The request could not be completed.'},500),request,env);
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(scheduledBackup(env).catch(error=>console.error('NKPS scheduled backup failed:',error?.name||'Error')));
  }
};

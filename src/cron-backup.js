const SNAPSHOT_TABLES = Object.freeze(['enquiries','notices','site_settings','admin_audit_logs']);
const encoder = new TextEncoder();
function hex(bytes) { return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join(''); }

/** Export an immutable JSON snapshot and store its HMAC in R2 object metadata. */
export async function scheduledBackup(env) {
  if (!env.DB || !env.BACKUPS || !env.BACKUP_HMAC_KEY || String(env.BACKUP_HMAC_KEY).length < 32) {
    throw new Error('D1, bound R2, or a 32-character BACKUP_HMAC_KEY is missing');
  }
  const tables = Object.create(null);
  for (const table of SNAPSHOT_TABLES) {
    // Identifiers above are fixed at build time; application-controlled input is never interpolated into SQL.
    const result = await env.DB.prepare(`SELECT * FROM ${table}`).all();
    tables[table] = result.results || [];
  }
  const createdAt = new Date().toISOString();
  const snapshot = { format: 1, school: env.SCHOOL_NAME || 'Nanhe Kadam Public School', createdAt, tables };
  const body = JSON.stringify(snapshot);
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.BACKUP_HMAC_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = hex(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  const date = createdAt.slice(0,10);
  const objectKey = `daily/${date}.json`;
  await env.BACKUPS.put(objectKey, body, {
    httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'private, no-store' },
    customMetadata: { hmacSha256: signature, algorithm: 'HMAC-SHA-256', format: '1', createdAt, recordCount: String(Object.values(tables).reduce((sum, rows) => sum + rows.length, 0)) }
  });
  return { objectKey, createdAt, bytes: encoder.encode(body).byteLength, hmacSha256: signature };
}

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS enquiries (
  id TEXT PRIMARY KEY NOT NULL,
  applicant_name TEXT NOT NULL CHECK(length(applicant_name) BETWEEN 1 AND 100),
  guardian_name TEXT NOT NULL CHECK(length(guardian_name) BETWEEN 1 AND 100),
  email TEXT NOT NULL CHECK(length(email) BETWEEN 3 AND 160),
  phone TEXT NOT NULL CHECK(length(phone) BETWEEN 8 AND 24),
  class_name TEXT NOT NULL CHECK(length(class_name) BETWEEN 1 AND 80),
  visit_date TEXT NOT NULL DEFAULT '' CHECK(visit_date = '' OR length(visit_date) = 10),
  session TEXT NOT NULL CHECK(length(session) BETWEEN 1 AND 20),
  message TEXT NOT NULL DEFAULT '' CHECK(length(message) <= 1000),
  guardian_consent INTEGER NOT NULL DEFAULT 0 CHECK(guardian_consent IN (0,1)),
  consent_at TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','contacted','closed')),
  documents_status TEXT NOT NULL DEFAULT 'pending' CHECK(documents_status IN ('pending','verified')),
  source TEXT NOT NULL DEFAULT 'website' CHECK(source IN ('website','staff')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_enquiries_created ON enquiries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_status ON enquiries(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_session_class ON enquiries(session,class_name);

CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1000),
  audience TEXT NOT NULL DEFAULT 'all' CHECK(length(audience) <= 30),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notices_active_created ON notices(active,created_at DESC);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  resource TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_resource ON admin_audit_logs(resource,created_at DESC);

-- D1 fallback only; KV is the preferred edge rate-limit store.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK(count >= 0),
  window_started INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO site_settings(key,value) VALUES
  ('school_name','Nanhe Kadam Public School'),
  ('location','Bihar Sharif, Nalanda, Bihar'),
  ('session','2026–27'),
  ('main_gate_feed','true'),
  ('authorize_visitor','false'),
  ('broadcast_notice','true'),
  ('theme','sunset');
INSERT OR IGNORE INTO notices(id,title,body,audience,active) VALUES
  ('welcome-2026-27','Welcome to Nanhe Kadam','Admissions are open for the 2026–27 session. Please contact the school to arrange a campus visit.','all',1);

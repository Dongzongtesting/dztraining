-- 0004 is reserved for the owner's separate, unfinished email work.
CREATE TABLE IF NOT EXISTS collection_revisions (
  name TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO collection_revisions(name) VALUES ('departments'), ('policies'), ('pointRule'), ('evaluationTemplates');
INSERT OR IGNORE INTO collection_revisions(name) VALUES ('categories'), ('skillAreas');

-- Consolidate legacy settings into item tables without replacing newer rows.
INSERT OR IGNORE INTO evaluation_templates(id, payload, version)
SELECT json_extract(j.value, '$.id'), j.value, COALESCE(json_extract(j.value, '$.version'), 1)
FROM app_settings s, json_each(s.value) j
WHERE s.key = 'evaluation_templates' AND json_extract(j.value, '$.id') IS NOT NULL;
INSERT OR IGNORE INTO evaluation_responses(id, payload, version)
SELECT json_extract(j.value, '$.id'), j.value, COALESCE(json_extract(j.value, '$.version'), 1)
FROM app_settings s, json_each(s.value) j
WHERE s.key = 'evaluation_responses' AND json_extract(j.value, '$.id') IS NOT NULL;
DELETE FROM app_settings WHERE key IN ('evaluation_templates', 'evaluation_responses');

-- Historical browser-authored events are retained, but not presented as trusted.
UPDATE audit_logs SET payload = json_set(payload, '$.source', 'legacy-client');
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;

CREATE TABLE IF NOT EXISTS file_assets (
  id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS records_owner ON training_records(lower(json_extract(payload, '$.staffEmail')));
CREATE INDEX IF NOT EXISTS notifications_owner ON notifications(lower(json_extract(payload, '$.userEmail')));
CREATE INDEX IF NOT EXISTS users_email ON users(lower(json_extract(payload, '$.email')));

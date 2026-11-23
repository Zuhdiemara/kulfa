-- People and access (assessment S-4): who has signed in, and the administrator's decisions about them.
-- The company identity provider authenticates; this table can narrow or change a person's role and locations, invite
-- someone by email before their group is mapped, or remove access at once (checked on every request).
-- Rollback: DROP TABLE user_access;
CREATE TABLE user_access (
  sb TEXT NOT NULL, user_id TEXT NOT NULL, email TEXT, name TEXT, role TEXT, locations TEXT,
  active INTEGER NOT NULL DEFAULT 1, source TEXT NOT NULL DEFAULT 'idp', mfa INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT, updated_by TEXT, updated_at TEXT,
  PRIMARY KEY (sb, user_id)
);
CREATE INDEX user_access_email ON user_access (sb, email);
CREATE TRIGGER user_access_bump_insert AFTER INSERT ON user_access BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER user_access_bump_update AFTER UPDATE ON user_access BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER user_access_bump_delete AFTER DELETE ON user_access BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;

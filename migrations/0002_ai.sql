-- AI features: planned events (party menus) and portion checks. Both are per-sandbox overlays.
CREATE TABLE planned_events (sb TEXT NOT NULL, id TEXT NOT NULL, location_id TEXT NOT NULL, date TEXT NOT NULL, guests INTEGER NOT NULL, title TEXT NOT NULL,
  lines TEXT NOT NULL, menu TEXT NOT NULL, cost REAL NOT NULL, quote REAL NOT NULL, status TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (sb, id));
CREATE TABLE portion_checks (sb TEXT NOT NULL, id TEXT NOT NULL, location_id TEXT NOT NULL, menu_item_id TEXT NOT NULL, item_id TEXT NOT NULL, standard_g REAL NOT NULL,
  measured_g REAL NOT NULL, method TEXT NOT NULL, confidence REAL NOT NULL, at TEXT NOT NULL, by TEXT NOT NULL, note TEXT, PRIMARY KEY (sb, id));

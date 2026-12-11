-- 0001_init.sql : base schema for Fovica (Slice 1)

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL,
  checksum TEXT NOT NULL
);

-- One document per imported file or URL, keyed by content hash. An asset row
-- points at its document; a multi-page PDF points every page at the same row,
-- so re-importing the file can never create a second copy.
CREATE TABLE IF NOT EXISTS documents (
  sha256 TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  page_count INTEGER,
  title TEXT,
  source_uri TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  asset_index INTEGER NOT NULL,
  region TEXT NOT NULL,
  region_name TEXT NOT NULL,
  region_index INTEGER NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','font','pdf','web','pdf_page','website_screenshot','font_specimen')),
  facets_json TEXT NOT NULL,
  summary TEXT,
  seed INTEGER NOT NULL,
  thumbnail TEXT,
  width INTEGER,
  height INTEGER,
  status TEXT NOT NULL CHECK (status IN ('new','enriched','review','failed')),
  confidence REAL,
  embedding BLOB,
  document_sha TEXT REFERENCES documents(sha256),
  parent_id TEXT,
  page_index INTEGER,
  page_count INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS asset_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  host TEXT,
  collection TEXT,
  uri TEXT,
  license TEXT
);

-- Deterministic facts only: an extractor measured something, it did not guess.
-- One row per fact. Multi-value facts (palette entries, variable-font axes)
-- share a name and use `ordinal` to keep their order. The agent may read these
-- but may never write them; hypotheses live in facets/review, not here.
CREATE TABLE IF NOT EXISTS fact (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  unit TEXT,
  source TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1.0,
  version INTEGER NOT NULL DEFAULT 1,
  ordinal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS layout_rows (
  asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  x REAL NOT NULL,
  y REAL NOT NULL,
  z REAL NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL,
  layout_version INTEGER
);

CREATE TABLE IF NOT EXISTS edges (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  target TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('likeness','trait','group')),
  a REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS edge_traits (
  edge_id TEXT NOT NULL REFERENCES edges(id) ON DELETE CASCADE,
  facet TEXT NOT NULL,
  value TEXT NOT NULL,
  label TEXT NOT NULL,
  weight REAL NOT NULL,
  PRIMARY KEY (edge_id, facet, value)
);

CREATE TABLE IF NOT EXISTS facet_defs (
  name TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  hue TEXT NOT NULL,
  badge TEXT,
  sort_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS facet_values (
  facet_name TEXT NOT NULL REFERENCES facet_defs(name) ON DELETE CASCADE,
  value TEXT NOT NULL,
  label TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (facet_name, value)
);

CREATE TABLE IF NOT EXISTS region_defs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS review_items (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  thumbnail TEXT,
  concept TEXT,
  confidence REAL,
  state TEXT NOT NULL CHECK (state IN ('pending','accepted','rejected'))
);

CREATE TABLE IF NOT EXISTS captures (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  thumbnail TEXT,
  status TEXT NOT NULL,
  source_url TEXT,
  added_at TEXT NOT NULL,
  error TEXT
);

CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  theme TEXT NOT NULL,
  reduced_motion INTEGER NOT NULL,
  show_edges INTEGER NOT NULL,
  show_labels INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS asset_text (
  asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  extractor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cluster_cache (
  query_hash TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assets_kind ON assets(kind);
CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
-- `assets.document_sha` is added by the migration runner before it creates its
-- index, because an old assets table does not have the column yet.
CREATE INDEX IF NOT EXISTS idx_documents_kind ON documents(kind);
CREATE INDEX IF NOT EXISTS idx_asset_sources_asset ON asset_sources(asset_id);
CREATE INDEX IF NOT EXISTS idx_fact_asset ON fact(asset_id);
CREATE INDEX IF NOT EXISTS idx_fact_name ON fact(name);
CREATE INDEX IF NOT EXISTS idx_edges_source ON edges(source);
CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target);
CREATE INDEX IF NOT EXISTS idx_facet_values_facet ON facet_values(facet_name);

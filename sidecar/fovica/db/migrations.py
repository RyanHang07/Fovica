"""Migration runner for the sidecar.

`schema.sql` is idempotent (`CREATE TABLE IF NOT EXISTS`), so it can be applied on
every start. Columns added after a database already exists need an explicit
ALTER, because `CREATE TABLE IF NOT EXISTS` will not touch an old table.
"""
import sqlite3
import zlib

# Raise this when run_migrations changes without schema.sql changing.
REVISION = 1


def schema_version(schema_path: str) -> int:
    """A number that changes with the database structure this build expects."""
    with open(schema_path, encoding="utf-8") as f:
        return zlib.crc32(f"{REVISION}\n{f.read()}".encode()) & 0x7FFFFFFF


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return {row[1] for row in rows}


def _add_column(conn: sqlite3.Connection, table: str, column: str, decl: str) -> None:
    if column not in _columns(conn, table):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")


def run_migrations(conn: sqlite3.Connection, schema_path: str) -> None:
    with open(schema_path, encoding="utf-8") as f:
        sql = f.read()
    conn.executescript(sql)

    # 0002_layout_depth: persist per-asset depth so the map keeps its 2.5D
    # structure between runs.
    _add_column(conn, "layout_rows", "z", "REAL NOT NULL DEFAULT 0")
    _add_column(conn, "layout_rows", "layout_version", "INTEGER")

    # 0003_asset_columns: databases created before the full schema need the
    # columns the API already selects and inserts.
    _add_column(conn, "assets", "embedding", "BLOB")
    _add_column(conn, "assets", "parent_id", "TEXT")
    _add_column(conn, "assets", "page_index", "INTEGER")
    _add_column(conn, "assets", "page_count", "INTEGER")

    # 0004_document_spine: dedupe by content hash. `documents` is created by
    # schema.sql; an existing `assets` table only needs the link column.
    _add_column(conn, "assets", "document_sha", "TEXT")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_assets_document ON assets(document_sha)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_documents_kind ON documents(kind)"
    )

    # 0005_facts: `fact` is a new table, so schema.sql already creates it on
    # both fresh and existing databases. Re-assert the indexes here for a
    # database that predates the table entirely.
    conn.execute("CREATE INDEX IF NOT EXISTS idx_fact_asset ON fact(asset_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_fact_name ON fact(name)")

    # 0006_enrichment: the loop is additive. schema.sql creates the tables on a
    # fresh database; an existing database may be missing a column added during
    # the build, so re-assert the additive columns and every index.
    _add_column(conn, "job", "repairs", "INTEGER NOT NULL DEFAULT 0")
    _add_column(conn, "job", "lease_started_at", "TEXT")
    _add_column(conn, "run", "abstained", "INTEGER NOT NULL DEFAULT 0")
    _add_column(conn, "hypothesis", "promoted", "INTEGER NOT NULL DEFAULT 0")
    for statement in (
        "CREATE INDEX IF NOT EXISTS idx_job_status ON job(status, priority, created_at)",
        "CREATE INDEX IF NOT EXISTS idx_job_lease ON job(lease_batch_id, status)",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_batch_open_session ON batch(session_id) WHERE status = 'open'",
        "CREATE INDEX IF NOT EXISTS idx_run_asset ON run(asset_id)",
        "CREATE INDEX IF NOT EXISTS idx_run_batch ON run(batch_id)",
        "CREATE INDEX IF NOT EXISTS idx_hypothesis_asset ON hypothesis(asset_id, status)",
        "CREATE INDEX IF NOT EXISTS idx_hypothesis_run ON hypothesis(run_id)",
        "CREATE INDEX IF NOT EXISTS idx_conflict_asset ON conflict(asset_id, facet)",
    ):
        conn.execute(statement)

    # 0007_provenance: URL captures carry rights, a capture version and a
    # supersede chain; each discovery listing is its own source row. Existing
    # corpus rows predate capture and are open licence by definition.
    _add_column(conn, "assets", "rights", "TEXT NOT NULL DEFAULT 'open-licence'")
    _add_column(conn, "assets", "version_hash", "TEXT")
    _add_column(conn, "assets", "supersedes", "TEXT")
    _add_column(conn, "assets", "superseded_by", "TEXT")
    _add_column(conn, "assets", "retired_at", "TEXT")
    _add_column(conn, "assets", "capture_meta", "TEXT")
    _add_column(conn, "asset_sources", "platform", "TEXT")
    _add_column(conn, "asset_sources", "listing_url", "TEXT")
    _add_column(conn, "asset_sources", "listing_title", "TEXT")
    _add_column(conn, "asset_sources", "credit", "TEXT")
    _add_column(conn, "asset_sources", "award", "TEXT")
    _add_column(conn, "asset_sources", "discovered_by", "TEXT")
    _add_column(conn, "asset_sources", "discovered_at", "TEXT")
    conn.execute("UPDATE assets SET rights='open-licence' WHERE rights IS NULL")
    for statement in (
        "CREATE INDEX IF NOT EXISTS idx_assets_version ON assets(version_hash)",
        "CREATE INDEX IF NOT EXISTS idx_assets_superseded ON assets(superseded_by)",
        "CREATE INDEX IF NOT EXISTS idx_assets_live ON assets(superseded_by, retired_at)",
        "CREATE INDEX IF NOT EXISTS idx_sources_asset ON asset_sources(asset_id)",
        "CREATE INDEX IF NOT EXISTS idx_sources_platform ON asset_sources(platform)",
    ):
        conn.execute(statement)

    # 0008_review: what the user wrote or confirmed about a reference. `label`
    # is always the title to show; `original_label` keeps the imported one once
    # the user has changed it.
    _add_column(conn, "assets", "original_label", "TEXT")
    _add_column(conn, "assets", "note", "TEXT")
    _add_column(conn, "assets", "checked_at", "TEXT")

    conn.execute(f"PRAGMA user_version = {schema_version(schema_path)}")
    conn.commit()

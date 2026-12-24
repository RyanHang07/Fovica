"""Repository helpers for assets, sources, documents and facts."""
import json
import sqlite3

ASSET_COLS = [
    "id", "asset_index", "region", "region_name", "region_index", "label", "kind",
    "facets_json", "summary", "seed", "thumbnail", "width", "height", "status",
    "confidence", "document_sha", "parent_id", "page_index", "page_count",
    "created_at", "rights", "version_hash", "supersedes", "superseded_by",
    "retired_at", "capture_meta", "original_label", "note", "checked_at",
]

LIVE = "superseded_by IS NULL AND retired_at IS NULL"


def _json_or_none(value):
    if value is None or isinstance(value, str):
        return value
    return json.dumps(value, sort_keys=True)


class AssetRepo:
    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn

    def count(self, visible_only: bool = False) -> int:
        sql = "SELECT COUNT(*) FROM assets"
        if visible_only:
            sql += f" WHERE {LIVE}"
        return self.conn.execute(sql).fetchone()[0]

    def next_index(self) -> int:
        """The next free row order, even when earlier imports were deleted."""
        row = self.conn.execute(
            "SELECT COALESCE(MAX(asset_index), -1) + 1 FROM assets"
        ).fetchone()
        return int(row[0]) if row else 0

    def insert(self, asset: dict, sources: list[dict]) -> None:
        self.conn.execute(
            """INSERT INTO assets (id, asset_index, region, region_name, region_index, label, kind,
               facets_json, summary, seed, thumbnail, width, height, status, confidence, embedding,
               document_sha, parent_id, page_index, page_count, created_at, rights, version_hash,
               supersedes, superseded_by, retired_at, capture_meta)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                asset["id"], asset["asset_index"], asset["region"], asset["region_name"],
                asset["region_index"], asset["label"], asset["kind"], json.dumps(asset["facets"]),
                asset.get("summary"), asset["seed"], asset.get("thumbnail"), asset.get("width"),
                asset.get("height"), asset.get("status", "new"), asset.get("confidence"),
                asset.get("embedding"), asset.get("document_sha"), asset.get("parent_id"),
                asset.get("page_index"), asset.get("page_count"), asset["created_at"],
                asset.get("rights") or "open-licence", asset.get("version_hash"),
                asset.get("supersedes"), asset.get("superseded_by"), asset.get("retired_at"),
                _json_or_none(asset.get("capture_meta")),
            ),
        )
        for source in sources:
            self.add_source(asset["id"], source)

    def add_source(self, asset_id: str, source: dict) -> bool:
        """Add a provenance row unless this exact source is already recorded.

        A re-import must never multiply source rows; a second path to the same
        content must add its own row once. Two galleries listing the same
        capture are two rows, so `platform`/`listing_url` are part of identity.
        """
        existing = self.conn.execute(
            """SELECT 1 FROM asset_sources
               WHERE asset_id=? AND name=? AND COALESCE(host,'')=? AND
                     COALESCE(collection,'')=? AND COALESCE(uri,'')=? AND
                     COALESCE(platform,'')=? AND COALESCE(listing_url,'')=?
               LIMIT 1""",
            (
                asset_id,
                source.get("name") or "",
                source.get("host") or "",
                source.get("collection") or "",
                source.get("uri") or "",
                source.get("platform") or "",
                source.get("listing_url") or "",
            ),
        ).fetchone()
        if existing:
            return False
        self.conn.execute(
            """INSERT INTO asset_sources
               (asset_id, name, host, collection, uri, license, platform, listing_url,
                listing_title, credit, award, discovered_by, discovered_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                asset_id, source.get("name") or "", source.get("host"),
                source.get("collection"), source.get("uri"), source.get("license"),
                source.get("platform"), source.get("listing_url"),
                source.get("listing_title"), source.get("credit"),
                source.get("award"), source.get("discovered_by"),
                source.get("discovered_at"),
            ),
        )
        return True

    def _row_to_asset(self, row: tuple) -> dict:
        asset = dict(zip(ASSET_COLS, row))
        asset["index"] = asset["asset_index"]
        asset["facets"] = json.loads(asset.pop("facets_json"))
        captured = asset.pop("capture_meta", None)
        asset["capture"] = json.loads(captured) if captured else None
        asset["sources"] = self.sources_for(asset["id"])
        asset["sourceCount"] = len(asset["sources"])
        return asset

    def list_all(
        self, limit: int = 1000, offset: int = 0, include_hidden: bool = False
    ) -> list[dict]:
        where = "" if include_hidden else f"WHERE {LIVE} "
        rows = self.conn.execute(
            f"SELECT {', '.join(ASSET_COLS)} FROM assets {where}"
            "ORDER BY asset_index LIMIT ? OFFSET ?",
            (limit, offset),
        ).fetchall()
        return [self._row_to_asset(row) for row in rows]

    def get(self, asset_id: str) -> dict | None:
        row = self.conn.execute(
            f"SELECT {', '.join(ASSET_COLS)} FROM assets WHERE id=?", (asset_id,)
        ).fetchone()
        return self._row_to_asset(row) if row else None

    def sources_for(self, asset_id: str) -> list[dict]:
        rows = self.conn.execute(
            "SELECT name, host, collection, uri, license, platform, listing_url, "
            "listing_title, credit, award, discovered_by, discovered_at "
            "FROM asset_sources WHERE asset_id=? ORDER BY id",
            (asset_id,),
        ).fetchall()
        cols = [
            "name", "host", "collection", "uri", "license", "platform",
            "listing_url", "listing_title", "credit", "award", "discovered_by",
            "discovered_at",
        ]
        return [dict(zip(cols, row)) for row in rows]

    def edit_details(self, asset_id: str, changes: dict, when: str) -> bool:
        """Save the user's title, note or checked mark. An empty title brings
        the imported one back."""
        row = self.conn.execute(
            "SELECT label, original_label FROM assets WHERE id=?", (asset_id,)
        ).fetchone()
        if not row:
            return False
        if "label" in changes:
            imported = row[1] if row[1] is not None else row[0]
            label = " ".join((changes["label"] or "").split()) or imported
            self.conn.execute(
                "UPDATE assets SET label=?, original_label=? WHERE id=?",
                (label, None if label == imported else imported, asset_id),
            )
        if "note" in changes:
            self.conn.execute(
                "UPDATE assets SET note=? WHERE id=?",
                ((changes["note"] or "").strip() or None, asset_id),
            )
        if "checked" in changes:
            self.conn.execute(
                "UPDATE assets SET checked_at=? WHERE id=?",
                (when if changes["checked"] else None, asset_id),
            )
        return True

    def mark_superseded(self, asset_id: str, by_id: str) -> bool:
        """Hide the older capture. The row stays for provenance and history.

        The user's own title and note move to the capture that replaces it.
        """
        own = self.conn.execute(
            "SELECT label, original_label, note FROM assets WHERE id=?", (asset_id,)
        ).fetchone()
        if own and own[1] is not None:
            self.conn.execute(
                "UPDATE assets SET original_label=label, label=? WHERE id=?", (own[0], by_id)
            )
        if own and own[2]:
            self.conn.execute("UPDATE assets SET note=? WHERE id=?", (own[2], by_id))
        cursor = self.conn.execute(
            "UPDATE assets SET superseded_by=? "
            f"WHERE id=? AND {LIVE}",
            (by_id, asset_id),
        )
        return cursor.rowcount > 0

    def retire(self, asset_id: str, when: str) -> bool:
        """Retire a dead site without deleting its evidence."""
        cursor = self.conn.execute(
            "UPDATE assets SET retired_at=? WHERE id=? AND retired_at IS NULL",
            (when, asset_id),
        )
        return cursor.rowcount > 0

    def restore(self, asset_id: str) -> bool:
        """Bring back a deleted reference as it was."""
        cursor = self.conn.execute(
            "UPDATE assets SET retired_at=NULL WHERE id=? AND retired_at IS NOT NULL",
            (asset_id,),
        )
        return cursor.rowcount > 0

    def restore_document(self, sha256: str) -> list[str]:
        """Bring back what was deleted from this file, when it is added again."""
        rows = self.conn.execute(
            "SELECT id FROM assets WHERE document_sha=? AND retired_at IS NOT NULL "
            "AND superseded_by IS NULL ORDER BY COALESCE(page_index, 0), asset_index",
            (sha256,),
        ).fetchall()
        return [row[0] for row in rows if self.restore(row[0])]

    def insert_document(
        self,
        sha256: str,
        kind: str,
        page_count: int | None = None,
        title: str | None = None,
        source_uri: str | None = None,
        created_at: str | None = None,
    ) -> None:
        self.conn.execute(
            """INSERT OR IGNORE INTO documents
               (sha256, kind, page_count, title, source_uri, created_at)
               VALUES (?,?,?,?,?,?)""",
            (sha256, kind, page_count, title, source_uri, created_at or ""),
        )

    def document(self, sha256: str) -> dict | None:
        row = self.conn.execute(
            "SELECT sha256, kind, page_count, title, source_uri, created_at "
            "FROM documents WHERE sha256=?",
            (sha256,),
        ).fetchone()
        if not row:
            return None
        cols = ["sha256", "kind", "page_count", "title", "source_uri", "created_at"]
        return dict(zip(cols, row))

    def assets_for_document(self, sha256: str) -> list[str]:
        rows = self.conn.execute(
            "SELECT id FROM assets WHERE document_sha=? "
            "ORDER BY COALESCE(page_index, 0), asset_index",
            (sha256,),
        ).fetchall()
        return [row[0] for row in rows]

    def live_assets_for_document(self, sha256: str) -> list[str]:
        rows = self.conn.execute(
            f"SELECT id FROM assets WHERE document_sha=? AND {LIVE} "
            "ORDER BY COALESCE(page_index, 0), asset_index",
            (sha256,),
        ).fetchall()
        return [row[0] for row in rows]

    def assets_for_canonical(self, canonical: str) -> list[str]:
        """Live assets whose document was recorded under this canonical URL.

        The document key is the canonical hash, but the canonical string is kept
        in `documents.source_uri`, so a pre-flight URL can skip a capture when
        the site was already imported.
        """
        row = self.conn.execute(
            "SELECT sha256 FROM documents WHERE source_uri=? LIMIT 1",
            (canonical,),
        ).fetchone()
        return self.live_assets_for_document(row[0]) if row else []

    def find_by_sha256(self, sha: str) -> str | None:
        """The first asset holding a document with this content hash."""
        row = self.conn.execute(
            "SELECT id FROM assets WHERE document_sha=? "
            "ORDER BY COALESCE(page_index, 0), asset_index LIMIT 1",
            (sha,),
        ).fetchone()
        return row[0] if row else None

    # -- facts -------------------------------------------------------------
    # Facts are written only by deterministic extractors. Re-extraction is
    # idempotent: replace the whole set for one asset rather than accumulating
    # stale rows.

    def replace_facts(self, asset_id: str, facts: list[dict], created_at: str) -> None:
        self.conn.execute("DELETE FROM fact WHERE asset_id=?", (asset_id,))
        self.add_facts(asset_id, facts, created_at)

    def add_facts(self, asset_id: str, facts: list[dict], created_at: str) -> None:
        rows = [
            (
                asset_id,
                fact["name"],
                str(fact["value"]),
                fact.get("unit"),
                fact.get("source") or "unknown",
                float(fact.get("confidence", 1.0)),
                int(fact.get("version", 1)),
                int(fact.get("ordinal", 0)),
                created_at,
            )
            for fact in facts
            if fact.get("name") and fact.get("value") not in (None, "")
        ]
        if not rows:
            return
        self.conn.executemany(
            """INSERT INTO fact
               (asset_id, name, value, unit, source, confidence, version, ordinal, created_at)
               VALUES (?,?,?,?,?,?,?,?,?)""",
            rows,
        )

    def facts_for(self, asset_id: str) -> list[dict]:
        rows = self.conn.execute(
            "SELECT name, value, unit, source, confidence, version, ordinal "
            "FROM fact WHERE asset_id=? ORDER BY ordinal, name",
            (asset_id,),
        ).fetchall()
        return [self._row_to_fact(row) for row in rows]

    def facts_for_many(self, asset_ids: list[str]) -> dict[str, list[dict]]:
        if not asset_ids:
            return {}
        placeholders = ",".join("?" * len(asset_ids))
        rows = self.conn.execute(
            "SELECT asset_id, name, value, unit, source, confidence, version, ordinal "
            f"FROM fact WHERE asset_id IN ({placeholders}) ORDER BY asset_id, ordinal, name",
            asset_ids,
        ).fetchall()
        grouped: dict[str, list[dict]] = {asset_id: [] for asset_id in asset_ids}
        for row in rows:
            grouped[row[0]].append(self._row_to_fact(row[1:]))
        return grouped

    def has_facts(self, asset_id: str) -> bool:
        row = self.conn.execute(
            "SELECT 1 FROM fact WHERE asset_id=? LIMIT 1", (asset_id,)
        ).fetchone()
        return row is not None

    def fact_count(self) -> int:
        return self.conn.execute("SELECT COUNT(*) FROM fact").fetchone()[0]

    @staticmethod
    def _row_to_fact(row: tuple) -> dict:
        name, value, unit, source, confidence, version, ordinal = row
        return {
            "name": name,
            "value": value,
            "unit": unit,
            "source": source,
            "confidence": confidence,
            "version": version,
            "ordinal": ordinal,
        }

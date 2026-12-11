"""SQLite connection helpers (WAL mode)."""
import os
import sqlite3
import threading


def open_db(path: str) -> sqlite3.Connection:
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    conn = sqlite3.connect(path, timeout=5.0, check_same_thread=False)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


class ThreadLocalDB:
    """One SQLite connection per thread.

    FastAPI runs synchronous endpoints on a worker threadpool. Sharing a single
    connection across those threads is unsafe: interleaved ``execute``/``fetch``
    calls raise ``sqlite3.InterfaceError: bad parameter or other API misuse`` and
    can corrupt cursor state. Each thread therefore gets its own connection to
    the same WAL database, which SQLite serialises at the file level.
    """

    def __init__(self, path: str):
        self._path = path
        self._local = threading.local()

    @property
    def conn(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = open_db(self._path)
            self._local.conn = conn
        return conn

    def execute(self, *args, **kwargs):
        return self.conn.execute(*args, **kwargs)

    def executemany(self, *args, **kwargs):
        return self.conn.executemany(*args, **kwargs)

    def executescript(self, *args, **kwargs):
        return self.conn.executescript(*args, **kwargs)

    def commit(self) -> None:
        self.conn.commit()

    def rollback(self) -> None:
        self.conn.rollback()

    def close(self) -> None:
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            conn.close()
            self._local.conn = None


def apply_schema(conn, schema_sql: str) -> None:
    conn.executescript(schema_sql)
    conn.commit()

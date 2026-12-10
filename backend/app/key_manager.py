from __future__ import annotations

import base64
import os
import sqlite3
import time
from pathlib import Path
from typing import Any

from cryptography.fernet import Fernet
from dotenv import load_dotenv
from openai import OpenAI

load_dotenv()
DB_PATH = Path(os.getenv("DATABASE_PATH", "./data/imagine.sqlite3"))
MAX_KEYS = int(os.getenv("MAX_API_KEYS", "15"))
COOLDOWN_SECONDS = 90


def _fernet() -> Fernet:
    secret = os.getenv("APP_ENCRYPTION_KEY", "")
    if not secret:
        raise RuntimeError("APP_ENCRYPTION_KEY is missing. Configure it before adding API keys.")
    try:
        return Fernet(secret.encode())
    except Exception as exc:
        raise RuntimeError("APP_ENCRYPTION_KEY is invalid. Generate a Fernet key and restart.") from exc


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    return db


def initialize() -> None:
    with connect() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS api_keys (
            id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL,
            encrypted_key BLOB NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'untested', cooldown_until REAL NOT NULL DEFAULT 0,
            last_error TEXT, last_used REAL, created_at REAL NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS generations (
            id INTEGER PRIMARY KEY AUTOINCREMENT, prompt TEXT NOT NULL,
            model TEXT NOT NULL, image_path TEXT NOT NULL, key_label TEXT NOT NULL,
            created_at REAL NOT NULL
        )""")


def list_keys() -> list[dict[str, Any]]:
    with connect() as db:
        rows = db.execute("SELECT id,label,enabled,status,cooldown_until,last_error,last_used,created_at FROM api_keys ORDER BY id").fetchall()
    now = time.time()
    return [{**dict(row), "cooldown_remaining": max(0, int(row["cooldown_until"] - now))} for row in rows]


def add_key(label: str, api_key: str) -> int:
    api_key = api_key.strip()
    if not api_key.startswith("sk-"):
        raise ValueError("That does not look like an OpenAI API key.")
    with connect() as db:
        count = db.execute("SELECT COUNT(*) FROM api_keys").fetchone()[0]
        if count >= MAX_KEYS:
            raise ValueError(f"The configured limit is {MAX_KEYS} keys.")
        cur = db.execute("INSERT INTO api_keys(label,encrypted_key,created_at) VALUES(?,?,?)",
                         (label.strip() or f"OpenAI key {count + 1}", _fernet().encrypt(api_key.encode()), time.time()))
        return int(cur.lastrowid)


def update_key(key_id: int, **fields: Any) -> bool:
    allowed = {k: v for k, v in fields.items() if k in {"enabled", "label"} and v is not None}
    if not allowed:
        return False
    assignments = ",".join(f"{k}=?" for k in allowed)
    values = [int(v) if k == "enabled" else v for k, v in allowed.items()]
    with connect() as db:
        cur = db.execute(f"UPDATE api_keys SET {assignments} WHERE id=?", (*values, key_id))
        return cur.rowcount > 0


def delete_key(key_id: int) -> bool:
    with connect() as db:
        cur = db.execute("DELETE FROM api_keys WHERE id=?", (key_id,))
        return cur.rowcount > 0


def _record(key_id: int, status: str, error: str | None = None, cooldown: int = 0) -> None:
    with connect() as db:
        db.execute("UPDATE api_keys SET status=?,last_error=?,cooldown_until=?,last_used=? WHERE id=?",
                   (status, error, time.time() + cooldown if cooldown else 0, time.time(), key_id))


def generate_with_failover(prompt: str, model: str, size: str, quality: str, output_dir: Path) -> dict[str, Any]:
    now = time.time()
    with connect() as db:
        rows = db.execute("SELECT * FROM api_keys WHERE enabled=1 ORDER BY id").fetchall()
    eligible = [r for r in rows if r["cooldown_until"] <= now]
    if not eligible:
        if not rows:
            raise RuntimeError("No API keys configured. Add an OpenAI API key in Settings.")
        raise RuntimeError("All enabled API keys are cooling down. Please try again after their cooldowns expire.")

    failures: list[str] = []
    for row in eligible:
        key_id, label = row["id"], row["label"]
        try:
            secret = _fernet().decrypt(row["encrypted_key"]).decode()
            client = OpenAI(api_key=secret, timeout=180.0, max_retries=0)
            result = client.images.generate(model=model, prompt=prompt, size=size, quality=quality, output_format="png")
            image_b64 = result.data[0].b64_json
            if not image_b64:
                raise RuntimeError("The provider returned no image data.")
            output_dir.mkdir(parents=True, exist_ok=True)
            filename = f"image_{int(time.time() * 1000)}_{key_id}.png"
            (output_dir / filename).write_bytes(base64.b64decode(image_b64))
            _record(key_id, "working")
            with connect() as db:
                db.execute("INSERT INTO generations(prompt,model,image_path,key_label,created_at) VALUES(?,?,?,?,?)",
                           (prompt, model, filename, label, time.time()))
            return {"image": filename, "key_label": label, "model": model}
        except Exception as exc:
            code = getattr(exc, "status_code", None)
            message = str(exc)[:240]
            if code == 401:
                status, cooldown = "invalid", 0
            elif code == 429:
                status, cooldown = "rate_limited", COOLDOWN_SECONDS
            elif code is not None and code >= 500:
                status, cooldown = "temporary_error", 30
            elif code in (400, 403, 404, 422):
                raise RuntimeError(f"Image request rejected ({code}): {message}") from exc
            else:
                status, cooldown = "error", 30
            _record(key_id, status, message, cooldown)
            failures.append(f"{label}: {status}")

    raise RuntimeError("All eligible API keys failed: " + "; ".join(failures) +
                       ". Try again after the cooldown or check each project's billing and limits.")


def history(limit: int = 30) -> list[dict[str, Any]]:
    with connect() as db:
        rows = db.execute("SELECT id,prompt,model,image_path,key_label,created_at FROM generations ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    return [dict(row) for row in rows]

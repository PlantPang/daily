"""모든 출처가 함께 쓰는 공통 코드: HTTP 세션, 시간, 결과 저장."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)


def now_kst() -> datetime:
    return datetime.now(KST)


def http_get(url: str, timeout: int = 15) -> str:
    resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=timeout)
    resp.raise_for_status()
    resp.encoding = resp.encoding or "utf-8"
    return resp.text


def merge_snapshot(existing: dict | None, payload: dict) -> dict:
    """같은 날 이미 수집한 결과가 있으면 기존 기사는 그대로 두고, 처음 보는 기사(url 기준)만 뒤에 붙인다.

    각 기사에는 처음 수집된 시각(first_seen)을 남기고, 그날 수집한 시각들은 collections 에 쌓는다.
    화면에서는 first_seen 이 마지막 수집 시각과 같은 기사를 '새 기사'로 따로 보여준다.
    """
    now = payload["collected_at"]
    if not existing:
        items = [{**it, "first_seen": now} for it in payload["items"]]
        return {**payload, "collections": [now], "items": items}

    prev_at = existing["collected_at"]
    kept = [{**it, "first_seen": it.get("first_seen", prev_at)} for it in existing["items"]]
    seen = {it["url"] for it in kept}
    added = [{**it, "first_seen": now} for it in payload["items"] if it["url"] not in seen]
    collections = existing.get("collections") or [prev_at]
    return {**payload, "collections": [*collections, now], "items": kept + added}


def save_snapshot(source_key: str, payload: dict, when: datetime) -> Path:
    """data/<source_key>/<YYYY-MM-DD>.json 으로 저장한다. 같은 날 다시 돌리면 기존 기사에 새 기사를 더한다."""
    out_dir = DATA_DIR / source_key
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{when:%Y-%m-%d}.json"
    existing = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    merged = merge_snapshot(existing, payload)
    path.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
    return path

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


def save_snapshot(source_key: str, payload: dict, when: datetime) -> Path:
    """data/<source_key>/<YYYY-MM-DD>.json 으로 저장한다. 같은 날 다시 돌리면 덮어쓴다."""
    out_dir = DATA_DIR / source_key
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{when:%Y-%m-%d}.json"
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path

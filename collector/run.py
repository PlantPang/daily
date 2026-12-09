"""모든 출처를 수집해서 data/ 에 저장한다.

사용법 (프로젝트 루트에서):  .venv\\Scripts\\python -m collector.run
"""
from __future__ import annotations

import json
import sys
import traceback

from collector.common import now_kst, save_snapshot
from collector.sources import SOURCES


def main() -> int:
    when = now_kst()
    failures = []
    for src in SOURCES:
        try:
            items = src.collect()
            path = save_snapshot(
                src.KEY,
                {
                    "source": src.KEY,
                    "name": src.NAME,
                    "source_url": src.URL,
                    "collected_at": when.isoformat(timespec="seconds"),
                    "items": items,
                },
                when,
            )
            new_count = sum(1 for it in json.loads(path.read_text(encoding="utf-8"))["items"]
                            if it["first_seen"] == when.isoformat(timespec="seconds"))
            print(f"[ok] {src.KEY}: {len(items)}건 수집, 새 기사 {new_count}건 -> {path}")
        except Exception as exc:  # 한 출처가 실패해도 나머지는 계속
            failures.append((src.KEY, exc))
            print(f"[fail] {src.KEY}: {exc}", file=sys.stderr)
            traceback.print_exc()
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

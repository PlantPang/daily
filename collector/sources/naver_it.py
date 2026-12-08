"""네이버 뉴스 IT/과학 섹션의 '헤드라인 뉴스' 영역을 수집한다."""
from __future__ import annotations

from urllib.parse import urljoin

from bs4 import BeautifulSoup

from collector.common import http_get

KEY = "naver_it"
NAME = "네이버 IT/과학 헤드라인"
URL = "https://news.naver.com/section/105"


def _text(node) -> str:
    return node.get_text(" ", strip=True) if node else ""


def collect() -> list[dict]:
    soup = BeautifulSoup(http_get(URL), "html.parser")
    items = soup.select("li.sa_item._SECTION_HEADLINE")
    if not items:
        raise RuntimeError("헤드라인 영역을 찾지 못함 (페이지 구조 변경 가능성)")

    results = []
    for order, li in enumerate(items, start=1):
        link = li.select_one("a.sa_text_title")
        img = li.select_one(".sa_thumb img")
        cluster_link = li.select_one("a.sa_text_cluster")
        cluster_num = _text(li.select_one(".sa_text_cluster_num"))
        results.append(
            {
                "naver_order": order,
                "title": _text(li.select_one(".sa_text_strong")),
                "url": link["href"] if link else "",
                "press": _text(li.select_one(".sa_text_press")),
                "lede": _text(li.select_one(".sa_text_lede")),
                "thumb": (img.get("data-src") or img.get("src") or "") if img else "",
                "related_count": int(cluster_num) if cluster_num.isdigit() else 0,
                "related_url": urljoin(URL, cluster_link["href"]) if cluster_link else "",
            }
        )

    # 관련기사가 많은 순(=그날 화제성)으로 순위를 매긴다. 동률이면 네이버 노출 순서.
    results.sort(key=lambda r: (-r["related_count"], r["naver_order"]))
    for rank, r in enumerate(results, start=1):
        r["rank"] = rank
    return results

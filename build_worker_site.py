#!/usr/bin/env python3
"""Build the static assets + bundled data for the Cloudflare Worker version of PitTool.

Usage (from the pitpanda-local folder):
  python build_worker_site.py

Outputs:
  site/                  -> static frontend served by the Worker's ASSETS binding
                            (site/index.html + site/static/*, same layout as docs/ but WITHOUT
                            the GitHub Pages static-api shim, so the browser calls the Worker API)
  worker/data/prices.json    -> bundled price check / currency table / fixed NPC prices
  worker/data/enchants.json  -> bundled enchant guide (all 154 enchants + mechanics)

The GitHub Action runs this before `wrangler deploy`, so pushing to main updates the live Worker.
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
STATIC = BASE / "static"
SITE = BASE / "site"
WORKER_DATA = BASE / "worker" / "data"


def main() -> int:
    sys.path.insert(0, str(BASE))
    import server  # noqa: E402

    if SITE.exists():
        shutil.rmtree(SITE)
    (SITE / "static").mkdir(parents=True, exist_ok=True)
    for item in STATIC.iterdir():
        target = SITE / "static" / item.name
        if item.is_dir():
            shutil.copytree(item, target)
        else:
            shutil.copy2(item, target)
    shutil.copy2(STATIC / "index.html", SITE / "index.html")

    WORKER_DATA.mkdir(parents=True, exist_ok=True)
    (WORKER_DATA / "prices.json").write_text(
        json.dumps(server.api_prices_full(""), ensure_ascii=False), encoding="utf-8"
    )
    (WORKER_DATA / "enchants.json").write_text(
        json.dumps(server.api_enchants(), ensure_ascii=False), encoding="utf-8"
    )
    count = len(list(SITE.rglob("*")))
    print(f"Built site/ ({count} files) + worker/data/prices.json + worker/data/enchants.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

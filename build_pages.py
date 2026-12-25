#!/usr/bin/env python3
"""Build the static GitHub Pages version of PitTool into docs/.

Usage (from the pitpanda-local folder):
  python build_pages.py

It copies static/ -> docs/static/, bundles prices.json + enchants.json from server.py,
and writes docs/index.html with the static API shim (static-api.js) loaded before app.js.
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
STATIC = BASE / "static"
DOCS = BASE / "docs"


def main() -> int:
    sys.path.insert(0, str(BASE))
    import server  # noqa: E402

    if DOCS.exists():
        shutil.rmtree(DOCS)
    (DOCS / "static").mkdir(parents=True, exist_ok=True)

    # copy static assets (everything except the python-only bits)
    for item in STATIC.iterdir():
        target = DOCS / "static" / item.name
        if item.is_dir():
            shutil.copytree(item, target)
        else:
            shutil.copy2(item, target)

    # bundle JSON data from the server module
    (DOCS / "static" / "prices.json").write_text(
        json.dumps(server.api_prices_full(""), ensure_ascii=False), encoding="utf-8"
    )
    (DOCS / "static" / "enchants.json").write_text(
        json.dumps(server.api_enchants(), ensure_ascii=False), encoding="utf-8"
    )

    # index.html: static flag + static-api shim before app.js
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    html = html.replace(
        '<script src="static/app.js"></script>',
        '<script>window.PITTOOL_STATIC = true;</script>\n  <script src="static/static-api.js"></script>\n  <script src="static/app.js"></script>',
    )
    (DOCS / "index.html").write_text(html, encoding="utf-8")
    (DOCS / ".nojekyll").write_text("", encoding="utf-8")
    print(f"Built docs/ with {len(list((DOCS / 'static').rglob('*')))} static files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

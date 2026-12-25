---
title: PitTool
emoji: 🐼
colorFrom: green
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---

# PitTool — full Hypixel Pit tool (Hugging Face Spaces build)

> **Note (Dec 2026):** Hugging Face now requires a paid **PRO** plan for Docker/Gradio Spaces (only Static Spaces are free). For a free full-feature deploy use **Render** with the `render.yaml` in this repo — see README.md. This file is only needed if you have HF PRO.

This is the full PitTool Python server (same code as https://github.com/BountyHunterCrypto/PitTool) running as a Hugging Face Docker Space.

- Every feature works here: player lookup, inventories, item tracking/passports/enchant history, local-cache leaderboards, global search, similar items, skin history, price check, currency table, enchant guide, seed tools, offline slime finder.
- Add a Hypixel API key in Settings for live Hypixel data (optional — without it, data comes from PitPanda's public cache).
- Note: free Spaces sleep after 48 hours without visits (the first visit wakes it, ~10–30s) and their disk is ephemeral — the SQLite item-tracking database resets when the Space restarts/rebuilds.

#!/usr/bin/env python3
"""PitPanda Local - a self-contained remake of the PitPanda Hypixel Pit stats site.

Stdlib only. SQLite for persistent player data (like the original's MongoDB),
cached lookups, leaderboards, and mystic item search.

Run:
  python server.py                 # http://localhost:8777
  python server.py --demo          # seeds demo players so you can try it without an API key
  python server.py --port 9000
  python server.py test            # offline self-tests

Hypixel API key: paste it into Settings in the web UI, set HYPIXEL_API_KEY,
or put {"api_key": "..."} in data/config.json.
"""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import os
import random
import re
import sqlite3
import struct
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "pitpanda.db"
PITMASTER_PATH = DATA_DIR / "pitmaster.json"
CONFIG_PATH = DATA_DIR / "config.json"

USER_AGENT = "PitPandaLocal/1.0"
CACHE_TTL_MS = 10 * 60 * 1000
HYPIXEL_BASE = "https://api.hypixel.net"
PITPANDA_BASE = "https://pitpanda.rocks"
MOJANG_NAME_URL = "https://api.minecraftservices.com/minecraft/profile/lookup/name/"
MOJANG_FALLBACK_URL = "https://api.mojang.com/users/profiles/minecraft/"

PITPANDA_LB_STATS = {
    "kills", "deaths", "assists", "damageDealt", "damageReceived", "xp", "gold",
    "lifetimeGold", "playtime", "contracts", "gapples", "gheads", "soups", "tierThrees",
    "darkPants", "leftClicks", "chatMessages", "wheatFarmed", "fishedAnything",
    "blocksBroken", "blocksPlaced", "kingsQuests", "sewerTreasures", "nightQuests",
    "renown", "lifetimeRenown", "arrowShots", "arrowHits", "bountiesClaimed",
    "enderchestOpened", "diamondItemsPurchased", "fishingRodCasts", "vampireHealedHp",
    "obsidianBroken", "ingotsPickedUp", "lavaBuckets", "fishedFish", "jumpsIntoPit",
    "launcherLaunches", "hiddenJewelsTriggered", "ragePotatoesEaten",
}

_PP_CACHE: dict = {}
_PP_TTL_MS = 5 * 60 * 1000

DEMO_MODE = False

RANK_PREFIXES = {
    "NON": "\u00a77",
    "VIP": "\u00a7a[VIP]",
    "VIP_PLUS": "\u00a7a[VIP\u00a76+\u00a7a]",
    "MVP": "\u00a7b[MVP]",
    "MVP_PLUS": "\u00a7b[MVP\u00a7c+\u00a7b]",
    "SUPERSTAR": "\u00a76[\u00a7bMVP\u00a7c++\u00a76]",
    "HELPER": "\u00a79[HELPER]",
    "MODERATOR": "\u00a72[MOD]",
    "ADMIN": "\u00a7c[ADMIN]",
    "OWNER": "\u00a7c[OWNER]",
    "YOUTUBER": "\u00a7c[\u00a7fYOUTUBE\u00a7c]",
}

DEFAULT_ITEM_NAMES = {
    261: "Bow", 262: "Arrow", 264: "Diamond", 265: "Iron Ingot", 266: "Gold Ingot",
    267: "Iron Sword", 268: "Wooden Sword", 272: "Stone Sword", 276: "Diamond Sword",
    278: "Diamond Pickaxe", 279: "Diamond Axe", 283: "Gold Sword", 292: "Iron Hoe",
    298: "Leather Cap", 299: "Leather Tunic", 300: "Leather Pants", 301: "Leather Boots",
    302: "Chainmail Helmet", 303: "Chainmail Chestplate", 304: "Chainmail Leggings",
    305: "Chainmail Boots", 306: "Iron Helmet", 307: "Iron Chestplate", 308: "Iron Leggings",
    309: "Iron Boots", 310: "Diamond Helmet", 311: "Diamond Chestplate", 312: "Diamond Leggings",
    313: "Diamond Boots", 322: "Golden Apple", 344: "Spawn Egg", 346: "Fishing Rod",
    349: "Cooked Fish", 357: "Cookie", 364: "Steak", 368: "Ender Pearl", 373: "Potion",
    388: "Emerald", 397: "Player Head", 398: "Carrot on a Stick", 466: "Enchanted Golden Apple",
}

VANILLA_ENCHANTS = {
    16: "Sharpness", 17: "Smite", 18: "Bane of Arthropods", 19: "Knockback",
    20: "Fire Aspect", 21: "Looting", 32: "Efficiency", 33: "Silk Touch",
    34: "Unbreaking", 35: "Fortune", 48: "Power", 49: "Punch", 50: "Flame", 51: "Infinity",
}

LEADERBOARD_STATS = [
    "kills", "assists", "deaths", "kdr", "kadr", "highestStreak", "damageDealt",
    "damageReceived", "damageRatio", "xp", "gold", "lifetimeGold", "playtime",
    "contracts", "gapples", "gheads", "soups", "tierThrees", "darkPants", "leftClicks",
    "chatMessages", "wheatFarmed", "fishedAnything", "blocksBroken", "blocksPlaced",
    "kingsQuests", "sewerTreasures", "nightQuests", "renown", "lifetimeRenown",
    "arrowShots", "arrowHits", "swordHits", "bountiesClaimed", "joins",
    "enderchestOpened", "diamondItemsPurchased", "fishingRodCasts", "xpHourly",
    "goldHourly", "killsHourly", "killAssistHourly", "vampireHealedHp",
    "obsidianBroken", "ingotsPickedUp", "level", "prestige", "bounty",
]


# ---------------------------------------------------------------------------
# NBT parsing (for Hypixel inventory data: gzip-compressed Minecraft NBT)
# ---------------------------------------------------------------------------

class NBTError(Exception):
    pass


class _NBTReader:
    def __init__(self, data: bytes):
        self.data = data
        self.pos = 0

    def read(self, n: int) -> bytes:
        if n < 0 or self.pos + n > len(self.data):
            raise NBTError("truncated NBT data")
        out = self.data[self.pos:self.pos + n]
        self.pos += n
        return out

    def unpack(self, fmt: str):
        size = struct.calcsize(fmt)
        return struct.unpack(fmt, self.read(size))[0]


def _read_nbt_string(r: _NBTReader) -> str:
    n = r.unpack(">H")
    return r.read(n).decode("utf-8", errors="replace")


def _read_payload(r: _NBTReader, tag: int):
    if tag == 1:
        return r.unpack(">b")
    if tag == 2:
        return r.unpack(">h")
    if tag == 3:
        return r.unpack(">i")
    if tag == 4:
        return r.unpack(">q")
    if tag == 5:
        return r.unpack(">f")
    if tag == 6:
        return r.unpack(">d")
    if tag == 7:
        n = r.unpack(">i")
        return list(r.read(n))
    if tag == 8:
        return _read_nbt_string(r)
    if tag == 9:
        elem = r.unpack(">b")
        n = r.unpack(">i")
        if elem == 0 or n <= 0:
            return []
        return [_read_payload(r, elem) for _ in range(n)]
    if tag == 10:
        out = {}
        while True:
            t = r.unpack(">b")
            if t == 0:
                break
            name = _read_nbt_string(r)
            out[name] = _read_payload(r, t)
        return out
    if tag == 11:
        n = r.unpack(">i")
        if n <= 0:
            return []
        return list(struct.unpack(f">{n}i", r.read(4 * n)))
    if tag == 12:
        n = r.unpack(">i")
        if n <= 0:
            return []
        return list(struct.unpack(f">{n}q", r.read(8 * n)))
    raise NBTError(f"unknown NBT tag {tag}")


def parse_nbt(data: bytes):
    """Parse a root compound from big-endian Minecraft NBT bytes."""
    r = _NBTReader(data)
    tag = r.unpack(">b")
    if tag == 0:
        return {}
    if tag != 10:
        raise NBTError("NBT root is not a compound")
    _read_nbt_string(r)
    return _read_payload(r, 10)


def decode_inventory(raw) -> list:
    """Decode Hypixel inventory data (list of byte ints or base64 string) into NBT items."""
    if not raw:
        return []
    if isinstance(raw, dict):
        raw = raw.get("data")
    if not raw:
        return []
    if isinstance(raw, str):
        try:
            data = base64.b64decode(raw)
        except Exception:
            return []
    else:
        try:
            data = bytes(int(x) & 0xFF for x in raw)
        except Exception:
            return []
    payload = None
    for attempt in (lambda d: gzip.decompress(d), lambda d: zlib.decompress(d), lambda d: d):
        try:
            payload = attempt(data)
            break
        except Exception:
            continue
    if payload is None:
        return []
    try:
        root = parse_nbt(payload)
    except Exception:
        return []
    items = root.get("i") if isinstance(root, dict) else None
    return items if isinstance(items, list) else []


_MYSTIC_NAME_INDEX = None
ROMAN_TIER_VALUES = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5}


def _mystic_name_index() -> dict:
    """Map lowercase display names (e.g. 'mcswimmer', 'assassin') to mystic enchant keys."""
    global _MYSTIC_NAME_INDEX
    if _MYSTIC_NAME_INDEX is not None:
        return _MYSTIC_NAME_INDEX
    idx = {}
    try:
        pm = load_pitmaster()
        for key, info in (pm["Pit"].get("Mystics") or {}).items():
            name = strip_mc(info.get("Name") or "")
            name = name.replace("RARE!", "").replace("!", "").strip().lower()
            name = re.sub(r"\s+", " ", name)
            if name:
                idx[name] = key
    except Exception:
        pass
    _MYSTIC_NAME_INDEX = idx
    return idx


def parse_enchants_from_lore(lore) -> list:
    """Detect mystic enchants (key + tier) from item lore lines like '§9McSwimmer III'."""
    idx = _mystic_name_index()
    found = []
    seen = set()
    for line in lore or []:
        plain = strip_mc(line).strip()
        if not plain:
            continue
        m = re.match(r"^(.*?)\s+(III|II|IV|V|I)$", plain)
        if not m:
            continue
        name = m.group(1).replace("RARE!", "").replace("!", "").strip().lower()
        name = re.sub(r"\s+", " ", name)
        tier = ROMAN_TIER_VALUES.get(m.group(2))
        key = idx.get(name)
        if not key and " " in name:
            # e.g. "instaboom tnt" -> try "instaboom"
            words = name.split(" ")
            for cut in range(len(words) - 1, 0, -1):
                cand = " ".join(words[:cut])
                if cand in idx:
                    key = idx[cand]
                    break
        if key and tier and (key, tier) not in seen:
            seen.add((key, tier))
            found.append({"key": key, "tier": tier})
    return found


def nbt_item_to_dict(item, slot=None, location=None):
    """Convert a decoded NBT item compound into a plain JSON-friendly dict."""
    if not isinstance(item, dict):
        return None
    item_id = item.get("id")
    if not item_id:
        return None
    tag = item.get("tag") or {}
    display = tag.get("display") or {}
    name = display.get("Name")
    lore = display.get("Lore") or []
    if not isinstance(lore, list):
        lore = []
    lore = [str(x) for x in lore]
    extra = tag.get("ExtraAttributes") or {}
    enchants = []
    for e in extra.get("CustomEnchants") or []:
        if isinstance(e, dict) and e.get("Key") is not None:
            enchants.append({"key": str(e.get("Key")), "tier": e.get("Level")})
    if not enchants:
        enchants = parse_enchants_from_lore(lore)
    vanilla = []
    for e in tag.get("ench") or []:
        if isinstance(e, dict):
            nm = VANILLA_ENCHANTS.get(e.get("id"))
            if nm:
                vanilla.append(f"{nm} {roman_num(int(e.get('lvl') or 1))}")
    nonce = extra.get("Nonce")
    meta = item.get("Damage", 0)
    if not meta:
        color = display.get("color")
        if color:
            meta = str(color).upper()
    out = {
        "slot": slot,
        "location": location,
        "id": item_id,
        "count": item.get("Count", 1),
        "damage": meta,
        "name": str(name) if name else DEFAULT_ITEM_NAMES.get(item_id, f"Item {item_id}"),
        "lore": lore,
        "enchants": enchants,
        "vanilla_enchants": vanilla,
        "nonce": nonce,
    }
    haystack = out["name"] + " " + " ".join(lore)
    out["mystic"] = bool(enchants) or nonce is not None or "mystic" in haystack.lower()
    return out


def build_inventory(raw, location, shift_main=False, reverse=False, wrap=9):
    """Decode one inventory into a list of item dicts / None (slot preserved)."""
    nbt_items = decode_inventory(raw)
    if reverse:
        nbt_items = list(reversed(nbt_items))
    if shift_main and len(nbt_items) > 9:
        nbt_items = nbt_items[9:] + nbt_items[:9]
    out = []
    for idx, it in enumerate(nbt_items):
        out.append(nbt_item_to_dict(it, slot=idx, location=location))
    return out


# ---------------------------------------------------------------------------
# Pit stat processing
# ---------------------------------------------------------------------------

ROMAN_PAIRS = [
    (1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"),
    (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I"),
]


def roman_num(n: int) -> str:
    n = int(n or 0)
    if n <= 0:
        return ""
    out = []
    for val, sym in ROMAN_PAIRS:
        while n >= val:
            out.append(sym)
            n -= val
    return "".join(out)


def load_pitmaster() -> dict:
    with open(PITMASTER_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def calc_level(prestige: int, xp: int, prestiges: list, levels: list) -> dict:
    """Port of PitPanda's Pit.calcLevel."""
    prestige = max(0, min(int(prestige or 0), len(prestiges) - 1))
    multiplier = prestiges[prestige].get("Multiplier", 1)
    level = 0
    extra = 0
    nxt = 0
    xp = max(0, int(xp or 0))
    while xp > 0 and level < 120:
        level_xp = levels[min(level // 10, len(levels) - 1)]["Xp"] * multiplier
        if xp >= level_xp * 10:
            xp -= level_xp * 10
            level += 10
            if xp == 0 and level != 120:
                extra = levels[min(level // 10, len(levels) - 1)]["Xp"] * multiplier
        else:
            gain = int(xp // level_xp)
            level += gain
            xp -= gain * level_xp
            nxt = level_xp - xp
            extra = xp
            xp = 0
    return {"level": level, "extra": extra, "next": nxt}


def format_level(prestige: int, level: int, pitmaster: dict) -> str:
    levels = pitmaster["Pit"]["Levels"]
    prestiges = pitmaster["Pit"]["Prestiges"]
    lc = levels[min(level // 10, len(levels) - 1)]["ColorCode"]
    if prestige <= 0:
        return f"\u00a77[{lc}{level}\u00a77]"
    pc = prestiges[min(prestige, len(prestiges) - 1)]["ColorCode"]
    return f"{pc}[\u00a7e{roman_num(prestige)}{pc}-{lc}{level}\u00a7r{pc}]"


def compute_rank(player: dict) -> str:
    rank = player.get("newPackageRank") or player.get("packageRank") or "NON"
    if player.get("monthlyPackageRank") == "SUPERSTAR":
        rank = "SUPERSTAR"
    staff = player.get("rank")
    if staff and staff != "NORMAL":
        rank = staff
    return rank


def process_player(player: dict, status: dict | None, pitmaster: dict, now_ms: int | None = None) -> dict:
    """Turn a raw Hypixel player object into the data the frontend uses."""
    now_ms = now_ms or int(time.time() * 1000)
    levels = pitmaster["Pit"]["Levels"]
    prestiges = pitmaster["Pit"]["Prestiges"]
    pit = ((player.get("stats") or {}).get("Pit") or {})
    profile = pit.get("profile") or {}
    ptl = pit.get("pit_stats_ptl") or {}

    xp = profile.get("xp") or 0
    pres_raw = profile.get("prestiges") or []
    prestige = len(pres_raw) if isinstance(pres_raw, list) else 0
    prestige_idx = max(0, min(prestige, len(prestiges) - 1))
    prestige_xp = xp - (prestiges[prestige - 1]["SumXp"] if prestige > 0 and prestige - 1 < len(prestiges) else 0)
    prestige_xp = max(0, prestige_xp)
    lvl = calc_level(prestige, prestige_xp, prestiges, levels)

    prestige_gold = 0.0
    for i in range(prestige):
        prestige_gold += float(profile.get(f"cash_during_prestige_{i}") or 0)

    def n(key):
        try:
            return int(ptl.get(key) or 0)
        except Exception:
            return 0

    kills = n("kills")
    deaths = n("deaths")
    assists = n("assists")
    damage_dealt = n("damage_dealt")
    damage_received = n("damage_received")
    melee_dealt = n("melee_damage_dealt")
    melee_recv = n("melee_damage_received")
    bow_dealt = n("bow_damage_dealt")
    bow_recv = n("bow_damage_received")
    arrows_fired = n("arrows_fired")
    arrow_hits = n("arrow_hits")
    playtime = n("playtime_minutes")
    lifetime_gold = float(ptl.get("cash_earned") or 0)
    hours = max(playtime / 60.0, 1e-9)
    dark_pants = n("dark_pants_crated")
    renown = profile.get("renown") or 0

    stats = {
        "kills": kills,
        "assists": assists,
        "deaths": deaths,
        "kdr": round(kills / max(deaths, 1), 3),
        "kadr": round((kills + assists) / max(deaths, 1), 3),
        "damageDealt": damage_dealt,
        "damageReceived": damage_received,
        "damageRatio": round(damage_dealt / max(damage_received, 1), 3),
        "highestStreak": n("max_streak"),
        "xp": xp,
        "gold": round(float(profile.get("cash") or 0), 2),
        "lifetimeGold": round(lifetime_gold, 2),
        "playtime": playtime,
        "contracts": n("contracts_completed"),
        "contractsStarted": n("contracts_started"),
        "contractsRatio": round(n("contracts_completed") / max(n("contracts_started"), 1), 3),
        "gapples": n("gapple_eaten"),
        "gheads": n("ghead_eaten"),
        "lavaBuckets": n("lava_bucket_emptied"),
        "soups": n("soups_drank"),
        "tierOnes": n("enchanted_tier1"),
        "tierTwos": n("enchanted_tier2"),
        "tierThrees": n("enchanted_tier3"),
        "darkPants": dark_pants,
        "darkPantsT2": n("dark_pants_t2"),
        "leftClicks": n("left_clicks"),
        "chatMessages": n("chat_messages"),
        "wheatFarmed": n("wheat_farmed"),
        "fishedAnything": n("fished_anything"),
        "fishedFish": n("fishes_fished"),
        "blocksBroken": n("blocks_broken"),
        "blocksPlaced": n("blocks_placed"),
        "kingsQuests": n("king_quest_completion"),
        "sewerTreasures": n("sewer_treasures_found"),
        "nightQuests": n("night_quests_completed"),
        "renown": renown,
        "lifetimeRenown": renown + 2 * dark_pants,
        "arrowShots": arrows_fired,
        "arrowHits": arrow_hits,
        "bowAccuracy": round(arrow_hits / max(arrows_fired, 1), 3),
        "swordHits": n("sword_hits"),
        "meleeDamageDealt": melee_dealt,
        "meleeDamageReceived": melee_recv,
        "meleeDamageRatio": round(melee_dealt / max(melee_recv, 1), 3),
        "bowDamageDealt": bow_dealt,
        "bowDamageReceived": bow_recv,
        "bowDamageRatio": round(bow_dealt / max(bow_recv, 1), 3),
        "jumpsIntoPit": n("jumped_into_pit"),
        "launcherLaunches": n("launched_by_launchers"),
        "totalJumps": n("jumped_into_pit") + n("launched_by_launchers"),
        "joins": n("joins"),
        "enderchestOpened": n("enderchest_opened"),
        "diamondItemsPurchased": n("diamond_items_purchased"),
        "hiddenJewelsTriggered": n("hidden_jewel_triggers"),
        "fishingRodCasts": n("fishing_rod_launched"),
        "bountiesClaimed": n("bounties_of_500g_with_bh"),
        "ragePotatoesEaten": n("rage_potatoes_eaten"),
        "obsidianBroken": n("obsidian_broken"),
        "ingotsPickedUp": n("ingots_picked_up"),
        "ingotsGold": round(float(ptl.get("ingots_cash") or 0), 2),
        "vampireHealedHp": n("vampire_healed_hp"),
        "genesisPoints": profile.get("genesis_points") or 0,
        "xpHourly": round(xp / hours, 1),
        "goldHourly": round(lifetime_gold / hours, 1),
        "killsHourly": round(kills / hours, 1),
        "killAssistHourly": round((kills + assists) / hours, 1),
    }

    bounty = 0
    for b in profile.get("bounties") or []:
        if isinstance(b, dict):
            try:
                bounty += int(b.get("amount") or 0)
            except Exception:
                pass

    inventories = {
        "main": build_inventory(profile.get("inv_contents"), "main", shift_main=True),
        "armor": build_inventory(profile.get("inv_armor"), "armor", reverse=True),
        "enderchest": build_inventory(profile.get("inv_enderchest"), "enderchest"),
        "stash": build_inventory(profile.get("item_stash"), "stash"),
        "well": build_inventory(profile.get("mystic_well_item"), "well")
        + build_inventory(profile.get("mystic_well_pants"), "well"),
    }
    mystics = []
    for loc, items in inventories.items():
        for it in items:
            if it and it.get("mystic"):
                mystics.append(it)

    rank = compute_rank(player)
    name = player.get("displayname") or player.get("playername") or "Unknown"
    prefix = player.get("prefix") or RANK_PREFIXES.get(rank, "\u00a77")
    session = (status or {}).get("session") or {}

    # --- loadout: selected perks, killstreaks, renown unlocks, prestige history ---
    perk_defs = pitmaster["Pit"].get("Perks") or {}
    killstreak_defs = pitmaster["Pit"].get("Killstreaks") or {}
    upgrade_defs = pitmaster["Pit"].get("Upgrades") or {}
    renown_defs = pitmaster["Pit"].get("RenownUpgrades") or {}
    renown_raw = [u for u in (profile.get("renown_unlocks") or []) if isinstance(u, dict)]
    renown_keys = {u.get("key") for u in renown_raw}

    def unlock_info(key):
        info = upgrade_defs.get(key) or perk_defs.get(key) or killstreak_defs.get(key) or renown_defs.get(key)
        return info.get("Name") if info else str(key or "").replace("_", " ").title()

    def unlock_list(raw_list):
        out = []
        for u in raw_list or []:
            if not isinstance(u, dict):
                continue
            key = u.get("key")
            if key == "unlock_golden_pickaxe":
                continue
            out.append({
                "key": key,
                "name": unlock_info(key),
                "tier": u.get("tier"),
                "acquireDate": u.get("acquireDate"),
            })
        return out

    perk_slots = 4 if "extra_perk_slot" in renown_keys else 3
    killstreak_slots = 4 if "extra_killstreak_slot" in renown_keys else 3
    perks = []
    for i in range(perk_slots):
        key = profile.get(f"selected_perk_{i}") or "none"
        info = perk_defs.get(key)
        perks.append({
            "key": key,
            "name": info.get("Name") if info else key.replace("_", " ").title(),
            "description": info.get("Description") if info else [],
        })
    killstreaks = []
    for i in range(killstreak_slots):
        key = profile.get(f"selected_killstreak_{i}") or ("overdrive" if i == 0 else "none")
        info = killstreak_defs.get(key)
        killstreaks.append({
            "key": key,
            "name": info.get("Name") if info else key.replace("_", " ").title(),
            "description": info.get("Description") if info else [],
            "interval": info.get("Interval") if info else None,
        })

    renown_unlocks = unlock_list(renown_raw)

    prestige_history = []
    pres_entries = pres_raw if isinstance(pres_raw, list) else []
    for i, pres in enumerate(pres_entries):
        if not isinstance(pres, dict):
            continue
        idx = pres.get("index", i + 1)
        prestige_history.append({
            "prestige": idx,
            "timestamp": pres.get("timestamp"),
            "gold": round(float(profile.get(f"cash_during_prestige_{idx}") or 0), 2),
            "unlocks": unlock_list(profile.get(f"unlocks_{idx}")),
        })
    if pres_entries and not any(p.get("prestige") == 0 for p in prestige_history):
        # unlocks earned during the first (prestige 0) run
        first = {
            "prestige": 0,
            "timestamp": None,
            "gold": round(float(profile.get("cash_during_prestige_0") or 0), 2),
            "unlocks": unlock_list(profile.get("unlocks")),
        }
        if first["unlocks"]:
            prestige_history.insert(0, first)

    bounty_list = []
    for b in profile.get("bounties") or []:
        if isinstance(b, dict):
            try:
                bounty_list.append({"amount": int(b.get("amount") or 0)})
            except Exception:
                pass

    return {
        "uuid": dash_uuid(player.get("uuid") or ""),
        "name": name,
        "rank": rank,
        "prefix": prefix,
        "formattedName": prefix + (" " if rank != "NON" else "") + name,
        "level": lvl["level"],
        "prestige": prestige,
        "formattedLevel": format_level(prestige, lvl["level"], pitmaster),
        "xp": xp,
        "prestigeXp": prestige_xp,
        "xpProgress": {
            "value": prestige_xp,
            "max": prestiges[prestige_idx]["TotalXp"],
        },
        "goldProgress": {
            "value": round(prestige_gold, 2),
            "max": prestiges[prestige_idx]["GoldReq"],
        },
        "gold": stats["gold"],
        "playtime": playtime,
        "bounty": bounty,
        "renown": renown,
        "online": bool(session.get("online")),
        "gameType": session.get("gameType"),
        "firstLogin": player.get("firstLogin"),
        "lastLogin": player.get("lastLogin"),
        "lastLogout": player.get("lastLogout"),
        "lastSave": profile.get("last_save"),
        "achievements": {
            "points": player.get("achievementPoints"),
            "oneTime": [str(x) for x in (player.get("achievementsOneTime") or []) if x],
            "tiered": player.get("achievements") if isinstance(player.get("achievements"), dict) else {},
            "tracking": [str(x) for x in (player.get("achievementTracking") or []) if x],
            "source": "hypixel",
        },
        "discord": ((player.get("socialMedia") or {}).get("links") or {}).get("DISCORD"),
        "stats": stats,
        "inventories": inventories,
        "mystics": mystics,
        "perks": perks,
        "killstreaks": killstreaks,
        "renownUnlocks": renown_unlocks,
        "prestigeHistory": prestige_history,
        "bounties": bounty_list,
        "upgrades": [],
        "flag": None,
        "source": "hypixel",
        "sources": ["hypixel", "mojang"],
        "updatedAt": now_ms,
    }


# ---------------------------------------------------------------------------
# External lookups
# ---------------------------------------------------------------------------

def _http_json(url: str, headers: dict | None = None, timeout: int = 20):
    hdrs = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def dash_uuid(u: str) -> str:
    u = (u or "").replace("-", "").lower()
    if len(u) != 32:
        return u
    return f"{u[0:8]}-{u[8:12]}-{u[12:16]}-{u[16:20]}-{u[20:32]}"


def is_uuid(s: str) -> bool:
    c = (s or "").replace("-", "")
    return len(c) == 32 and all(ch in "0123456789abcdefABCDEF" for ch in c)


def resolve_uuid(ident: str) -> str:
    ident = (ident or "").strip()
    if is_uuid(ident):
        return dash_uuid(ident)
    errors = []
    for url in (MOJANG_NAME_URL + urllib.parse.quote(ident), MOJANG_FALLBACK_URL + urllib.parse.quote(ident)):
        try:
            data = _http_json(url, timeout=15)
            if data.get("id"):
                return dash_uuid(data["id"])
        except Exception as exc:
            errors.append(str(exc))
    raise LookupError(f"Could not find a Minecraft account named {ident!r}")


def hypixel_get(path: str, api_key: str) -> dict:
    req = urllib.request.Request(
        HYPIXEL_BASE + path,
        headers={"API-Key": api_key, "User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            cause = json.loads(body).get("cause") or body
        except Exception:
            cause = body
        if exc.code == 403:
            raise RuntimeError("Hypixel API rejected the key (403). Check that your API key is valid.")
        if exc.code == 429:
            raise RuntimeError("Hypixel API rate limit reached (429). Wait a moment and try again.")
        raise RuntimeError(f"Hypixel API error {exc.code}: {str(cause)[:200]}")


def get_api_key() -> str | None:
    try:
        if CONFIG_PATH.exists():
            cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if cfg.get("api_key"):
                return str(cfg["api_key"]).strip()
    except Exception:
        pass
    return (os.environ.get("HYPIXEL_API_KEY") or "").strip() or None


def save_api_key(key: str):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps({"api_key": key.strip()}, indent=2), encoding="utf-8")


# ---------------------------------------------------------------------------
# SQLite cache
# ---------------------------------------------------------------------------

def db_connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15)
    conn.row_factory = sqlite3.Row
    return conn


SCHEMA_SQL = """
            CREATE TABLE IF NOT EXISTS players (
                uuid TEXT PRIMARY KEY,
                name TEXT,
                name_lower TEXT,
                data TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                is_demo INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_players_name_lower ON players(name_lower);
            CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                uuid TEXT NOT NULL,
                player_name TEXT,
                location TEXT,
                item_id INTEGER,
                meta TEXT,
                name TEXT,
                lore TEXT,
                enchants TEXT,
                nonce TEXT,
                item_key TEXT,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_items_uuid ON items(uuid);
            CREATE TABLE IF NOT EXISTS snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                uuid TEXT NOT NULL,
                ts INTEGER NOT NULL,
                data TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_snapshots_uuid ON snapshots(uuid);
            CREATE TABLE IF NOT EXISTS quake_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                uuid TEXT NOT NULL,
                name TEXT,
                ts INTEGER NOT NULL,
                data TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_quake_snapshots_uuid ON quake_snapshots(uuid);
            CREATE INDEX IF NOT EXISTS idx_quake_snapshots_ts ON quake_snapshots(ts);
            CREATE TABLE IF NOT EXISTS game_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                game TEXT NOT NULL,
                uuid TEXT NOT NULL,
                name TEXT,
                ts INTEGER NOT NULL,
                data TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_game_snapshots_game_uuid ON game_snapshots(game, uuid);
            CREATE INDEX IF NOT EXISTS idx_game_snapshots_ts ON game_snapshots(ts);
            CREATE TABLE IF NOT EXISTS item_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nonce TEXT NOT NULL,
                ts INTEGER NOT NULL,
                last_seen_ts INTEGER,
                event TEXT NOT NULL,
                uuid TEXT,
                player_name TEXT,
                prev_uuid TEXT,
                prev_player_name TEXT,
                state TEXT,
                prev_state TEXT,
                state_hash TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_item_events_nonce ON item_events(nonce);
            CREATE INDEX IF NOT EXISTS idx_item_events_uuid ON item_events(uuid);
            CREATE INDEX IF NOT EXISTS idx_item_events_ts ON item_events(ts);
            CREATE TABLE IF NOT EXISTS presence_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                uuid TEXT NOT NULL,
                start_ts INTEGER NOT NULL,
                end_ts INTEGER,
                last_seen_ts INTEGER,
                source TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_presence_sessions_uuid ON presence_sessions(uuid);
            CREATE TABLE IF NOT EXISTS presence_state (
                uuid TEXT PRIMARY KEY,
                online INTEGER NOT NULL DEFAULT 0,
                last_checked INTEGER,
                last_online_ts INTEGER,
                last_logout_ts INTEGER
            );
            CREATE TABLE IF NOT EXISTS skin_history (
                uuid TEXT NOT NULL,
                hash TEXT NOT NULL,
                texture_id TEXT,
                model TEXT,
                first_seen INTEGER,
                last_seen INTEGER,
                changed_at INTEGER,
                sources TEXT,
                PRIMARY KEY (uuid, hash)
            );
            CREATE TABLE IF NOT EXISTS name_history (
                uuid TEXT NOT NULL,
                name TEXT NOT NULL,
                changed_at INTEGER,
                sources TEXT,
                PRIMARY KEY (uuid, name)
            );
            CREATE TABLE IF NOT EXISTS known_names (
                uuid TEXT PRIMARY KEY,
                name TEXT,
                updated_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS lb_cache (
                key TEXT PRIMARY KEY,
                ts INTEGER NOT NULL,
                data TEXT NOT NULL
            );
"""


def db_init():
    with db_connect() as conn:
        conn.executescript(SCHEMA_SQL)
        # migrations for databases created by older versions
        cols = [r["name"] for r in conn.execute("PRAGMA table_info(items)").fetchall()]
        if "meta" not in cols:
            conn.execute("ALTER TABLE items ADD COLUMN meta TEXT")
        if "item_key" not in cols:
            conn.execute("ALTER TABLE items ADD COLUMN item_key TEXT")
        conn.execute("UPDATE items SET item_key = nonce WHERE item_key IS NULL AND nonce IS NOT NULL")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_items_key ON items(item_key)")
        conn.commit()


def _all_inventory_items(data: dict) -> list:
    out = []
    for items in (data.get("inventories") or {}).values():
        for it in items or []:
            if it:
                out.append(it)
    if not out:
        for it in data.get("mystics") or []:
            if it:
                out.append(it)
    return out


def item_key_for(it: dict) -> str:
    """Unique key: the nonce for mystic items, or a type key for regular items."""
    nonce = it.get("nonce")
    if nonce is not None and str(nonce) != "":
        return str(nonce)
    name = strip_mc(it.get("name") or "").strip().lower()
    meta = it.get("damage")
    if meta is None:
        meta = it.get("meta")
    if meta is None:
        meta = 0
    item_id = it.get("id")
    if item_id is None:
        item_id = it.get("itemId")
    return f"p:{item_id}:{meta}:{name}"


def save_player(conn, data: dict, is_demo: bool = False):
    now = int(data.get("updatedAt") or time.time() * 1000)
    conn.execute(
        """INSERT INTO players (uuid, name, name_lower, data, updated_at, is_demo)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET
             name=excluded.name, name_lower=excluded.name_lower, data=excluded.data,
             updated_at=excluded.updated_at, is_demo=excluded.is_demo""",
        (data["uuid"], data["name"], data["name"].lower(), json.dumps(data, ensure_ascii=False), now, 1 if is_demo else 0),
    )
    conn.execute("DELETE FROM items WHERE uuid = ?", (data["uuid"],))
    seen = set()
    for it in _all_inventory_items(data):
        key = item_key_for(it)
        if key in seen:
            continue
        seen.add(key)
        conn.execute(
            """INSERT INTO items (uuid, player_name, location, item_id, meta, name, lore, enchants, nonce, item_key, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                data["uuid"], data["name"], it.get("location"), it.get("id"),
                str(it.get("damage")) if it.get("damage") is not None else None, it.get("name"),
                "\n".join(it.get("lore") or []),
                json.dumps(it.get("enchants") or [], ensure_ascii=False),
                str(it.get("nonce")) if it.get("nonce") is not None else None, key, now,
            ),
        )
    log_item_events(conn, data)


def item_state(it: dict) -> dict:
    return {
        "name": it.get("name"),
        "lore": list(it.get("lore") or []),
        "enchants": list(it.get("enchants") or []),
        "itemId": it.get("id") if it.get("id") is not None else it.get("itemId"),
        "location": it.get("location"),
        "nonce": str(it.get("nonce")) if it.get("nonce") is not None else None,
    }


def item_state_hash(it: dict) -> str:
    payload = {
        "name": it.get("name"),
        "lore": it.get("lore") or [],
        "enchants": it.get("enchants") or [],
        "id": it.get("id") if it.get("id") is not None else it.get("itemId"),
        "count": it.get("count") or 1,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:16]


def log_item_events(conn, data: dict):
    """Record history for every item: mystics per nonce (ownership + changes), regular items per player."""
    now = int(data.get("updatedAt") or time.time() * 1000)
    uuid = data.get("uuid")
    name = data.get("name")
    seen = set()
    for it in _all_inventory_items(data):
        key = item_key_for(it)
        if key in seen:
            continue
        seen.add(key)
        plain = key.startswith("p:")
        state = item_state(it)
        shash = item_state_hash(it)
        state_json = json.dumps(state, ensure_ascii=False)
        if plain:
            prev = conn.execute(
                "SELECT * FROM item_events WHERE nonce = ? AND uuid = ? ORDER BY id DESC LIMIT 1", (key, uuid)
            ).fetchone()
            if prev is None:
                conn.execute(
                    """INSERT INTO item_events (nonce, ts, last_seen_ts, event, uuid, player_name, prev_uuid, prev_player_name, state, prev_state, state_hash)
                       VALUES (?, ?, ?, 'first_seen', ?, ?, NULL, NULL, ?, NULL, ?)""",
                    (key, now, now, uuid, name, state_json, shash),
                )
            elif prev["state_hash"] != shash:
                conn.execute(
                    """INSERT INTO item_events (nonce, ts, last_seen_ts, event, uuid, player_name, prev_uuid, prev_player_name, state, prev_state, state_hash)
                       VALUES (?, ?, ?, 'state_change', ?, ?, ?, ?, ?, ?, ?)""",
                    (key, now, now, uuid, name, prev["uuid"], prev["player_name"], state_json, prev["state"], shash),
                )
            else:
                conn.execute("UPDATE item_events SET last_seen_ts = ? WHERE id = ?", (now, prev["id"]))
                continue
        else:
            prev = conn.execute(
                "SELECT * FROM item_events WHERE nonce = ? ORDER BY id DESC LIMIT 1", (key,)
            ).fetchone()
            if prev is None:
                conn.execute(
                    """INSERT INTO item_events (nonce, ts, last_seen_ts, event, uuid, player_name, prev_uuid, prev_player_name, state, prev_state, state_hash)
                       VALUES (?, ?, ?, 'first_seen', ?, ?, NULL, NULL, ?, NULL, ?)""",
                    (key, now, now, uuid, name, state_json, shash),
                )
            elif prev["uuid"] != uuid:
                conn.execute(
                    """INSERT INTO item_events (nonce, ts, last_seen_ts, event, uuid, player_name, prev_uuid, prev_player_name, state, prev_state, state_hash)
                       VALUES (?, ?, ?, 'owner_change', ?, ?, ?, ?, ?, ?, ?)""",
                    (key, now, now, uuid, name, prev["uuid"], prev["player_name"], state_json, prev["state"], shash),
                )
            elif prev["state_hash"] != shash:
                conn.execute(
                    """INSERT INTO item_events (nonce, ts, last_seen_ts, event, uuid, player_name, prev_uuid, prev_player_name, state, prev_state, state_hash)
                       VALUES (?, ?, ?, 'state_change', ?, ?, ?, ?, ?, ?, ?)""",
                    (key, now, now, uuid, name, prev["uuid"], prev["player_name"], state_json, prev["state"], shash),
                )
            else:
                conn.execute("UPDATE item_events SET last_seen_ts = ? WHERE id = ?", (now, prev["id"]))
                continue
        conn.execute(
            """DELETE FROM item_events WHERE nonce = ? AND id NOT IN (
                   SELECT id FROM item_events WHERE nonce = ? ORDER BY id DESC LIMIT 100)""",
            (key, key),
        )


def player_item_history(conn, data: dict) -> dict:
    """Summarise tracked history for every item currently held by this player."""
    out = {}
    seen = set()
    for it in _all_inventory_items(data):
        key = item_key_for(it)
        if key in seen:
            continue
        seen.add(key)
        rows = conn.execute(
            "SELECT event, uuid, player_name, ts, last_seen_ts FROM item_events WHERE nonce = ? ORDER BY id ASC",
            (key,),
        ).fetchall()
        owners = []
        owner_map = {}
        latest_uuid = rows[-1]["uuid"] if rows else None
        for r in rows:
            u = r["uuid"]
            if u not in owner_map:
                owner_map[u] = {"uuid": u, "name": r["player_name"], "firstSeen": r["ts"],
                                "lastSeen": r["last_seen_ts"] or r["ts"], "events": 0}
                owners.append(owner_map[u])
            o = owner_map[u]
            o["events"] += 1
            o["lastSeen"] = max(o["lastSeen"], r["last_seen_ts"] or r["ts"])
            o["name"] = r["player_name"] or o["name"]
        for o in owners:
            o["current"] = (o["uuid"] == latest_uuid)
        out[key] = {
            "plain": key.startswith("p:"),
            "firstSeen": rows[0]["ts"] if rows else None,
            "lastSeen": max((r["last_seen_ts"] or r["ts"]) for r in rows) if rows else None,
            "owners": owners,
            "ownerHistory": owners,
            "ownersCount": len(owners),
            "events": len(rows),
            "traded": any(r["event"] == "owner_change" for r in rows),
            "changed": any(r["event"] == "state_change" for r in rows),
            "previousOwners": [o for o in owners if o["uuid"] != data.get("uuid")],
        }
    return out


SNAPSHOT_KEYS = [
    "kills", "deaths", "assists", "xp", "gold", "lifetimeGold", "playtime",
    "highestStreak", "damageDealt", "renown", "tierThrees", "bounty",
]


def make_snapshot(data: dict, ts: int, factor: float = 1.0) -> dict:
    st = data.get("stats") or {}
    snap = {"ts": ts}
    for k in SNAPSHOT_KEYS:
        v = data.get("bounty") if k == "bounty" else st.get(k)
        try:
            snap[k] = round(float(v or 0) * factor, 2)
        except Exception:
            snap[k] = 0
    snap["level"] = data.get("level")
    snap["prestige"] = data.get("prestige")
    return snap


def save_snapshot(conn, data: dict, ts: int | None = None):
    ts = ts or int(time.time() * 1000)
    snap = make_snapshot(data, ts)
    conn.execute(
        "INSERT INTO snapshots (uuid, ts, data) VALUES (?, ?, ?)",
        (data["uuid"], ts, json.dumps(snap)),
    )
    conn.execute(
        """DELETE FROM snapshots WHERE uuid = ? AND id NOT IN (
               SELECT id FROM snapshots WHERE uuid = ? ORDER BY ts DESC, id DESC LIMIT 60)""",
        (data["uuid"], data["uuid"]),
    )


def get_history(conn, uuid: str) -> list[dict]:
    out = []
    for r in conn.execute("SELECT data FROM snapshots WHERE uuid = ? ORDER BY ts ASC, id ASC", (uuid,)):
        try:
            out.append(json.loads(r["data"]))
        except Exception:
            pass
    return out


# ---------------------------------------------------------------------------
# Quakecraft (Hypixel game QUAKECRAFT -> stats.Quake): every stat + snapshots
# ---------------------------------------------------------------------------

def quake_numeric_stats(stats: dict) -> dict:
    """Only numeric fields (booleans are not stats we can take deltas of)."""
    out = {}
    for k, v in (stats or {}).items():
        if isinstance(v, bool):
            continue
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            out[k] = v
    return out


def make_quake_snapshot(stats: dict, ts: int) -> dict:
    return {"ts": ts, "stats": quake_numeric_stats(stats)}


def save_quake_snapshot(conn, uuid: str, name: str, stats: dict, ts: int | None = None):
    ts = ts or int(time.time() * 1000)
    snap = make_quake_snapshot(stats, ts)
    conn.execute(
        "INSERT INTO quake_snapshots (uuid, name, ts, data) VALUES (?, ?, ?, ?)",
        (uuid, name or "", ts, json.dumps(snap, ensure_ascii=False)),
    )
    conn.execute(
        """DELETE FROM quake_snapshots WHERE uuid = ? AND id NOT IN (
               SELECT id FROM quake_snapshots WHERE uuid = ? ORDER BY ts DESC, id DESC LIMIT 120)""",
        (uuid, uuid),
    )


def get_quake_history(conn, uuid: str) -> list[dict]:
    out = []
    for r in conn.execute("SELECT data FROM quake_snapshots WHERE uuid = ? ORDER BY ts ASC, id ASC", (uuid,)):
        try:
            out.append(json.loads(r["data"]))
        except Exception:
            pass
    return out


def recent_quake_players(conn, limit: int = 12) -> list[dict]:
    rows = conn.execute(
        """SELECT q.uuid, q.name, q.ts FROM quake_snapshots q
           JOIN (SELECT uuid, MAX(ts) AS mts FROM quake_snapshots GROUP BY uuid) m
             ON q.uuid = m.uuid AND q.ts = m.mts
           GROUP BY q.uuid ORDER BY q.ts DESC LIMIT ?""",
        (max(1, min(50, int(limit))),),
    ).fetchall()
    return [{"uuid": r["uuid"], "name": r["name"] or "?", "ts": r["ts"]} for r in rows]


def fetch_quake_player(ident: str, api_key: str) -> dict:
    uuid = resolve_uuid(ident)
    player_resp = hypixel_get(f"/v2/player?uuid={urllib.parse.quote(uuid)}", api_key)
    if not player_resp.get("success"):
        raise RuntimeError(str(player_resp.get("cause") or "Hypixel API request failed."))
    player = player_resp.get("player")
    if not player:
        raise RuntimeError("Player not found on Hypixel.")
    try:
        status = hypixel_get(f"/v2/status?uuid={urllib.parse.quote(uuid)}", api_key)
    except Exception:
        status = None
    raw_stats = (player.get("stats") or {}).get("Quake")
    stats = raw_stats if isinstance(raw_stats, dict) else {}
    session = (status or {}).get("session") or {}
    now = int(time.time() * 1000)
    return {
        "uuid": dash_uuid(player.get("uuid")) if player.get("uuid") else uuid,
        "name": player.get("displayname") or ident,
        "displayname": player.get("displayname") or ident,
        "formattedName": player.get("displayname") or ident,
        "rank": player.get("newPackageRank") or player.get("packageRank") or player.get("rank") or "",
        "online": bool(session.get("online")),
        "gameType": session.get("gameType") or "",
        "lastLogin": player.get("lastLogin"),
        "lastLogout": player.get("lastLogout"),
        "mostRecentGameType": player.get("mostRecentGameType"),
        "networkExp": player.get("networkExp"),
        "achievementPoints": player.get("achievementPoints"),
        "karma": player.get("karma"),
        "stats": stats,
        "hasPlayed": bool(stats),
        "source": "hypixel",
        "sources": ["hypixel", "mojang"],
        "updatedAt": now,
    }


CRAFTY_BASE = "https://api.crafty.gg/api/v2"
CRAFTY_QUAKE_BOARDS = [
    {"id": "quake.kills", "label": "Kills"},
    {"id": "quake.wins", "label": "Wins"},
    {"id": "quake.headshots", "label": "Headshots"},
    {"id": "quake.killstreaks", "label": "Killstreaks"},
    {"id": "quake.highest_killstreak", "label": "Highest Killstreak"},
    {"id": "quake.godlikes", "label": "Godlikes"},
    {"id": "quake.coins", "label": "Coins"},
    {"id": "quake.deaths", "label": "Deaths"},
]


def crafty_get(path: str):
    return _http_json(CRAFTY_BASE + path, timeout=20)


def map_crafty_quake_stats(cs: dict) -> dict:
    """Crafty.gg /hypixel/games/quake -> Hypixel-like stats.Quake field names (keyless subset)."""
    out = {}
    if not isinstance(cs, dict):
        return out
    if cs.get("coins") is not None:
        out["coins"] = cs["coins"]
    for mode in cs.get("modes") or []:
        if not isinstance(mode, dict):
            continue
        mid = str(mode.get("id") or "")
        suffix = "" if mid == "solo" else ("_teams" if mid == "teams" else "_" + mid)
        for key in ("wins", "kills", "deaths", "headshots", "killstreaks", "kills_per_shot", "headshots_per_kill", "kd"):
            if mode.get(key) is not None:
                out[key + suffix] = mode[key]
    for key in ("godlikes", "dash_cooldown", "trigger_seconds", "highest_killstreak"):
        if cs.get(key) is not None:
            out[key] = cs[key]
    prefix = cs.get("prefix")
    if isinstance(prefix, dict):
        out["prefix"] = prefix
        text = "".join(str(r.get("text") or "") for r in (prefix.get("runs") or []) if isinstance(r, dict))
        if text:
            out["kill_prefix"] = text
    return out


def crafty_quake_rankings(uuid: str) -> list[dict]:
    """Player's global positions on Crafty's Quakecraft boards (best effort)."""
    try:
        resp = crafty_get("/players/" + urllib.parse.quote(uuid) + "/hypixel/leaderboards")
    except Exception:
        return []
    out = []
    for row in ((resp.get("data") or {}).get("boards") or []):
        if not isinstance(row, dict):
            continue
        board = row.get("board") or {}
        if board.get("scope") != "quake" or row.get("value") is None:
            continue
        out.append({
            "id": board.get("id"), "stat": board.get("stat"), "value": row.get("value"),
            "position": row.get("position"), "out_of": row.get("out_of"), "ahead": row.get("ahead"),
        })
    return out


def fetch_quake_crafty(ident: str) -> dict:
    """Keyless Quakecraft lookup through Crafty.gg's public API (same stats their site shows)."""
    ident = (ident or "").strip()
    if not ident:
        raise RuntimeError("Enter a player name or UUID.")
    try:
        prof = crafty_get("/players/" + urllib.parse.quote(ident))
    except urllib.error.HTTPError as exc:
        if exc.code in (400, 404):
            raise RuntimeError(f"Player {ident!r} was not found on Crafty.gg.")
        raise RuntimeError(f"Crafty.gg lookup failed (HTTP {exc.code}).")
    except Exception as exc:
        raise RuntimeError(f"Could not reach Crafty.gg: {exc}")
    pd = prof.get("data") if isinstance(prof, dict) else None
    if not isinstance(pd, dict) or not pd.get("uuid"):
        raise RuntimeError(f"Player {ident!r} was not found on Crafty.gg.")
    uuid = dash_uuid(str(pd["uuid"]))
    name = str(pd.get("username") or ident)
    try:
        game = crafty_get("/players/" + urllib.parse.quote(uuid) + "/hypixel/games/quake")
        gd = game.get("data") if isinstance(game, dict) and isinstance(game.get("data"), dict) else {}
    except Exception as exc:
        raise RuntimeError(f"Crafty.gg Quakecraft lookup failed: {exc}")
    cs = gd.get("stats") if isinstance(gd.get("stats"), dict) else {}
    stats = map_crafty_quake_stats(cs)
    try:
        hyp = crafty_get("/players/" + urllib.parse.quote(uuid) + "/hypixel")
        hd = hyp.get("data") if isinstance(hyp, dict) and isinstance(hyp.get("data"), dict) else {}
    except Exception:
        hd = {}
    rank = hd.get("rank") if isinstance(hd.get("rank"), dict) else {}
    rankings = crafty_quake_rankings(uuid)
    now = int(time.time() * 1000)
    return {
        "uuid": uuid, "name": name, "displayname": name, "formattedName": name,
        "rank": rank.get("label") or rank.get("id") or "",
        "online": False, "gameType": "", "lastLogin": None, "lastLogout": None,
        "mostRecentGameType": "QUAKECRAFT" if gd.get("played") else None,
        "networkExp": None, "achievementPoints": hd.get("achievement_points"), "karma": hd.get("karma"),
        "networkLevel": hd.get("network_level"), "firstLogin": hd.get("first_login"), "guild": hd.get("guild"),
        "stats": stats, "hasPlayed": bool(gd.get("played") or stats),
        "source": "crafty", "sources": ["crafty"],
        "partial": True, "rankings": rankings,
        "craftyUrl": "https://crafty.gg/@" + urllib.parse.quote(name) + "/hypixel?game=quake",
        "crafty": {"quake": cs, "fetchedAt": gd.get("fetched_at"), "cached": gd.get("cached")},
        "updatedAt": now,
    }


def api_quake_leaderboard(board: str = "quake.kills", page: int = 1) -> dict:
    """Quakecraft leaderboard from Crafty.gg (keyless): 8 boards, 50 players per page."""
    valid = {b["id"]: b["label"] for b in CRAFTY_QUAKE_BOARDS}
    board = board if board in valid else "quake.kills"
    try:
        page = max(1, min(500, int(page or 1)))
    except Exception:
        page = 1
    try:
        j = crafty_get("/hypixel/boards/" + urllib.parse.quote(board) + "?page=" + str(page))
    except Exception as exc:
        return {"success": False, "error": f"Crafty.gg leaderboard error: {exc}"}
    d = j.get("data") if isinstance(j, dict) and isinstance(j.get("data"), dict) else {}
    players = []
    for p in d.get("players") or []:
        if not isinstance(p, dict):
            continue
        guild = p.get("guild") if isinstance(p.get("guild"), dict) else {}
        rank = p.get("rank") if isinstance(p.get("rank"), dict) else {}
        players.append({
            "uuid": dash_uuid(str(p.get("uuid") or "")), "name": p.get("username") or "?",
            "position": p.get("position"), "value": p.get("value"),
            "rank": rank.get("label") or "", "guild": guild.get("name") or "",
            "networkLevel": p.get("network_level"),
        })
    return {
        "success": True, "board": board, "boardLabel": valid[board],
        "boards": CRAFTY_QUAKE_BOARDS, "page": d.get("page") or page,
        "total": d.get("total"), "players": players, "source": "crafty.gg",
    }


def api_quake(ident: str = "", refresh: bool = False) -> dict:
    """Quakecraft stats + tracked snapshot history.
    With a Hypixel API key: full raw stats.Quake. Without a key: keyless subset from Crafty.gg.
    Always attaches Crafty's global Quakecraft rankings when available."""
    ident = (ident or "").strip()
    now = int(time.time() * 1000)
    if not ident:
        with db_connect() as conn:
            recent = recent_quake_players(conn)
        return {
            "success": True, "recent": recent, "demo": DEMO_MODE,
            "demoPlayers": [p["name"] for p in demo_quake_players()] if DEMO_MODE else [],
            "boards": CRAFTY_QUAKE_BOARDS, "source": "crafty.gg",
        }
    if DEMO_MODE:
        demo = demo_quake_player(ident)
        if demo:
            with db_connect() as conn:
                if refresh:
                    save_quake_snapshot(conn, demo["uuid"], demo["name"], demo["stats"], now)
                    conn.commit()
                history = get_quake_history(conn, demo["uuid"])
            return {"success": True, "data": demo, "history": history}
        return {"success": False, "error": "Demo mode: Quakecraft demo players are " + ", ".join(p["name"] for p in demo_quake_players()) + "."}
    api_key = get_api_key()
    data = None
    errors = []
    if api_key:
        try:
            data = fetch_quake_player(ident, api_key)
            data["rankings"] = crafty_quake_rankings(data["uuid"])
            data["craftyUrl"] = "https://crafty.gg/@" + urllib.parse.quote(data["name"]) + "/hypixel?game=quake"
        except (RuntimeError, LookupError) as exc:
            errors.append(f"Hypixel: {exc}")
            data = None
    if data is None:
        try:
            data = fetch_quake_crafty(ident)
        except Exception as exc:
            errors.append(f"Crafty.gg: {exc}")
    if data is None:
        return {"success": False, "error": "; ".join(errors) or "Could not load Quakecraft stats."}
    with db_connect() as conn:
        save_quake_snapshot(conn, data["uuid"], data["name"], data["stats"], now)
        conn.commit()
        history = get_quake_history(conn, data["uuid"])
    return {"success": True, "data": data, "history": history, "keyless": data.get("source") == "crafty"}


# ---------------------------------------------------------------------------
# Generic Hypixel game tracker (keyless Crafty.gg public API, all games)
# ---------------------------------------------------------------------------

GAME_TYPE_MAP = {
    "bedwars": "Bedwars", "skywars": "SkyWars", "duels": "Duels", "murder_mystery": "MurderMystery",
    "build_battle": "BuildBattle", "uhc": "UHC", "speed_uhc": "SpeedUHC", "mega_walls": "Walls3",
    "blitz": "HungerGames", "tnt": "TNTGames", "cops_and_crims": "MCGO", "smash": "SuperSmash",
    "warlords": "Battleground", "wool": "WoolGames", "pit": "Pit", "arcade": "Arcade",
    "arena": "Arena", "paintball": "Paintball", "quake": "Quake", "tkr": "GingerBread",
    "vampirez": "VampireZ", "walls": "Walls", "crazy_walls": "TrueCombat", "skyclash": "SkyClash",
    "network": None,
}
GAME_DEFAULT_BOARDS = {
    "bedwars": "bedwars.star", "skywars": "skywars.level", "duels": "duels.wins",
    "murder_mystery": "murder_mystery.wins", "build_battle": "build_battle.score", "uhc": "uhc.score",
    "speed_uhc": "speed_uhc.score", "mega_walls": "mega_walls.wins", "blitz": "blitz.kills",
    "tnt": "tnt.wins", "cops_and_crims": "cops_and_crims.score", "smash": "smash.level",
    "warlords": "warlords.wins", "wool": "wool.level", "pit": "pit.prestige", "arcade": "arcade.wins",
    "arena": "arena.wins", "paintball": "paintball.kills", "quake": "quake.kills",
    "tkr": "tkr.gold_trophies", "vampirez": "vampirez.wins", "walls": "walls.wins",
    "crazy_walls": "crazy_walls.wins", "skyclash": "skyclash.wins", "network": "network.network_level",
}
_CRAFTY_CACHE = {}
_CRAFTY_SCOPES_CACHE = {"ts": 0, "data": None}


def crafty_get_cached(path: str, ttl_ms: int = 300_000):
    now = int(time.time() * 1000)
    hit = _CRAFTY_CACHE.get(path)
    if hit and now - hit[0] < ttl_ms:
        return hit[1]
    try:
        data = crafty_get(path)
    except urllib.error.HTTPError as exc:
        if hit:
            return hit[1]
        if exc.code == 429:
            raise RuntimeError("Crafty.gg rate limit reached (429) — wait a minute and try again.")
        raise
    except Exception:
        if hit:
            return hit[1]
        raise
    _CRAFTY_CACHE[path] = (now, data)
    if len(_CRAFTY_CACHE) > 300:
        oldest = sorted(_CRAFTY_CACHE.items(), key=lambda kv: kv[1][0])[:50]
        for k, _v in oldest:
            _CRAFTY_CACHE.pop(k, None)
    return data


def flatten_game_stats(obj, prefix: str = "", out: dict | None = None, depth: int = 0) -> dict:
    """Flatten a Crafty/Hypixel game stats object into numeric dotted paths for tracking."""
    if out is None:
        out = {}
    if depth > 7:
        return out
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = f"{prefix}.{k}" if prefix else str(k)
            if isinstance(v, bool) or v is None:
                continue
            if isinstance(v, (int, float)):
                out[key] = v
            elif isinstance(v, dict):
                flatten_game_stats(v, key, out, depth + 1)
            elif isinstance(v, list):
                if not v:
                    continue
                if all(isinstance(x, dict) for x in v):
                    for i, item in enumerate(v):
                        ident = item.get("id")
                        sub = str(ident) if ident is not None else str(i)
                        if ident is not None and set(item.keys()) <= {"id", "value"}:
                            val = item.get("value")
                            if isinstance(val, (int, float)) and not isinstance(val, bool):
                                out[f"{key}.{sub}"] = val
                        else:
                            inner = {k2: v2 for k2, v2 in item.items() if k2 != "id"}
                            flatten_game_stats(inner, f"{key}.{sub}", out, depth + 1)
                else:
                    for i, item in enumerate(v):
                        if isinstance(item, (int, float)) and not isinstance(item, bool):
                            out[f"{key}.{i}"] = item
    return out


def get_crafty_scopes() -> list[dict]:
    now = int(time.time() * 1000)
    if _CRAFTY_SCOPES_CACHE["data"] and now - _CRAFTY_SCOPES_CACHE["ts"] < 6 * 3600 * 1000:
        return _CRAFTY_SCOPES_CACHE["data"]
    try:
        j = crafty_get_cached("/hypixel/boards", 6 * 3600 * 1000)
        scopes = ((j or {}).get("data") or {}).get("scopes") or []
        if scopes:
            _CRAFTY_SCOPES_CACHE.update({"ts": now, "data": scopes})
            return scopes
    except Exception:
        pass
    fallback = []
    for slug, default in GAME_DEFAULT_BOARDS.items():
        stat = default.split(".", 1)[1] if "." in default else default
        fallback.append({"scope": slug, "default_board": default, "boards": [{"id": default, "scope": slug, "stat": stat, "kind": "count", "source": "crafty", "has_value": True}]})
    return fallback


def api_games() -> dict:
    scopes = get_crafty_scopes()
    out = []
    seen = set()
    for s in scopes:
        slug = s.get("scope")
        if slug not in GAME_DEFAULT_BOARDS:
            continue
        boards = []
        for b in s.get("boards") or []:
            if not b.get("has_value"):
                continue
            boards.append({
                "id": b.get("id"), "stat": b.get("stat"), "kind": b.get("kind"),
                "source": b.get("source"), "hypixelTitle": b.get("hypixel_title"), "hasValue": True,
            })
        if not boards:
            d = GAME_DEFAULT_BOARDS[slug]
            boards = [{"id": d, "stat": d.split(".", 1)[1], "kind": "count", "source": "crafty", "hypixelTitle": None, "hasValue": True}]
        default_board = s.get("default_board") if any(b["id"] == s.get("default_board") for b in boards) else boards[0]["id"]
        out.append({"slug": slug, "scope": slug, "defaultBoard": default_board, "boards": boards})
        seen.add(slug)
    for slug, default in GAME_DEFAULT_BOARDS.items():
        if slug in seen:
            continue
        stat = default.split(".", 1)[1]
        out.append({"slug": slug, "scope": slug, "defaultBoard": default, "boards": [{"id": default, "stat": stat, "kind": "count", "source": "crafty", "hypixelTitle": None, "hasValue": True}]})
    return {"success": True, "games": out, "source": "crafty.gg"}


def save_game_snapshot(conn, game: str, uuid: str, name: str, stats: dict, ts: int | None = None):
    ts = ts or int(time.time() * 1000)
    flat = flatten_game_stats(stats)
    conn.execute(
        "INSERT INTO game_snapshots (game, uuid, name, ts, data) VALUES (?, ?, ?, ?, ?)",
        (game, uuid, name or "", ts, json.dumps({"ts": ts, "stats": flat}, ensure_ascii=False)),
    )
    conn.execute(
        """DELETE FROM game_snapshots WHERE game = ? AND uuid = ? AND id NOT IN (
               SELECT id FROM game_snapshots WHERE game = ? AND uuid = ? ORDER BY ts DESC, id DESC LIMIT 120)""",
        (game, uuid, game, uuid),
    )


def get_game_history(conn, game: str, uuid: str) -> list[dict]:
    out = []
    for r in conn.execute("SELECT data FROM game_snapshots WHERE game = ? AND uuid = ? ORDER BY ts ASC, id ASC", (game, uuid)):
        try:
            out.append(json.loads(r["data"]))
        except Exception:
            pass
    return out


def recent_game_players(conn, game: str, limit: int = 12) -> list[dict]:
    rows = conn.execute(
        """SELECT g.uuid, g.name, g.ts FROM game_snapshots g
           JOIN (SELECT uuid, MAX(ts) AS mts FROM game_snapshots WHERE game = ? GROUP BY uuid) m
             ON g.uuid = m.uuid AND g.ts = m.mts
           WHERE g.game = ? GROUP BY g.uuid ORDER BY g.ts DESC LIMIT ?""",
        (game, game, max(1, min(50, int(limit)))),
    ).fetchall()
    return [{"uuid": r["uuid"], "name": r["name"] or "?", "ts": r["ts"]} for r in rows]


def crafty_game_rankings(uuid: str, scope: str) -> list[dict]:
    try:
        resp = crafty_get_cached("/players/" + urllib.parse.quote(uuid) + "/hypixel/leaderboards", 300_000)
    except Exception:
        return []
    out = []
    for row in ((resp.get("data") or {}).get("boards") or []):
        if not isinstance(row, dict):
            continue
        board = row.get("board") or {}
        if board.get("scope") != scope or row.get("value") is None:
            continue
        out.append({
            "id": board.get("id"), "stat": board.get("stat"), "value": row.get("value"),
            "position": row.get("position"), "out_of": row.get("out_of"), "ahead": row.get("ahead"),
        })
    return out


def fetch_game_crafty(slug: str, ident: str, api_key: str | None = None) -> dict:
    ident = (ident or "").strip()
    if not ident:
        raise RuntimeError("Enter a player name or UUID.")
    try:
        prof = crafty_get_cached("/players/" + urllib.parse.quote(ident), 300_000)
    except urllib.error.HTTPError as exc:
        if exc.code in (400, 404):
            raise RuntimeError(f"Player {ident!r} was not found on Crafty.gg.")
        if exc.code == 429:
            raise RuntimeError("Crafty.gg rate limit reached (429) — wait a minute and try again.")
        raise RuntimeError(f"Crafty.gg lookup failed (HTTP {exc.code}).")
    except Exception as exc:
        raise RuntimeError(f"Could not reach Crafty.gg: {exc}")
    pd = prof.get("data") if isinstance(prof, dict) else None
    if not isinstance(pd, dict) or not pd.get("uuid"):
        raise RuntimeError(f"Player {ident!r} was not found on Crafty.gg.")
    uuid = dash_uuid(str(pd["uuid"]))
    name = str(pd.get("username") or ident)
    gd = {}
    hd = {}
    if slug == "network":
        try:
            hyp = crafty_get_cached("/players/" + urllib.parse.quote(uuid) + "/hypixel", 300_000)
            hd = hyp.get("data") if isinstance(hyp, dict) and isinstance(hyp.get("data"), dict) else {}
        except Exception as exc:
            raise RuntimeError(f"Crafty.gg Hypixel profile lookup failed: {exc}")
        stats = hd
    else:
        try:
            game = crafty_get_cached("/players/" + urllib.parse.quote(uuid) + "/hypixel/games/" + urllib.parse.quote(slug), 300_000)
            gd = game.get("data") if isinstance(game, dict) and isinstance(game.get("data"), dict) else {}
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise RuntimeError(f"Crafty.gg has no {slug} stats for this player.")
            if exc.code == 429:
                raise RuntimeError("Crafty.gg rate limit reached (429) — wait a minute and try again.")
            raise RuntimeError(f"Crafty.gg {slug} lookup failed (HTTP {exc.code}).")
        except Exception as exc:
            raise RuntimeError(f"Crafty.gg {slug} lookup failed: {exc}")
        stats = gd.get("stats") if isinstance(gd.get("stats"), dict) else {}
        try:
            hyp = crafty_get_cached("/players/" + urllib.parse.quote(uuid) + "/hypixel", 300_000)
            hd = hyp.get("data") if isinstance(hyp, dict) and isinstance(hyp.get("data"), dict) else {}
        except Exception:
            hd = {}
    sd = {}
    try:
        st = crafty_get_cached("/players/" + urllib.parse.quote(uuid) + "/hypixel/status", 60_000)
        sd = st.get("data") if isinstance(st, dict) and isinstance(st.get("data"), dict) else {}
    except Exception:
        sd = {}
    rankings = crafty_game_rankings(uuid, slug)
    raw_stats = None
    warning = None
    if api_key and GAME_TYPE_MAP.get(slug):
        try:
            hp = hypixel_get(f"/v2/player?uuid={urllib.parse.quote(uuid)}", api_key)
            player = hp.get("player") or {}
            raw_stats = (player.get("stats") or {}).get(GAME_TYPE_MAP[slug]) or {}
            if not isinstance(raw_stats, dict):
                raw_stats = {}
        except Exception as exc:
            warning = f"Hypixel key lookup failed ({exc}) — showing keyless Crafty.gg data."
    rank = hd.get("rank") if isinstance(hd.get("rank"), dict) else {}
    now = int(time.time() * 1000)
    session = sd.get("session") if isinstance(sd.get("session"), dict) else {}
    return {
        "uuid": uuid, "name": name, "displayname": name, "formattedName": name,
        "game": slug, "rank": rank.get("label") or rank.get("id") or "",
        "online": bool(sd.get("online")), "gameType": session.get("gameType") or "",
        "lastLogin": parse_iso_ms(sd.get("last_login")) if sd.get("last_login") else None,
        "lastLogout": parse_iso_ms(sd.get("last_logout")) if sd.get("last_logout") else None,
        "lastSeen": parse_iso_ms(sd.get("last_seen")) if sd.get("last_seen") else None,
        "mostRecentGameType": session.get("gameType") or None,
        "networkLevel": hd.get("network_level"), "networkExp": None,
        "achievementPoints": hd.get("achievement_points"), "karma": hd.get("karma"),
        "firstLogin": hd.get("first_login"), "guild": hd.get("guild"),
        "stats": stats, "hasPlayed": True if slug == "network" else bool(gd.get("played") or stats),
        "source": "crafty+hypixel" if raw_stats is not None else "crafty",
        "sources": ["crafty"] + (["hypixel"] if raw_stats is not None else []),
        "partial": raw_stats is None, "hypixelRaw": raw_stats, "warning": warning,
        "rankings": rankings,
        "craftyUrl": "https://crafty.gg/@" + urllib.parse.quote(name) + "/hypixel" + ("" if slug == "network" else "?game=" + slug),
        "updatedAt": now, "fetchedAt": gd.get("fetched_at") or hd.get("fetched_at"),
    }


def api_game(slug: str, ident: str = "", refresh: bool = False) -> dict:
    slug = (slug or "").strip().lower()
    if slug not in GAME_DEFAULT_BOARDS:
        return {"success": False, "error": f"Unknown Hypixel game {slug!r}."}
    ident = (ident or "").strip()
    boards_info = next((g for g in api_games()["games"] if g["slug"] == slug), {"slug": slug, "defaultBoard": GAME_DEFAULT_BOARDS[slug], "boards": []})
    if not ident:
        with db_connect() as conn:
            recent = recent_game_players(conn, slug)
        return {"success": True, "game": slug, "recent": recent, "boards": boards_info["boards"], "defaultBoard": boards_info["defaultBoard"], "source": "crafty.gg"}
    try:
        data = fetch_game_crafty(slug, ident, get_api_key())
    except Exception as exc:
        return {"success": False, "error": str(exc)}
    now = int(time.time() * 1000)
    with db_connect() as conn:
        save_game_snapshot(conn, slug, data["uuid"], data["name"], data["stats"], now)
        conn.commit()
        history = get_game_history(conn, slug, data["uuid"])
    return {"success": True, "game": slug, "data": data, "history": history, "keyless": data.get("source") == "crafty"}


def prettify_stat_label(stat: str) -> str:
    s = str(stat or "").replace("_", " ").strip()
    return " ".join(w.capitalize() for w in s.split()) or str(stat or "")


def api_game_leaderboard(slug: str, board: str = "", page: int = 1) -> dict:
    slug = (slug or "").strip().lower()
    if slug not in GAME_DEFAULT_BOARDS:
        return {"success": False, "error": f"Unknown Hypixel game {slug!r}."}
    default_board = GAME_DEFAULT_BOARDS[slug]
    board = (board or "").strip()
    if not board.startswith(slug + "."):
        board = default_board
    try:
        page = max(1, min(500, int(page or 1)))
    except Exception:
        page = 1
    try:
        j = crafty_get_cached("/hypixel/boards/" + urllib.parse.quote(board) + "?page=" + str(page), 120_000)
    except Exception as exc:
        return {"success": False, "error": f"Crafty.gg leaderboard error: {exc}"}
    d = j.get("data") if isinstance(j, dict) and isinstance(j.get("data"), dict) else {}
    players = []
    for p in d.get("players") or []:
        if not isinstance(p, dict):
            continue
        guild = p.get("guild") if isinstance(p.get("guild"), dict) else {}
        rank = p.get("rank") if isinstance(p.get("rank"), dict) else {}
        players.append({
            "uuid": dash_uuid(str(p.get("uuid") or "")), "name": p.get("username") or "?",
            "position": p.get("position"), "value": p.get("value"),
            "rank": rank.get("label") or "", "guild": guild.get("name") or "",
            "networkLevel": p.get("network_level"),
        })
    board_info = next((g for g in api_games()["games"] if g["slug"] == slug), {"boards": [], "defaultBoard": default_board})
    label = None
    for b in board_info["boards"]:
        if b.get("id") == board:
            label = b.get("hypixelTitle") or prettify_stat_label(b.get("stat") or board.split(".", 1)[1])
            break
    return {
        "success": True, "game": slug, "board": board,
        "boardLabel": label or prettify_stat_label(board.split(".", 1)[-1]),
        "boards": board_info["boards"], "defaultBoard": board_info["defaultBoard"],
        "page": d.get("page") or page, "total": d.get("total"), "players": players, "source": "crafty.gg",
    }


POSITION_STATS = [
    "kills", "kdr", "kadr", "highestStreak", "damageDealt", "lifetimeGold",
    "playtime", "xp", "renown", "tierThrees", "bounty", "level", "prestige",
]


def _stat_of(d: dict, key: str):
    if key in ("level", "prestige", "bounty"):
        return d.get(key)
    return (d.get("stats") or {}).get(key)


def compute_positions(conn, data: dict) -> dict:
    """Rank the player against all cached players for a handful of stats."""
    players = []
    for r in conn.execute("SELECT data FROM players"):
        try:
            players.append(json.loads(r["data"]))
        except Exception:
            pass
    positions = {}
    for key in POSITION_STATS:
        vals = [v for v in (_stat_of(d, key) for d in players) if isinstance(v, (int, float))]
        mine = _stat_of(data, key)
        if not vals or not isinstance(mine, (int, float)):
            continue
        better = sum(1 for v in vals if v > mine)
        total = len(vals)
        positions[key] = {
            "rank": better + 1,
            "total": total,
            "percentile": round(100.0 * (total - better) / total, 1),
        }
    return positions


def strip_mc(s) -> str:
    return re.sub("\u00a7.", "", str(s or ""))


def xml_escape(s) -> str:
    return (str(s or "").replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace('"', "&quot;"))


def fmt_playtime_py(minutes) -> str:
    m = int(minutes or 0)
    return f"{m // 60}h {m % 60}m"


def build_card_svg(d: dict) -> str:
    """Render a shareable 900x430 stat card as SVG."""
    st = d.get("stats") or {}
    name = xml_escape(strip_mc(d.get("formattedName") or d.get("name") or "?"))
    level = xml_escape(strip_mc(d.get("formattedLevel") or ""))
    boxes = [
        ("Kills", f"{int(st.get('kills') or 0):,}"),
        ("K/D", f"{float(st.get('kdr') or 0):.2f}"),
        ("Best Streak", f"{int(st.get('highestStreak') or 0):,}"),
        ("Lifetime Gold", f"{float(st.get('lifetimeGold') or 0):,.0f}g"),
        ("Playtime", fmt_playtime_py(d.get("playtime"))),
        ("Bounty", f"{int(d.get('bounty') or 0):,}g"),
    ]
    out = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 430" width="900" height="430" font-family="Segoe UI, Arial, sans-serif">',
        '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#16251a"/><stop offset="1" stop-color="#0b100c"/></linearGradient></defs>',
        '<rect x="0" y="0" width="900" height="430" rx="26" fill="url(#bg)"/>',
        '<rect x="1" y="1" width="898" height="428" rx="25" fill="none" stroke="#2f4a38" stroke-width="2"/>',
        '<text x="42" y="92" font-size="58">\U0001F43C</text>',
        f'<text x="122" y="74" font-size="34" font-weight="700" fill="#e4efe6">{name}</text>',
        f'<text x="122" y="108" font-size="20" fill="#6fe07d">{level}</text>',
    ]
    coords = [(44, 150), (330, 150), (616, 150), (44, 258), (330, 258), (616, 258)]
    for (label, value), (x, y) in zip(boxes, coords):
        out.append(f'<rect x="{x}" y="{y}" width="240" height="90" rx="16" fill="#16201a" stroke="#26382c" stroke-width="1.5"/>')
        out.append(f'<text x="{x + 20}" y="{y + 32}" font-size="13" fill="#8ea595" letter-spacing="1">{xml_escape(label.upper())}</text>')
        out.append(f'<text x="{x + 20}" y="{y + 70}" font-size="29" font-weight="700" fill="#ffcc66">{xml_escape(value)}</text>')
    out.append('<text x="44" y="398" font-size="13" fill="#5f7466">PitPanda Local · Hypixel Pit stats</text>')
    out.append('<text x="856" y="398" font-size="13" fill="#5f7466" text-anchor="end">pitpanda.rocks remake</text>')
    out.append('</svg>')
    return "\n".join(out)


def get_cached_player(conn, ident: str):
    ident = (ident or "").strip()
    if is_uuid(ident):
        row = conn.execute("SELECT * FROM players WHERE uuid = ?", (dash_uuid(ident),)).fetchone()
        if row:
            return row
    row = conn.execute("SELECT * FROM players WHERE name_lower = ?", (ident.lower(),)).fetchone()
    if row:
        return row
    # also try the dashed uuid form
    return conn.execute("SELECT * FROM players WHERE uuid = ?", (ident,)).fetchone()


# ---------------------------------------------------------------------------
# PitPanda public API (keyless fallback source: cached stats, global
# leaderboards, global positions, scammer flags, random players)
# ---------------------------------------------------------------------------

_PP_COOLDOWN_UNTIL = 0


def pitpanda_get(path: str, ttl_ms: int = _PP_TTL_MS):
    global _PP_COOLDOWN_UNTIL
    now = int(time.time() * 1000)
    hit = _PP_CACHE.get(path)
    if hit and now - hit[0] < ttl_ms:
        return hit[1]
    if now < _PP_COOLDOWN_UNTIL:
        if hit:
            return hit[1]  # stale copy is better than an error
        wait_s = max(1, int((_PP_COOLDOWN_UNTIL - now) / 1000) + 1)
        raise RuntimeError(f"PitPanda rate limit cooldown — retry in about {wait_s}s.")
    req = urllib.request.Request(
        PITPANDA_BASE + path,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    last_exc = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
            if len(_PP_CACHE) > 400:
                _PP_CACHE.clear()
            _PP_CACHE[path] = (now, data)
            return data
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            if exc.code == 429:
                last_exc = exc
                if hit:
                    _PP_COOLDOWN_UNTIL = now + 15000
                    return hit[1]  # serve stale cache immediately instead of retrying
                time.sleep(1.2 + attempt * 1.8)
                continue
            try:
                msg = json.loads(body).get("error") or body
            except Exception:
                msg = body
            raise RuntimeError(f"PitPanda API error {exc.code}: {str(msg)[:160]}")
        except Exception as exc:
            last_exc = exc
            if attempt < 2:
                time.sleep(0.8)
                continue
            raise
    # all attempts were rate-limited
    _PP_COOLDOWN_UNTIL = int(time.time() * 1000) + 20000
    if hit:
        return hit[1]
    raise RuntimeError("PitPanda rate limit reached (429) — showing cached leaderboard pages when available; retry in a few seconds.")


def roman_to_int(s: str) -> int:
    vals = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}
    total = 0
    prev = 0
    for ch in reversed(str(s or "").upper()):
        v = vals.get(ch, 0)
        if v < prev:
            total -= v
        else:
            total += v
            prev = v
    return total


def parse_formatted_level(text: str):
    """Parse '§5[§eXXI§5-§4§l82§r§5]' -> (prestige, level); '[42]' -> (0, 42)."""
    plain = strip_mc(text)
    m = re.search(r"\[([IVXLCDM]+)-(\d+)\]", plain)
    if m:
        return roman_to_int(m.group(1)), int(m.group(2))
    m = re.search(r"\[(\d+)\]", plain)
    if m:
        return 0, int(m.group(1))
    return 0, 0


def parse_iso_ms(value):
    if not value:
        return None
    if isinstance(value, (int, float)):
        return int(value)
    s = str(value).strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    except Exception:
        return None


def pitpanda_doc_to_player(doc: dict, pitmaster: dict, now_ms: int | None = None) -> dict:
    """Convert a PitPanda playerDoc into the same shape as process_player()."""
    now_ms = now_ms or int(time.time() * 1000)
    prestiges = pitmaster["Pit"]["Prestiges"]
    levels = pitmaster["Pit"]["Levels"]

    uuid = dash_uuid(str(doc.get("_id") or ""))
    name = doc.get("name") or "Unknown"
    formatted_level = doc.get("formattedLevel") or ""
    formatted_rank = doc.get("formattedRank") or "\u00a77"
    coloured = doc.get("colouredName") or ("\u00a7a" + name)
    rank = doc.get("rank") or "NON"
    formatted_name = (formatted_rank + " " + coloured) if rank not in (None, "", "NON") else coloured

    prestige_times = doc.get("prestigeTimes") if isinstance(doc.get("prestigeTimes"), list) else []
    parsed_prestige, parsed_level = parse_formatted_level(formatted_level)
    prestige = parsed_prestige or len(prestige_times)
    prestige_idx = max(0, min(prestige, len(prestiges) - 1))
    xp = int(doc.get("xp") or 0)
    prestige_xp = xp - (prestiges[prestige - 1]["SumXp"] if prestige > 0 and prestige - 1 < len(prestiges) else 0)
    prestige_xp = max(0, prestige_xp)
    lvl = calc_level(prestige, prestige_xp, prestiges, levels)
    level = parsed_level or lvl["level"]

    def num(key, default=0.0):
        v = doc.get(key)
        if v is None:
            return default
        try:
            return float(v)
        except Exception:
            return default

    def integer(key):
        return int(num(key))

    kills = integer("kills")
    deaths = integer("deaths")
    assists = integer("assists")
    damage_dealt = integer("damageDealt")
    damage_received = integer("damageReceived")
    melee_dealt = integer("meleeDamageDealt")
    melee_recv = integer("meleeDamageReceived")
    bow_dealt = integer("bowDamageDealt")
    bow_recv = integer("bowDamageReceived")
    arrows_fired = integer("arrowShots")
    arrow_hits = integer("arrowHits")
    playtime = integer("playtime")
    lifetime_gold = num("lifetimeGold")
    hours = max(playtime / 60.0, 1e-9)
    dark_pants = integer("darkPants")
    renown = integer("renown")

    stats = {
        "kills": kills, "assists": assists, "deaths": deaths,
        "kdr": round(num("kdr", kills / max(deaths, 1)), 3),
        "kadr": round(num("kadr", (kills + assists) / max(deaths, 1)), 3),
        "damageDealt": damage_dealt, "damageReceived": damage_received,
        "damageRatio": round(num("damageRatio", damage_dealt / max(damage_received, 1)), 3),
        "highestStreak": integer("highestStreak"),
        "xp": xp, "gold": round(num("gold"), 2), "lifetimeGold": round(lifetime_gold, 2),
        "playtime": playtime,
        "contracts": integer("contracts"), "contractsStarted": integer("contractsStarted"),
        "contractsRatio": round(num("contractsRatio", integer("contracts") / max(integer("contractsStarted"), 1)), 3),
        "gapples": integer("gapples"), "gheads": integer("gheads"),
        "lavaBuckets": integer("lavaBuckets"), "soups": integer("soups"),
        "tierOnes": integer("tierOnes"), "tierTwos": integer("tierTwos"), "tierThrees": integer("tierThrees"),
        "darkPants": dark_pants, "darkPantsT2": integer("darkPantsT2"),
        "leftClicks": integer("leftClicks"), "chatMessages": integer("chatMessages"),
        "wheatFarmed": integer("wheatFarmed"), "fishedAnything": integer("fishedAnything"),
        "fishedFish": integer("fishedFish"), "blocksBroken": integer("blocksBroken"),
        "blocksPlaced": integer("blocksPlaced"), "kingsQuests": integer("kingsQuests"),
        "sewerTreasures": integer("sewerTreasures"), "nightQuests": integer("nightQuests"),
        "renown": renown, "lifetimeRenown": integer("lifetimeRenown") or (renown + 2 * dark_pants),
        "arrowShots": arrows_fired, "arrowHits": arrow_hits,
        "bowAccuracy": round(num("bowAccuracy", arrow_hits / max(arrows_fired, 1)), 3),
        "swordHits": integer("swordHits"),
        "meleeDamageDealt": melee_dealt, "meleeDamageReceived": melee_recv,
        "meleeDamageRatio": round(num("meleeDamageRatio", melee_dealt / max(melee_recv, 1)), 3),
        "bowDamageDealt": bow_dealt, "bowDamageReceived": bow_recv,
        "bowDamageRatio": round(num("bowDamageRatio", bow_dealt / max(bow_recv, 1)), 3),
        "jumpsIntoPit": integer("jumpsIntoPit"), "launcherLaunches": integer("launcherLaunches"),
        "totalJumps": integer("totalJumps") or (integer("jumpsIntoPit") + integer("launcherLaunches")),
        "joins": integer("joins"), "enderchestOpened": integer("enderchestOpened"),
        "diamondItemsPurchased": integer("diamondItemsPurchased"),
        "hiddenJewelsTriggered": integer("hiddenJewelsTriggered"),
        "fishingRodCasts": integer("fishingRodCasts"), "bountiesClaimed": integer("bountiesClaimed"),
        "ragePotatoesEaten": integer("ragePotatoesEaten"), "obsidianBroken": integer("obsidianBroken"),
        "ingotsPickedUp": integer("ingotsPickedUp"), "ingotsGold": round(num("ingotsGold"), 2),
        "vampireHealedHp": integer("vampireHealedHp"), "genesisPoints": integer("genesisPoints"),
        "xpHourly": round(num("xpHourly", xp / hours), 1),
        "goldHourly": round(num("goldHourly", lifetime_gold / hours), 1),
        "killsHourly": round(num("killsHourly", kills / hours), 1),
        "killAssistHourly": round(num("killAssistHourly", (kills + assists) / hours), 1),
    }

    history = []
    for i, ts in enumerate(prestige_times):
        history.append({"prestige": i + 1, "timestamp": parse_iso_ms(ts), "gold": 0, "unlocks": []})

    flag = doc.get("flag") if isinstance(doc.get("flag"), dict) else None
    return {
        "uuid": uuid, "name": name, "rank": rank, "prefix": formatted_rank,
        "formattedName": formatted_name,
        "level": level, "prestige": prestige,
        "formattedLevel": formatted_level or format_level(prestige, level, pitmaster),
        "xp": xp, "prestigeXp": prestige_xp,
        "xpProgress": {"value": prestige_xp, "max": prestiges[prestige_idx]["TotalXp"]},
        "goldProgress": {"value": 0, "max": prestiges[prestige_idx]["GoldReq"]},
        "gold": stats["gold"], "playtime": playtime, "bounty": integer("bounty"),
        "renown": renown, "bounties": [],
        "online": False, "gameType": None,
        "lastLogin": None, "lastLogout": None, "lastSave": parse_iso_ms(doc.get("lastsave")),
        "lastInPit": parse_iso_ms(doc.get("lastinpit")),
        "prestigeTimes": [parse_iso_ms(t) for t in (doc.get("prestigeTimes") or []) if parse_iso_ms(t)],
        "pitSupporter": bool(doc.get("pitSupporter")),
        "discord": doc.get("discord"),
        "flag": flag,
        "allegiance": doc.get("allegiance"),
        "stats": stats,
        "inventories": {"main": [], "armor": [], "enderchest": [], "stash": [], "well": []},
        "mystics": [], "perks": [], "killstreaks": [], "renownUnlocks": [], "upgrades": [],
        "prestigeHistory": history,
        "globalPositions": {},
        "source": "pitpanda",
        "sources": ["pitpanda"],
        "providerVersion": 5,
        "updatedAt": now_ms,
    }


def fetch_hypixel_player(ident: str, api_key: str, pitmaster: dict, now: int) -> dict:
    uuid = resolve_uuid(ident)
    player_resp = hypixel_get(f"/v2/player?uuid={urllib.parse.quote(uuid)}", api_key)
    if not player_resp.get("success"):
        raise RuntimeError(str(player_resp.get("cause") or "Hypixel API request failed."))
    player = player_resp.get("player")
    if not player:
        raise RuntimeError("Player not found on Hypixel.")
    if not ((player.get("stats") or {}).get("Pit")):
        raise RuntimeError("This player has never played The Pit.")
    try:
        status = hypixel_get(f"/v2/status?uuid={urllib.parse.quote(uuid)}", api_key)
    except Exception:
        status = None
    data = process_player(player, status, pitmaster, now_ms=now)
    data["source"] = "hypixel"
    data["sources"] = ["hypixel", "mojang"]
    return data


def enrich_with_pitpanda(data: dict):
    """Non-fatal enrichment: global rankings and scammer flag from PitPanda's public API."""
    key = urllib.parse.quote(data.get("uuid") or data.get("name") or "")
    try:
        pos = pitpanda_get("/api/position/" + key)
        if isinstance(pos, dict) and pos.get("success"):
            ranks = pos.get("rankings") or {}
            data["globalPositions"] = {k: v for k, v in ranks.items() if isinstance(v, (int, float))}
    except Exception:
        pass
    try:
        doc_resp = pitpanda_get("/api/playerDoc/" + key)
        doc = doc_resp.get("Doc") if isinstance(doc_resp, dict) else None
        if isinstance(doc, dict):
            if isinstance(doc.get("flag"), dict):
                data["flag"] = doc["flag"]
            if doc.get("searches"):
                data["pitpandaSearches"] = doc.get("searches")
    except Exception:
        pass
    if "pitpanda" not in data.get("sources", []):
        data.setdefault("sources", ["hypixel"]).append("pitpanda")


def _pp_item_to_ours(it, slot: int, location: str):
    """Convert a PitPanda SimpleItem ({name,id,desc,meta,count,nonce,mysticEnchants,vanillaEnchants})."""
    if not isinstance(it, dict) or not it.get("name") or not it.get("id"):
        return None
    enchants = []
    for e in it.get("mysticEnchants") or []:
        if isinstance(e, dict) and e.get("key") is not None:
            enchants.append({"key": str(e.get("key")), "tier": e.get("tier")})
    vanilla = [str(x) for x in (it.get("vanillaEnchants") or [])]
    nonce = it.get("nonce")
    lore = [str(x) for x in (it.get("desc") or [])]
    name = str(it.get("name"))
    if not enchants:
        enchants = parse_enchants_from_lore(lore)
    out = {
        "slot": slot, "location": location, "id": it.get("id"),
        "count": it.get("count", 1), "damage": it.get("meta", 0),
        "name": name, "lore": lore, "enchants": enchants,
        "vanilla_enchants": vanilla, "nonce": nonce,
    }
    haystack = (name + " " + " ".join(lore)).lower()
    out["mystic"] = bool(enchants) or nonce is not None or "mystic" in haystack
    return out


def _pp_inv_list(items, location: str) -> list:
    return [_pp_item_to_ours(it, idx, location) for idx, it in enumerate(items or [])]


def _pp_interval_from_desc(desc) -> int | None:
    for line in desc or []:
        plain = strip_mc(line)
        if "Triggers on:" in plain:
            m = re.search(r"(\d+)\s*kills", plain)
            if m:
                return int(m.group(1))
    return None


def _pp_built_list(items) -> list:
    out = []
    for it in items or []:
        if isinstance(it, dict) and it.get("name"):
            out.append({
                "key": "",
                "name": strip_mc(it.get("name")),
                "description": [str(x) for x in (it.get("desc") or [])],
            })
    return out


def _pp_renown_unlocks(renown_shop) -> list:
    out = []
    for it in renown_shop or []:
        if isinstance(it, dict) and it.get("name") and (it.get("count") or 0) > 0:
            out.append({"key": None, "name": strip_mc(it.get("name")).strip(), "tier": None, "acquireDate": None})
    return out


def _fetch_pitpanda_doc_only(ident: str, pitmaster: dict, now: int) -> dict:
    resp = pitpanda_get("/api/playerDoc/" + urllib.parse.quote(ident))
    doc = resp.get("Doc") if isinstance(resp, dict) else None
    if not (isinstance(resp, dict) and resp.get("success") and isinstance(doc, dict)):
        raise RuntimeError("Player not in PitPanda's cache.")
    return pitpanda_doc_to_player(doc, pitmaster, now_ms=now)


def fetch_pitpanda_player(ident: str, pitmaster: dict, now: int) -> dict:
    """Keyless PitPanda aggregation: bot/profile (inventories+stats) + chattriggers (prestige history)."""
    key = urllib.parse.quote(ident)
    bot = None
    ct = None
    errors = []

    try:
        resp = pitpanda_get("/api/bot/profile/" + key)
        if isinstance(resp, dict) and resp.get("success") and isinstance(resp.get("data"), dict):
            bot = resp["data"]
    except Exception as exc:
        errors.append(f"bot/profile: {exc}")

    try:
        resp = pitpanda_get("/api/chattriggers/" + key)
        if isinstance(resp, dict) and resp.get("success") and isinstance(resp.get("data"), dict):
            ct = resp["data"]
    except Exception as exc:
        errors.append(f"chattriggers: {exc}")

    doc = None
    if bot and isinstance(bot.get("doc"), dict):
        doc = bot["doc"]
    elif ct and isinstance(ct.get("doc"), dict):
        doc = ct["doc"]
    if doc is None:
        try:
            data = _fetch_pitpanda_doc_only(ident, pitmaster, now)
            data["sources"] = ["pitpanda"]
            return data
        except Exception as exc:
            errors.append(f"playerDoc: {exc}")
            raise RuntimeError("; ".join(errors) or "Player not in PitPanda's cache.")

    data = pitpanda_doc_to_player(doc, pitmaster, now_ms=now)
    data["sources"] = ["pitpanda"]

    if bot:
        if bot.get("online") is not None:
            data["online"] = bool(bot.get("online"))
        if bot.get("lastSave"):
            data["lastSave"] = int(bot["lastSave"])
        if bot.get("gold") is not None:
            data["gold"] = round(float(bot.get("gold") or 0), 2)
            data["stats"]["gold"] = data["gold"]
        if bot.get("playtime") is not None:
            data["playtime"] = int(bot.get("playtime") or 0)
            data["stats"]["playtime"] = data["playtime"]
        if bot.get("renown") is not None:
            data["renown"] = int(bot.get("renown") or 0)
            data["stats"]["renown"] = data["renown"]
        if bot.get("lifetimeRenown") is not None:
            data["stats"]["lifetimeRenown"] = int(bot.get("lifetimeRenown") or 0)
        if bot.get("kills") is not None:
            data["stats"]["kills"] = int(bot.get("kills") or 0)
        if bot.get("deaths") is not None:
            data["stats"]["deaths"] = int(bot.get("deaths") or 0)
        if bot.get("kdr") is not None:
            data["stats"]["kdr"] = round(float(bot.get("kdr") or 0), 3)
        if bot.get("xp") is not None:
            data["xp"] = int(bot.get("xp") or 0)
            data["stats"]["xp"] = data["xp"]

        for src_key, dst in (("xpProgress", "xpProgress"), ("goldProgress", "goldProgress"), ("renownProgress", "renownProgress")):
            prog = bot.get(src_key)
            if isinstance(prog, dict) and prog.get("displayGoal"):
                data[dst] = {"value": prog.get("displayCurrent") or 0, "max": prog.get("displayGoal") or 1}

        rankings = bot.get("rankings") or {}
        data["globalPositions"] = {k: v for k, v in rankings.items() if isinstance(v, (int, float))}
        if isinstance(bot.get("tradelimit"), dict):
            data["tradeLimit"] = bot["tradelimit"]

        inv = bot.get("inventories") or {}
        inventories = {
            "main": _pp_inv_list(inv.get("main"), "main"),
            "armor": _pp_inv_list(inv.get("armor"), "armor"),
            "enderchest": _pp_inv_list(inv.get("enderchest"), "enderchest"),
            "stash": _pp_inv_list(inv.get("stash"), "stash"),
            "well": _pp_inv_list(inv.get("well"), "well"),
        }
        data["inventories"] = inventories
        data["mystics"] = [it for items in inventories.values() for it in items if it and it.get("mystic")]

        killstreaks = []
        for it in inv.get("killstreaks") or []:
            if isinstance(it, dict) and it.get("name"):
                desc = [str(x) for x in (it.get("desc") or [])]
                killstreaks.append({
                    "key": "",
                    "name": strip_mc(it.get("name")),
                    "description": desc,
                    "interval": _pp_interval_from_desc(desc),
                })
        data["perks"] = _pp_built_list(inv.get("perks"))
        data["killstreaks"] = killstreaks
        data["upgrades"] = _pp_built_list(inv.get("upgrades"))
        data["renownUnlocks"] = _pp_renown_unlocks(inv.get("renownShop"))

    if ct:
        if ct.get("formattedName"):
            data["formattedName"] = ct["formattedName"]
        if ct.get("formattedLevel"):
            data["formattedLevel"] = ct["formattedLevel"]
        if ct.get("level") is not None:
            data["level"] = int(ct.get("level") or 0)
        if ct.get("prestige") is not None:
            data["prestige"] = int(ct.get("prestige") or 0)
        if ct.get("lastLogout"):
            data["lastLogout"] = int(ct["lastLogout"])
        if ct.get("lastSave"):
            data["lastSave"] = int(ct["lastSave"])
        if ct.get("online") is not None:
            data["online"] = bool(ct.get("online"))

        for disp in ct.get("displays") or []:
            if isinstance(disp, dict) and disp.get("display_type") == "flag":
                data["flag"] = {"type": disp.get("type"), "notes": disp.get("notes")}
                break

        history = []
        for i, pres in enumerate(ct.get("prestiges") or []):
            if not isinstance(pres, dict):
                continue
            unlocks = []
            for u in pres.get("unlocks") or []:
                if isinstance(u, dict):
                    unlocks.append({
                        "key": u.get("key"),
                        "name": u.get("displayName") or str(u.get("key") or "").replace("_", " ").title(),
                        "tier": u.get("tier"),
                        "acquireDate": u.get("timestamp"),
                        "type": u.get("type"),
                    })
            history.append({
                "prestige": i,
                "timestamp": pres.get("timestamp"),
                "gold": round(float(pres.get("gold") or 0), 2),
                "unlocks": unlocks,
            })
        if history:
            data["prestigeHistory"] = history

        # NBT inventories as fallback if bot/profile was unavailable
        if not bot and isinstance(ct.get("nbtInventories"), dict):
            nbt_inv = ct["nbtInventories"]
            inventories = {
                "main": build_inventory(nbt_inv.get("inventory"), "main", shift_main=True),
                "armor": build_inventory(nbt_inv.get("armor"), "armor", reverse=True),
                "enderchest": build_inventory(nbt_inv.get("enderchest"), "enderchest"),
                "stash": build_inventory(nbt_inv.get("stash"), "stash"),
                "well": [],
            }
            data["inventories"] = inventories
            data["mystics"] = [it for items in inventories.values() for it in items if it and it.get("mystic")]
            built = ct.get("builtInventories") or {}
            killstreaks = []
            for it in built.get("killstreaks") or []:
                if isinstance(it, dict) and it.get("name"):
                    desc = [str(x) for x in (it.get("desc") or [])]
                    killstreaks.append({"key": "", "name": strip_mc(it.get("name")), "description": desc, "interval": _pp_interval_from_desc(desc)})
            data["perks"] = _pp_built_list(built.get("perks"))
            data["killstreaks"] = killstreaks
            data["upgrades"] = _pp_built_list(built.get("upgrades"))
            data["renownUnlocks"] = _pp_renown_unlocks(built.get("renownShop"))

    return data


def lookup_player(ident: str, refresh: bool = False) -> dict:
    """Aggregate from Hypixel (if a key is set) -> PitPanda public API -> local cache."""
    ident = (ident or "").strip()
    if not ident:
        raise RuntimeError("Enter a player name or UUID.")
    pitmaster = load_pitmaster()
    now = int(time.time() * 1000)
    with db_connect() as conn:
        row = get_cached_player(conn, ident)
        api_key = get_api_key()
        if row and not refresh:
            if row["is_demo"] and DEMO_MODE:
                return json.loads(row["data"])
            cached = json.loads(row["data"])
            fresh = (now - int(row["updated_at"])) < CACHE_TTL_MS
            # a lean PitPanda fallback row should be upgraded once a Hypixel key exists
            # or once the richer PitPanda aggregation (v2) is available
            if fresh and not (cached.get("source") == "pitpanda" and (api_key or cached.get("providerVersion", 0) < 5)):
                return cached

        errors = []
        data = None

        if api_key:
            try:
                data = fetch_hypixel_player(ident, api_key, pitmaster, now)
            except (RuntimeError, LookupError) as exc:
                errors.append(f"Hypixel: {exc}")

        if data is None:
            # keep a stale rich Hypixel record rather than downgrading to a leaner PitPanda record
            if row and not api_key:
                cached = json.loads(row["data"])
                if cached.get("source") != "pitpanda":
                    return cached
            try:
                data = fetch_pitpanda_player(ident, pitmaster, now)
            except Exception as exc:
                errors.append(f"PitPanda: {exc}")

        if data is None:
            if row:
                return json.loads(row["data"])
            if not api_key:
                raise RuntimeError(
                    "This player isn't in PitPanda's public cache, and no Hypixel API key is set. "
                    "Add a free Hypixel API key in Settings for live lookups. (" + "; ".join(errors) + ")"
                )
            raise RuntimeError("; ".join(errors) or "Could not load player.")

        if data.get("source") == "hypixel":
            enrich_with_pitpanda(data)

        record_presence(conn, data.get("uuid"), bool(data.get("online")), now,
                        source=str(data.get("source") or ""), last_logout_ts=data.get("lastLogout"))
        save_player(conn, data, is_demo=False)
        save_snapshot(conn, data, now)
        conn.commit()
        return data


# ---------------------------------------------------------------------------
# Demo data
# ---------------------------------------------------------------------------

def demo_item(slot, location, item_id, name, lore, enchants=None, nonce=None):
    return {
        "slot": slot,
        "location": location,
        "id": item_id,
        "count": 1,
        "damage": 0,
        "name": name,
        "lore": lore,
        "enchants": enchants or [],
        "vanilla_enchants": [],
        "nonce": nonce,
        "mystic": bool(enchants) or nonce is not None,
    }


def make_demo_player(uuid, name, prestige, xp_into, cash, ptl, rank="MVP_PLUS", bounties=None, inventories=None, renown=0,
                     perks=None, killstreaks=None, renown_unlocks=None):
    pitmaster = load_pitmaster()
    prestiges = pitmaster["Pit"]["Prestiges"]
    now = int(time.time() * 1000)
    base_xp = prestiges[min(prestige, len(prestiges)) - 1]["SumXp"] if prestige > 0 else 0
    profile = {
        "xp": base_xp + xp_into,
        "cash": cash,
        "renown": renown,
        "prestiges": [{"index": i + 1, "timestamp": now - (prestige - i) * 86400_000} for i in range(prestige)],
        **{("cash_during_prestige_%d" % i): 5000 + i * 1000 for i in range(prestige)},
        "bounties": bounties or [],
        "renown_unlocks": renown_unlocks or [],
        "unlocks": ([{"key": "xp_boost", "tier": 1, "acquireDate": now - prestige * 86400_000 - 1000}] if prestige else []),
    }
    for i, k in enumerate(perks or []):
        profile[f"selected_perk_{i}"] = k
    for i, k in enumerate(killstreaks or []):
        profile[f"selected_killstreak_{i}"] = k
    unlock_pool = ["xp_boost", "gold_boost", "golden_heads", "strength_chaining", "lava_bucket", "fishing_rod", "extra_perk_slot", "tenacity", "autobuy"]
    for i in range(1, prestige + 1):
        key = unlock_pool[(i - 1) % len(unlock_pool)]
        profile[f"unlocks_{i}"] = [{"key": key, "tier": 1, "acquireDate": now - (prestige - i + 1) * 86400_000}]
        profile[f"cash_during_prestige_{i}"] = 5000 + i * 1000
    fake = {
        "uuid": uuid,
        "displayname": name,
        "newPackageRank": rank,
        "lastLogin": now - 3 * 3600 * 1000,
        "lastLogout": now - 2 * 3600 * 1000,
        "stats": {
            "Pit": {
                "profile": profile,
                "pit_stats_ptl": ptl,
            }
        },
    }
    data = process_player(fake, {"session": {"online": False}}, pitmaster, now_ms=now)
    if inventories:
        for key, items in inventories.items():
            data["inventories"][key] = items
        mystics = []
        for loc, items in data["inventories"].items():
            for it in items:
                if it and it.get("mystic"):
                    mystics.append(it)
        data["mystics"] = mystics
    data["isDemo"] = True
    return data


def demo_players() -> list[dict]:
    sword_lore = [
        "\u00a77Lives: \u00a7a5\u00a77/5",
        "\u00a77Tier: \u00a7dIII",
        "\u00a79Melee Enchants",
        "\u00a7cGamble III",
        "\u00a7cCombo: Heal III",
        "\u00a77Nonce: \u00a7e100001",
        "\u00a79\u00a7l\u00a7oRare!",
    ]
    bow_lore = [
        "\u00a77Lives: \u00a7a3\u00a77/3",
        "\u00a77Tier: \u00a7dIII",
        "\u00a79Bow Enchants",
        "\u00a7cVolley III",
        "\u00a7cPcts III",
        "\u00a77Nonce: \u00a7e100002",
    ]
    pants_lore = [
        "\u00a77Lives: \u00a7a5\u00a77/5",
        "\u00a77Tier: \u00a7dIII",
        "\u00a79Pants Enchants",
        "\u00a7cSweaty III",
        "\u00a7cCritically Funky III",
        "\u00a77Nonce: \u00a7e100003",
    ]
    perun_lore = [
        "\u00a77Lives: \u00a7a2\u00a77/2",
        "\u00a77Tier: \u00a7dIII",
        "\u00a79Melee Enchants",
        "\u00a7cPerun's Wrath III",
        "\u00a7cExecutioner III",
        "\u00a77Nonce: \u00a7e100004",
    ]

    inv_a = {
        "main": [None] * 36,
        "armor": [None] * 4,
        "enderchest": [None] * 27,
        "stash": [None] * 18,
        "well": [],
    }
    inv_a["main"][0] = demo_item(0, "main", 276, "\u00a7cMystic Sword", sword_lore,
                                 [{"key": "melee_gamble", "tier": 3}, {"key": "melee_combo_heal", "tier": 3}], 100001)
    inv_a["main"][1] = demo_item(1, "main", 261, "\u00a7cMystic Bow", bow_lore,
                                 [{"key": "bow_volley", "tier": 3}, {"key": "bow_pcts", "tier": 3}], 100002)
    inv_a["main"][2] = demo_item(2, "main", 300, "\u00a7cMystic Pants", pants_lore,
                                 [{"key": "pants_sweaty", "tier": 3}, {"key": "pants_critically_funky", "tier": 3}], 100003)
    inv_a["main"][9] = demo_item(9, "main", 322, "\u00a76Golden Apple", ["\u00a77Restores health."])
    inv_a["main"][10] = demo_item(10, "main", 373, "\u00a7dPotion", ["\u00a77Instant Health II"])
    inv_a["armor"][3] = demo_item(3, "armor", 310, "\u00a7bDiamond Helmet", ["\u00a77Protection IV"])
    inv_a["armor"][2] = demo_item(2, "armor", 311, "\u00a7bDiamond Chestplate", ["\u00a77Protection IV"])
    inv_a["armor"][1] = demo_item(1, "armor", 312, "\u00a7bDiamond Leggings", ["\u00a77Protection IV"])
    inv_a["armor"][0] = demo_item(0, "armor", 313, "\u00a7bDiamond Boots", ["\u00a77Protection IV"])
    inv_a["enderchest"][0] = demo_item(0, "enderchest", 276, "\u00a7cMystic Sword", perun_lore,
                                       [{"key": "melee_peruns_wrath", "tier": 3}, {"key": "melee_executioner", "tier": 3}], 100004)

    p1 = make_demo_player(
        "11111111-1111-4111-8111-111111111111", "PitPandaFan", 12, 52000, 48250.5,
        {
            "playtime_minutes": 91230, "kills": 48210, "deaths": 15230, "assists": 9210,
            "max_streak": 87, "damage_dealt": 912400, "damage_received": 512300,
            "melee_damage_dealt": 620100, "melee_damage_received": 388000,
            "bow_damage_dealt": 292300, "bow_damage_received": 124300,
            "arrows_fired": 41200, "arrow_hits": 19300, "sword_hits": 152300,
            "cash_earned": 2984120.75, "contracts_completed": 412, "contracts_started": 480,
            "gapple_eaten": 1220, "ghead_eaten": 88, "soups_drank": 640, "lava_bucket_emptied": 95,
            "enchanted_tier1": 112, "enchanted_tier2": 64, "enchanted_tier3": 18,
            "dark_pants_crated": 14, "dark_pants_t2": 3, "left_clicks": 1293412,
            "chat_messages": 4120, "wheat_farmed": 88210, "fishes_fished": 3010,
            "fished_anything": 4210, "blocks_broken": 18220, "blocks_placed": 9120,
            "king_quest_completion": 31, "sewer_treasures_found": 215, "night_quests_completed": 44,
            "jumped_into_pit": 410, "launched_by_launchers": 210, "joins": 1320,
            "enderchest_opened": 912, "diamond_items_purchased": 220,
            "hidden_jewel_triggers": 3, "fishing_rod_launched": 4120,
            "bounties_of_500g_with_bh": 190, "rage_potatoes_eaten": 88,
            "obsidian_broken": 412, "ingots_picked_up": 3120, "ingots_cash": 41200,
            "vampire_healed_hp": 8820,
        },
        rank="MVP_PLUS",
        bounties=[{"amount": 500}, {"amount": 250}],
        inventories=inv_a,
        renown=42,
        perks=["golden_heads", "strength_chaining", "lava_bucket", "fishing_rod"],
        killstreaks=["overdrive", "second_gapple", "extra_xp", "counter_strike"],
        renown_unlocks=[
            {"key": "extra_perk_slot", "tier": 0, "acquireDate": int(time.time() * 1000) - 40 * 86400_000},
            {"key": "extra_killstreak_slot", "tier": 0, "acquireDate": int(time.time() * 1000) - 35 * 86400_000},
            {"key": "tenacity", "tier": 1, "acquireDate": int(time.time() * 1000) - 30 * 86400_000},
            {"key": "autobuy", "tier": 0, "acquireDate": int(time.time() * 1000) - 20 * 86400_000},
        ],
    )

    inv_b = {
        "main": [None] * 36, "armor": [None] * 4, "enderchest": [None] * 27,
        "stash": [None] * 18, "well": [],
    }
    sword_lore_b = [
        "\u00a77Lives: \u00a7a4\u00a77/5",
        "\u00a77Tier: \u00a7dIII",
        "\u00a79Melee Enchants",
        "\u00a7cGamble III",
        "\u00a7cCombo: Heal III",
        "\u00a77Nonce: \u00a7e100005",
    ]
    inv_b["main"][0] = demo_item(0, "main", 276, "\u00a7cMystic Sword", sword_lore_b,
                                 [{"key": "melee_gamble", "tier": 3}, {"key": "melee_combo_heal", "tier": 3}], 100005)
    inv_b["main"][1] = demo_item(1, "main", 267, "\u00a77Iron Sword", ["\u00a77A basic sword."])

    p2 = make_demo_player(
        "22222222-2222-4222-8222-222222222222", "DemoKnight", 3, 18000, 3120.25,
        {
            "playtime_minutes": 18420, "kills": 9120, "deaths": 4210, "assists": 1120,
            "max_streak": 22, "damage_dealt": 182400, "damage_received": 142300,
            "melee_damage_dealt": 120100, "melee_damage_received": 108000,
            "bow_damage_dealt": 62300, "bow_damage_received": 34300,
            "arrows_fired": 9200, "arrow_hits": 3300, "sword_hits": 32300,
            "cash_earned": 298120.75, "contracts_completed": 41, "contracts_started": 60,
            "gapple_eaten": 220, "ghead_eaten": 8, "soups_drank": 140, "lava_bucket_emptied": 15,
            "enchanted_tier1": 12, "enchanted_tier2": 4, "enchanted_tier3": 1,
            "dark_pants_crated": 2, "dark_pants_t2": 0, "left_clicks": 129312,
            "chat_messages": 420, "wheat_farmed": 8210, "fishes_fished": 310,
            "fished_anything": 410, "blocks_broken": 1820, "blocks_placed": 920,
            "king_quest_completion": 3, "sewer_treasures_found": 15, "night_quests_completed": 4,
            "jumped_into_pit": 40, "launched_by_launchers": 20, "joins": 120,
            "enderchest_opened": 92, "diamond_items_purchased": 20,
            "fishing_rod_launched": 410, "bounties_of_500g_with_bh": 12,
            "obsidian_broken": 42, "ingots_picked_up": 320, "ingots_cash": 4200,
            "vampire_healed_hp": 820,
        },
        rank="VIP",
        inventories=inv_b,
        renown=4,
        perks=["golden_heads", "fishing_rod", "lava_bucket"],
        killstreaks=["overdrive", "second_gapple"],
        renown_unlocks=[],
    )

    inv_c = {
        "main": [None] * 36, "armor": [None] * 4, "enderchest": [None] * 27,
        "stash": [None] * 18, "well": [],
    }
    bow_lore_c = [
        "\u00a77Lives: \u00a7a3\u00a77/3",
        "\u00a77Tier: \u00a7dIII",
        "\u00a79Bow Enchants",
        "\u00a7cVolley III",
        "\u00a7cPcts III",
        "\u00a77Nonce: \u00a7e100006",
    ]
    pants_lore_c = [
        "\u00a77Lives: \u00a7a5\u00a77/5",
        "\u00a77Tier: \u00a7dIII",
        "\u00a79Pants Enchants",
        "\u00a7cSweaty III",
        "\u00a7cCritically Funky III",
        "\u00a77Nonce: \u00a7e100007",
    ]
    inv_c["main"][0] = demo_item(0, "main", 261, "\u00a7cMystic Bow", bow_lore_c,
                                 [{"key": "bow_volley", "tier": 3}, {"key": "bow_pcts", "tier": 3}], 100006)
    inv_c["main"][1] = demo_item(1, "main", 300, "\u00a7cMystic Pants", pants_lore_c,
                                 [{"key": "pants_sweaty", "tier": 3}, {"key": "pants_critically_funky", "tier": 3}], 100007)

    p3 = make_demo_player(
        "33333333-3333-4333-8333-333333333333", "MysticCollector", 25, 90000, 812345.75,
        {
            "playtime_minutes": 312400, "kills": 182400, "deaths": 48210, "assists": 22100,
            "max_streak": 142, "damage_dealt": 3124400, "damage_received": 1812300,
            "melee_damage_dealt": 2120100, "melee_damage_received": 1188000,
            "bow_damage_dealt": 1004300, "bow_damage_received": 624300,
            "arrows_fired": 141200, "arrow_hits": 69300, "sword_hits": 512300,
            "cash_earned": 9984120.75, "contracts_completed": 1412, "contracts_started": 1480,
            "gapple_eaten": 4220, "ghead_eaten": 288, "soups_drank": 2640, "lava_bucket_emptied": 395,
            "enchanted_tier1": 512, "enchanted_tier2": 264, "enchanted_tier3": 78,
            "dark_pants_crated": 44, "dark_pants_t2": 13, "left_clicks": 5293412,
            "chat_messages": 14120, "wheat_farmed": 288210, "fishes_fished": 13010,
            "fished_anything": 14210, "blocks_broken": 68220, "blocks_placed": 39120,
            "king_quest_completion": 131, "sewer_treasures_found": 1215, "night_quests_completed": 144,
            "jumped_into_pit": 1410, "launched_by_launchers": 1210, "joins": 3320,
            "enderchest_opened": 2912, "diamond_items_purchased": 1220,
            "hidden_jewel_triggers": 13, "fishing_rod_launched": 14120,
            "bounties_of_500g_with_bh": 1190, "rage_potatoes_eaten": 288,
            "obsidian_broken": 1412, "ingots_picked_up": 13120, "ingots_cash": 141200,
            "vampire_healed_hp": 18820,
        },
        rank="MVP_PLUS",
        bounties=[{"amount": 1000}],
        inventories=inv_c,
        renown=120,
        perks=["golden_heads", "strength_chaining", "lava_bucket", "fishing_rod"],
        killstreaks=["overdrive", "second_gapple", "extra_xp", "counter_strike"],
        renown_unlocks=[
            {"key": "extra_perk_slot", "tier": 0, "acquireDate": int(time.time() * 1000) - 90 * 86400_000},
            {"key": "extra_killstreak_slot", "tier": 0, "acquireDate": int(time.time() * 1000) - 80 * 86400_000},
            {"key": "tenacity", "tier": 1, "acquireDate": int(time.time() * 1000) - 70 * 86400_000},
            {"key": "autobuy", "tier": 0, "acquireDate": int(time.time() * 1000) - 60 * 86400_000},
            {"key": "golden_hearts", "tier": 0, "acquireDate": int(time.time() * 1000) - 50 * 86400_000},
        ],
    )

    return [p1, p2, p3]


def _demo_quake_stats(base: dict) -> dict:
    """A full Quakecraft stats.Quake object (all fields the Hypixel API exposes)."""
    s = {
        "coins": 0, "wins": 0, "kills": 0, "deaths": 0, "killstreaks": 0, "kills_dm": 0,
        "distance_travelled": 0, "shots_fired": 0, "headshots": 0,
        "wins_teams": 0, "kills_teams": 0, "deaths_teams": 0, "killstreaks_teams": 0,
        "kills_dm_teams": 0, "distance_travelled_teams": 0, "shots_fired_teams": 0, "headshots_teams": 0,
        "wins_solo_tourney": 0, "kills_solo_tourney": 0, "deaths_solo_tourney": 0,
        "killstreaks_solo_tourney": 0, "distance_travelled_solo_tourney": 0,
        "shots_fired_solo_tourney": 0, "headshots_solo_tourney": 0,
        "kills_timeattack": 0, "highest_killstreak": 0,
        "kills_since_update_feb_2017": 0, "kills_since_update_feb_2017_teams": 0,
        "weekly_kills_a": 0, "weekly_kills_b": 0, "monthly_kills_a": 0, "monthly_kills_b": 0,
        "dash_power": 0, "dash_cooldown": 0,
        "barrel": "Standard", "case": "Standard", "killsound": "Standard", "muzzle": "Standard",
        "sight": "Standard", "trigger": "Standard", "beam": "Standard", "hat": "None",
        "armor": "Standard", "boots": "Standard", "leggings": "Standard",
        "selectedKillPrefix": "Standard", "packages": ["sight.standard", "muzzle.standard"],
        "instantRespawn": False, "showKillPrefix": True, "compass_selected": True,
        "enable_sound": True, "showDashCooldown": True, "alternativeGunCooldownIndicator": False,
        "messageYour Deaths": True, "messageYour Kills": True, "messageCoin Messages": True,
        "messageOthers' Kills/deaths": True, "messageKillstreaks": True,
        "messageMulti-kills": True, "messagePowerup Collections": True,
        "votes_Apex": 0, "votes_Apex II": 0, "votes_Ascended": 0, "votes_Belmorn": 0,
        "votes_Cold_War": 0, "votes_Demonic": 0, "votes_Depths": 0, "votes_DigSite": 0,
        "votes_DigSite2": 0, "votes_Fryst": 0, "votes_Lost_World": 0, "votes_Martian": 0,
        "votes_Reactor": 0, "votes_Sero": 0,
    }
    s.update(base)
    return s


def demo_quake_players() -> list[dict]:
    now = int(time.time() * 1000)
    rows = [
        {
            "uuid": "11111111-1111-4111-8111-111111111111", "name": "PitPandaFan", "rank": "MVP_PLUS",
            "stats": {
                "coins": 185420, "wins": 128, "kills": 4210, "deaths": 1180, "killstreaks": 310,
                "kills_dm": 512, "distance_travelled": 1240800, "shots_fired": 8450, "headshots": 1650,
                "wins_teams": 64, "kills_teams": 2140, "deaths_teams": 720, "killstreaks_teams": 180,
                "kills_dm_teams": 240, "distance_travelled_teams": 620000, "shots_fired_teams": 4300,
                "headshots_teams": 820, "wins_solo_tourney": 12, "kills_solo_tourney": 340,
                "deaths_solo_tourney": 95, "killstreaks_solo_tourney": 22,
                "distance_travelled_solo_tourney": 90000, "shots_fired_solo_tourney": 700,
                "headshots_solo_tourney": 120, "kills_timeattack": 45, "highest_killstreak": 18,
                "kills_since_update_feb_2017": 3800, "kills_since_update_feb_2017_teams": 1900,
                "weekly_kills_a": 120, "weekly_kills_b": 30, "monthly_kills_a": 450, "monthly_kills_b": 90,
                "dash_power": 3, "dash_cooldown": 2,
                "barrel": "Reinforced", "case": "Crate", "killsound": "Ding", "muzzle": "Flaming",
                "sight": "Dot", "trigger": "Rapid", "beam": "Red", "hat": "Top Hat",
                "armor": "Diamond", "boots": "Diamond", "leggings": "Diamond",
                "selectedKillPrefix": "§c[Quake]", "packages": ["sight.dot", "muzzle.flaming", "hat.tophat"],
                "instantRespawn": True, "showKillPrefix": True, "compass_selected": True,
                "enable_sound": True, "showDashCooldown": True, "alternativeGunCooldownIndicator": False,
                "votes_Apex": 40, "votes_Apex II": 18, "votes_Ascended": 25, "votes_Belmorn": 9,
                "votes_Cold_War": 31, "votes_Demonic": 12, "votes_Depths": 17, "votes_DigSite": 22,
                "votes_DigSite2": 8, "votes_Fryst": 14, "votes_Lost_World": 11, "votes_Martian": 6,
                "votes_Reactor": 19, "votes_Sero": 15,
            },
        },
        {
            "uuid": "22222222-2222-4222-8222-222222222222", "name": "DemoKnight", "rank": "MVP",
            "stats": {
                "coins": 42180, "wins": 34, "kills": 980, "deaths": 410, "killstreaks": 74,
                "kills_dm": 96, "distance_travelled": 318000, "shots_fired": 2410, "headshots": 310,
                "wins_teams": 21, "kills_teams": 640, "deaths_teams": 280, "killstreaks_teams": 48,
                "kills_dm_teams": 55, "distance_travelled_teams": 190000, "shots_fired_teams": 1480,
                "headshots_teams": 190, "wins_solo_tourney": 2, "kills_solo_tourney": 48,
                "deaths_solo_tourney": 22, "killstreaks_solo_tourney": 5,
                "distance_travelled_solo_tourney": 14000, "shots_fired_solo_tourney": 120,
                "headshots_solo_tourney": 18, "kills_timeattack": 11, "highest_killstreak": 9,
                "kills_since_update_feb_2017": 850, "kills_since_update_feb_2017_teams": 560,
                "weekly_kills_a": 26, "weekly_kills_b": 4, "monthly_kills_a": 110, "monthly_kills_b": 21,
                "dash_power": 1, "dash_cooldown": 1,
                "barrel": "Standard", "case": "Standard", "killsound": "Standard", "muzzle": "Standard",
                "sight": "Cross", "trigger": "Standard", "beam": "Blue", "hat": "None",
                "armor": "Iron", "boots": "Iron", "leggings": "Iron",
                "selectedKillPrefix": "Standard", "packages": ["sight.cross"],
                "instantRespawn": False, "showKillPrefix": False, "compass_selected": True,
                "enable_sound": True, "showDashCooldown": False, "alternativeGunCooldownIndicator": True,
                "votes_Apex": 12, "votes_Apex II": 3, "votes_Ascended": 5, "votes_Belmorn": 2,
                "votes_Cold_War": 9, "votes_Demonic": 4, "votes_Depths": 6, "votes_DigSite": 7,
                "votes_DigSite2": 1, "votes_Fryst": 3, "votes_Lost_World": 2, "votes_Martian": 1,
                "votes_Reactor": 4, "votes_Sero": 5,
            },
        },
        {
            "uuid": "33333333-3333-4333-8333-333333333333", "name": "MysticCollector", "rank": "MVP_PLUS",
            "stats": {
                "coins": 712340, "wins": 412, "kills": 15840, "deaths": 3920, "killstreaks": 1120,
                "kills_dm": 1850, "distance_travelled": 5240000, "shots_fired": 31200, "headshots": 6480,
                "wins_teams": 188, "kills_teams": 7210, "deaths_teams": 2140, "killstreaks_teams": 610,
                "kills_dm_teams": 880, "distance_travelled_teams": 2480000, "shots_fired_teams": 15200,
                "headshots_teams": 2910, "wins_solo_tourney": 44, "kills_solo_tourney": 1280,
                "deaths_solo_tourney": 310, "killstreaks_solo_tourney": 88,
                "distance_travelled_solo_tourney": 380000, "shots_fired_solo_tourney": 2600,
                "headshots_solo_tourney": 510, "kills_timeattack": 188, "highest_killstreak": 34,
                "kills_since_update_feb_2017": 14200, "kills_since_update_feb_2017_teams": 6800,
                "weekly_kills_a": 310, "weekly_kills_b": 72, "monthly_kills_a": 1280, "monthly_kills_b": 260,
                "dash_power": 5, "dash_cooldown": 4,
                "barrel": "Golden", "case": "Golden", "killsound": "Bell", "muzzle": "Golden",
                "sight": "Star", "trigger": "Golden", "beam": "Gold", "hat": "Crown",
                "armor": "Golden", "boots": "Golden", "leggings": "Golden",
                "selectedKillPrefix": "§6[Collector]", "packages": ["sight.star", "muzzle.golden", "hat.crown", "beam.gold"],
                "instantRespawn": True, "showKillPrefix": True, "compass_selected": True,
                "enable_sound": True, "showDashCooldown": True, "alternativeGunCooldownIndicator": False,
                "votes_Apex": 140, "votes_Apex II": 62, "votes_Ascended": 88, "votes_Belmorn": 35,
                "votes_Cold_War": 104, "votes_Demonic": 44, "votes_Depths": 58, "votes_DigSite": 77,
                "votes_DigSite2": 29, "votes_Fryst": 48, "votes_Lost_World": 39, "votes_Martian": 22,
                "votes_Reactor": 66, "votes_Sero": 51,
            },
        },
    ]
    out = []
    for row in rows:
        stats = _demo_quake_stats(row["stats"])
        out.append({
            "uuid": row["uuid"], "name": row["name"], "displayname": row["name"],
            "formattedName": row["name"], "rank": row["rank"], "online": False, "gameType": "",
            "lastLogin": now - 5 * 3600_000, "lastLogout": now - 4 * 3600_000,
            "mostRecentGameType": "QUAKECRAFT", "networkExp": 4820000, "achievementPoints": 2450,
            "karma": 128000, "stats": stats, "hasPlayed": True, "isDemo": True,
            "source": "demo", "sources": ["demo"], "updatedAt": now,
        })
    return out


def demo_quake_player(ident: str) -> dict | None:
    key = (ident or "").strip().lower()
    for p in demo_quake_players():
        if key in (p["name"].lower(), p["uuid"].lower(), p["uuid"].replace("-", "")):
            return p
    return None


def seed_demo(conn):
    now = int(time.time() * 1000)
    players = demo_players()
    for data in players:
        save_player(conn, data, is_demo=True)
        conn.execute("DELETE FROM snapshots WHERE uuid = ?", (data["uuid"],))
        for factor, ago in ((0.84, 3 * 86400_000), (0.91, 2 * 86400_000), (0.97, 86400_000), (1.0, 0)):
            snap = make_snapshot(data, now - ago, factor=factor)
            conn.execute(
                "INSERT INTO snapshots (uuid, ts, data) VALUES (?, ?, ?)",
                (data["uuid"], snap["ts"], json.dumps(snap)),
            )
    for qp in demo_quake_players():
        conn.execute("DELETE FROM quake_snapshots WHERE uuid = ?", (qp["uuid"],))
        for factor, ago in ((0.82, 4 * 86400_000), (0.90, 3 * 86400_000), (0.96, 86400_000), (1.0, 0)):
            scaled = {k: (round(v * factor) if isinstance(v, int) else v) for k, v in qp["stats"].items()}
            save_quake_snapshot(conn, qp["uuid"], qp["name"], scaled, now - ago)
    seed_demo_events(conn, players, now)
    seed_demo_presence(conn, players, now)
    conn.commit()


def seed_demo_presence(conn, players, now):
    """Give demo players a few plausible online sessions."""
    day = 86400_000
    for i, p in enumerate(players):
        uuid = p["uuid"]
        conn.execute("DELETE FROM presence_sessions WHERE uuid = ?", (uuid,))
        conn.execute("DELETE FROM presence_state WHERE uuid = ?", (uuid,))
        sessions = [
            (now - 2 * day - 3 * 3600_000, now - 2 * day - 1 * 3600_000, "demo"),
            (now - day - 5 * 3600_000, now - day - 2 * 3600_000, "demo"),
        ]
        if i == 0:
            sessions.append((now - 4 * 3600_000, now - 2 * 3600_000, "demo"))
        for s, e, src in sessions:
            conn.execute(
                "INSERT INTO presence_sessions (uuid, start_ts, end_ts, last_seen_ts, source) VALUES (?, ?, ?, ?, ?)",
                (uuid, s, e, e, src),
            )
        last_online = max(e for _s, e, _src in sessions)
        conn.execute(
            "INSERT INTO presence_state (uuid, online, last_checked, last_online_ts, last_logout_ts) VALUES (?, 0, ?, ?, ?)",
            (uuid, now, last_online, last_online),
        )


def seed_demo_events(conn, players, now):
    """Craft a believable item-history timeline for the demo items."""
    by_nonce = {}
    uuid_by_name = {}
    for p in players:
        uuid_by_name[p["name"]] = p["uuid"]
        for it in p.get("mystics") or []:
            if it.get("nonce") is not None:
                by_nonce[str(it["nonce"])] = it
    day = 86400_000

    def state_for(nonce, lore=None, enchants=None):
        base = item_state(by_nonce[nonce])
        if lore is not None:
            base["lore"] = lore
        if enchants is not None:
            base["enchants"] = enchants
        return base, item_state_hash(base)

    for nonce in by_nonce:
        conn.execute("DELETE FROM item_events WHERE nonce = ?", (nonce,))

    def add(nonce, ts, event, owner, state, shash, prev_state=None, prev_owner=None, last_seen=None):
        conn.execute(
            """INSERT INTO item_events (nonce, ts, last_seen_ts, event, uuid, player_name, prev_uuid, prev_player_name, state, prev_state, state_hash)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                nonce, ts, last_seen if last_seen is not None else ts, event,
                uuid_by_name[owner], owner,
                uuid_by_name[prev_owner] if prev_owner else None, prev_owner,
                json.dumps(state, ensure_ascii=False),
                json.dumps(prev_state, ensure_ascii=False) if prev_state else None,
                shash,
            ),
        )

    # 100001: upgraded by DemoKnight, then traded to PitPandaFan
    old_sword = [
        "\u00a77Lives: \u00a7a5\u00a77/5", "\u00a77Tier: \u00a7dII", "\u00a79Melee Enchants",
        "\u00a7cGamble II", "\u00a7cCombo: Heal II", "\u00a77Nonce: \u00a7e100001",
    ]
    s_old, h_old = state_for(
        "100001", lore=old_sword,
        enchants=[{"key": "melee_gamble", "tier": 2}, {"key": "melee_combo_heal", "tier": 2}],
    )
    s_now, h_now = state_for("100001")
    add("100001", now - 6 * day, "first_seen", "DemoKnight", s_old, h_old, last_seen=now - 5 * day - 1000)
    add("100001", now - 5 * day, "state_change", "DemoKnight", s_now, h_now, prev_state=s_old, prev_owner="DemoKnight", last_seen=now - 2 * day - 1000)
    add("100001", now - 2 * day, "owner_change", "PitPandaFan", s_now, h_now, prev_state=s_now, prev_owner="DemoKnight", last_seen=now)

    # 100002: traded from MysticCollector to PitPandaFan
    s_bow, h_bow = state_for("100002")
    add("100002", now - 4 * day, "first_seen", "MysticCollector", s_bow, h_bow, last_seen=now - day - 1000)
    add("100002", now - day, "owner_change", "PitPandaFan", s_bow, h_bow, prev_state=s_bow, prev_owner="MysticCollector", last_seen=now)

    # 100003: used by PitPandaFan (lives dropped)
    s_pants_now, h_pants_now = state_for("100003")
    pants_old = list(s_pants_now["lore"])
    pants_old[0] = "\u00a77Lives: \u00a7a3\u00a77/5"
    s_pants_old, h_pants_old = state_for("100003", lore=pants_old)
    add("100003", now - 8 * day, "first_seen", "PitPandaFan", s_pants_old, h_pants_old, last_seen=now - 3 * day - 1000)
    add("100003", now - 3 * day, "state_change", "PitPandaFan", s_pants_now, h_pants_now, prev_state=s_pants_old, prev_owner="PitPandaFan", last_seen=now)

    # 100004: perun sword sitting in PitPandaFan's ender chest (lives dropped)
    s_perun_now, h_perun_now = state_for("100004")
    perun_old = list(s_perun_now["lore"])
    perun_old[0] = "\u00a77Lives: \u00a7a5\u00a77/2"
    s_perun_old, h_perun_old = state_for("100004", lore=perun_old)
    add("100004", now - 10 * day, "first_seen", "PitPandaFan", s_perun_old, h_perun_old, last_seen=now - 7 * day - 1000)
    add("100004", now - 7 * day, "state_change", "PitPandaFan", s_perun_now, h_perun_now, prev_state=s_perun_old, prev_owner="PitPandaFan", last_seen=now)

    # 100005..100007: single-owner items
    for nonce, owner, age in (("100005", "DemoKnight", 3), ("100006", "MysticCollector", 4), ("100007", "MysticCollector", 5)):
        st, sh = state_for(nonce)
        add(nonce, now - age * day, "first_seen", owner, st, sh, last_seen=now)


# ---------------------------------------------------------------------------
# Online presence tracking (sessions observed while this server is running)
# ---------------------------------------------------------------------------

def record_presence(conn, uuid: str, online: bool, ts: int | None = None, source: str = "", last_logout_ts=None):
    if not uuid:
        return
    ts = ts or int(time.time() * 1000)
    open_row = conn.execute(
        "SELECT * FROM presence_sessions WHERE uuid = ? AND end_ts IS NULL ORDER BY id DESC LIMIT 1",
        (uuid,),
    ).fetchone()
    if online:
        if open_row:
            conn.execute("UPDATE presence_sessions SET last_seen_ts = ? WHERE id = ?", (ts, open_row["id"]))
        else:
            conn.execute(
                "INSERT INTO presence_sessions (uuid, start_ts, end_ts, last_seen_ts, source) VALUES (?, ?, NULL, ?, ?)",
                (uuid, ts, ts, source),
            )
        conn.execute(
            """INSERT INTO presence_state (uuid, online, last_checked, last_online_ts, last_logout_ts)
               VALUES (?, 1, ?, ?, NULL)
               ON CONFLICT(uuid) DO UPDATE SET online = 1, last_checked = excluded.last_checked,
                   last_online_ts = excluded.last_online_ts""",
            (uuid, ts, ts),
        )
    else:
        end = None
        if open_row:
            end = max(int(open_row["last_seen_ts"] or ts), int(open_row["start_ts"]))
            conn.execute("UPDATE presence_sessions SET end_ts = ? WHERE id = ?", (end, open_row["id"]))
        conn.execute(
            """INSERT INTO presence_state (uuid, online, last_checked, last_online_ts, last_logout_ts)
               VALUES (?, 0, ?, ?, ?)
               ON CONFLICT(uuid) DO UPDATE SET online = 0, last_checked = excluded.last_checked,
                   last_logout_ts = COALESCE(excluded.last_logout_ts, presence_state.last_logout_ts),
                   last_online_ts = COALESCE(presence_state.last_online_ts, excluded.last_online_ts)""",
            (uuid, ts, end if open_row else None, last_logout_ts or (end if open_row else None)),
        )


def get_presence(conn, uuid: str) -> dict:
    st = conn.execute("SELECT * FROM presence_state WHERE uuid = ?", (uuid,)).fetchone()
    rows = conn.execute(
        "SELECT * FROM presence_sessions WHERE uuid = ? ORDER BY start_ts DESC LIMIT 100", (uuid,)
    ).fetchall()
    sessions = []
    total = 0
    for r in rows:
        start = int(r["start_ts"])
        end = r["end_ts"]
        dur = max(0, int(end if end is not None else (r["last_seen_ts"] or start)) - start)
        total += dur
        sessions.append({
            "id": r["id"], "start": start, "end": end, "lastSeen": r["last_seen_ts"],
            "duration": dur, "source": r["source"], "ongoing": end is None,
        })
    return {
        "online": bool(st["online"]) if st else False,
        "tracked": bool(st),
        "lastChecked": st["last_checked"] if st else None,
        "lastOnline": st["last_online_ts"] if st else None,
        "lastLogout": st["last_logout_ts"] if st else None,
        "sessions": sessions,
        "sessionCount": len(sessions),
        "totalTrackedMs": total,
    }


def poll_online_statuses(limit: int = 20):
    """Check online status of recently tracked players and record sessions."""
    now = int(time.time() * 1000)
    with db_connect() as conn:
        rows = conn.execute(
            """SELECT p.uuid, p.name FROM players p
               LEFT JOIN presence_state s ON s.uuid = p.uuid
               WHERE p.is_demo = 0
               ORDER BY COALESCE(s.last_checked, 0) ASC, p.updated_at DESC
               LIMIT ?""",
            (limit,),
        ).fetchall()
    api_key = get_api_key()
    for r in rows:
        uuid = r["uuid"]
        online = None
        source = ""
        last_logout = None
        try:
            if api_key:
                st = hypixel_get(f"/v2/status?uuid={urllib.parse.quote(uuid)}", api_key)
                session = st.get("session") or {}
                online = bool(session.get("online"))
                source = "hypixel-status"
            else:
                resp = pitpanda_get("/api/bot/profile/" + urllib.parse.quote(uuid), ttl_ms=0)
                data = resp.get("data") if isinstance(resp, dict) else None
                if isinstance(data, dict) and data.get("online") is not None:
                    online = bool(data.get("online"))
                    source = "pitpanda-bot"
                    last_logout = data.get("lastLogout")
        except Exception:
            continue
        if online is None:
            continue
        with db_connect() as conn:
            record_presence(conn, uuid, online, now, source=source, last_logout_ts=last_logout)
            conn.commit()


def start_poller(interval_s: int, limit: int = 20):
    if interval_s <= 0:
        return None

    def loop():
        while True:
            time.sleep(interval_s)
            try:
                poll_online_statuses(limit)
            except Exception as exc:
                print(f"[poller] error: {exc}", file=sys.stderr)

    t = threading.Thread(target=loop, daemon=True, name="pitpanda-poller")
    t.start()
    return t


# ---------------------------------------------------------------------------
# Skins: PNG codec, face/body renderer, multi-provider fetch chain
# ---------------------------------------------------------------------------

MOJANG_SESSION_URL = "https://sessionserver.mojang.com/session/minecraft/profile/"
SKINS_DIR = DATA_DIR / "skins"
SKIN_TTL_MS = 6 * 3600 * 1000
_SKIN_MEM: dict = {}
_RENDER_MEM: dict = {}

# (name, kind, url template). {u} = undashed uuid, {d} = dashed uuid
SKIN_PROVIDERS = [
    ("mojang", "json_mojang", MOJANG_SESSION_URL + "{u}"),
    ("minetools", "json_minetools", "https://api.minetools.eu/profile/{u}"),
    ("playerdb", "json_playerdb", "https://playerdb.co/api/player/minecraft/{u}"),
    ("ashcon", "json_ashcon", "https://api.ashcon.app/mojang/v2/user/{u}"),
    ("mc-heads", "png", "https://mc-heads.net/skin/{u}"),
    ("minotar", "png", "https://minotar.net/skin/{u}"),
    ("visage", "png", "https://visage.surgeplay.com/skin/{u}"),
    ("mineatar", "png", "https://api.mineatar.io/skin/{u}"),
    ("crafthead", "png", "https://crafthead.net/skin/{u}"),
    ("laby", "png", "https://laby.net/texture/profile/skin/{d}.png"),
    ("crafatar", "png", "https://crafatar.com/skins/{u}"),
    ("starlight", "png", "https://starlightskins.lunareclipse.st/api/player/skin/{u}"),
    ("mcapi-ca", "png", "https://mcapi.ca/skin/{u}"),
]

# (name, url template) — image URLs usable directly in an <img> tag
AVATAR_PROVIDERS = [
    ("mc-heads", "https://mc-heads.net/avatar/{u}/{s}"),
    ("minotar-helm", "https://minotar.net/helm/{u}/{s}"),
    ("minotar-avatar", "https://minotar.net/avatar/{u}/{s}"),
    ("visage-face", "https://visage.surgeplay.com/face/{u}"),
    ("crafthead", "https://crafthead.net/avatar/{u}/{s}"),
    ("mineatar-face", "https://api.mineatar.io/face/{u}?scale=4"),
    ("mineatar-head", "https://api.mineatar.io/head/{u}?scale=4"),
    ("mc-heads-head", "https://mc-heads.net/head/{u}/{s}"),
    ("minotar-cube", "https://minotar.net/cube/{u}/{s}"),
    ("laby-head", "https://laby.net/texture/profile/head/{d}.png?size={s}"),
    ("pitpal-face", "https://pitpal.rocks/api/ign/face/{u}"),
    ("crafatar", "https://crafatar.com/avatars/{u}?overlay=true&size={s}"),
    ("crafatar-render", "https://crafatar.com/renders/head/{u}?overlay=true&scale=4"),
    ("minotar-skin", "https://minotar.net/skin/{u}"),
]


def png_decode(data: bytes):
    """Decode an 8-bit non-interlaced PNG into (width, height, [rgba rows])."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    pos = 8
    width = height = color_type = None
    idat = bytearray()
    palette = None
    trns = None
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        ctype = data[pos + 4:pos + 8]
        chunk = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(">IIBBBBB", chunk)
            if bit_depth != 8 or interlace != 0:
                raise ValueError("unsupported PNG format")
        elif ctype == b"PLTE":
            palette = [chunk[i:i + 3] for i in range(0, len(chunk), 3)]
        elif ctype == b"tRNS":
            trns = chunk
        elif ctype == b"IDAT":
            idat += chunk
        elif ctype == b"IEND":
            break
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}.get(color_type)
    if channels is None:
        raise ValueError("unsupported PNG color type")
    raw = zlib.decompress(bytes(idat))
    stride = width * channels
    rows = []
    prev = bytearray(stride)
    p = 0
    for _y in range(height):
        f = raw[p]
        p += 1
        line = bytearray(raw[p:p + stride])
        p += stride
        if f == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 0xFF
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif f == 3:
            for i in range(stride):
                left = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif f == 4:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                b = prev[i]
                c = prev[i - channels] if i >= channels else 0
                pp = a + b - c
                pa, pb, pc = abs(pp - a), abs(pp - b), abs(pp - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
        elif f != 0:
            raise ValueError("bad PNG filter")
        prev = line
        if color_type == 6:
            rows.append(bytes(line))
        elif color_type == 2:
            rgba = bytearray()
            for i in range(0, stride, 3):
                rgba += bytes((line[i], line[i + 1], line[i + 2], 255))
            rows.append(bytes(rgba))
        elif color_type == 0:
            rgba = bytearray()
            for i in range(stride):
                rgba += bytes((line[i], line[i], line[i], 255))
            rows.append(bytes(rgba))
        elif color_type == 4:
            rgba = bytearray()
            for i in range(0, stride, 2):
                rgba += bytes((line[i], line[i], line[i], line[i + 1]))
            rows.append(bytes(rgba))
        elif color_type == 3:
            rgba = bytearray()
            for i in range(stride):
                idx = line[i]
                r, g, b = palette[idx] if palette and idx < len(palette) else (0, 0, 0)
                a = trns[idx] if trns and idx < len(trns) else 255
                rgba += bytes((r, g, b, a))
            rows.append(bytes(rgba))
    return width, height, rows


def png_encode(width: int, height: int, rows) -> bytes:
    def chunk(ctype: bytes, payload: bytes) -> bytes:
        c = struct.pack(">I", len(payload)) + ctype + payload
        return c + struct.pack(">I", zlib.crc32(ctype + payload) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + bytes(r) for r in rows)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def _skin_pixel(rows, w, h, x, y):
    if y < 0 or y >= h or x < 0 or x >= w:
        return (0, 0, 0, 0)
    row = rows[y]
    i = x * 4
    return row[i], row[i + 1], row[i + 2], row[i + 3]


def _blend(base, over):
    if over[3] <= 0:
        return (base[0], base[1], base[2], base[3] if base[3] else 255)
    a = over[3] / 255.0
    return (
        int(over[0] * a + base[0] * (1 - a)),
        int(over[1] * a + base[1] * (1 - a)),
        int(over[2] * a + base[2] * (1 - a)),
        255,
    )


def render_skin_face(skin_bytes: bytes, scale: int = 8) -> bytes:
    """Crop the 8x8 face (+ hat overlay) from a 64x64 skin and scale it up."""
    w, h, rows = png_decode(skin_bytes)
    out = []
    for y in range(8):
        line = bytearray()
        for x in range(8):
            base = _skin_pixel(rows, w, h, 8 + x, 8 + y)
            hat = _skin_pixel(rows, w, h, 40 + x, 8 + y) if (w >= 64 and h >= 64) else (0, 0, 0, 0)
            px = _blend(base, hat)
            line += bytes(px) * scale
        for _ in range(scale):
            out.append(bytes(line))
    return png_encode(8 * scale, 8 * scale, out)


def render_skin_body(skin_bytes: bytes, scale: int = 6) -> bytes:
    """Compose a front-facing full-body render (16x32) from a 64x64/64x32 skin."""
    w, h, rows = png_decode(skin_bytes)
    legacy = h < 64
    grid = [[(0, 0, 0, 0)] * 16 for _ in range(32)]

    def place(base, over, dx, dy, mirror_from=None):
        for y in range(base[3]):
            for x in range(base[2]):
                if mirror_from is not None:
                    src_x = mirror_from[0] + (mirror_from[2] - 1 - x)
                    b = _skin_pixel(rows, w, h, src_x, mirror_from[1] + y)
                    o = (0, 0, 0, 0)
                else:
                    b = _skin_pixel(rows, w, h, base[0] + x, base[1] + y)
                    o = _skin_pixel(rows, w, h, over[0] + x, over[1] + y) if (not legacy and over) else (0, 0, 0, 0)
                grid[dy + y][dx + x] = _blend(b, o)

    # head
    place((8, 8, 8, 8), (40, 8, 8, 8), 4, 0)
    # body
    place((20, 20, 8, 12), (20, 36, 8, 12), 4, 8)
    # right arm (viewer left) + left arm (viewer right)
    place((44, 20, 4, 12), (44, 36, 4, 12), 0, 8)
    if legacy:
        place((44, 20, 4, 12), None, 12, 8, mirror_from=(44, 20, 4, 12))
    else:
        place((36, 52, 4, 12), (52, 52, 4, 12), 12, 8)
    # right leg + left leg
    place((4, 20, 4, 12), (4, 36, 4, 12), 4, 20)
    if legacy:
        place((4, 20, 4, 12), None, 8, 20, mirror_from=(4, 20, 4, 12))
    else:
        place((20, 52, 4, 12), (4, 52, 4, 12), 8, 20)

    out = []
    for y in range(32):
        line = bytearray()
        for x in range(16):
            r, g, b, a = grid[y][x]
            line += bytes((r, g, b, a)) * scale
        for _ in range(scale):
            out.append(bytes(line))
    return png_encode(16 * scale, 32 * scale, out)


def _http_bytes(url: str, timeout: int = 8) -> bytes:
    req = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept": "image/png,application/json,*/*"}
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _valid_skin_png(data: bytes) -> bool:
    if not data or len(data) < 100 or data[:8] != b"\x89PNG\r\n\x1a\n":
        return False
    try:
        w, h, _rows = png_decode(data)
        return w >= 64 and h >= 32
    except Exception:
        return False


def _extract_skin_url(kind: str, j: dict):
    if kind == "json_mojang":
        for prop in j.get("properties") or []:
            if prop.get("name") == "textures":
                tex = json.loads(base64.b64decode(prop.get("value") or "").decode("utf-8", "replace"))
                return ((tex.get("textures") or {}).get("SKIN") or {}).get("url")
    elif kind == "json_minetools":
        return (((j.get("decoded") or {}).get("textures") or {}).get("SKIN") or {}).get("url")
    elif kind == "json_playerdb":
        return ((j.get("data") or {}).get("player") or {}).get("skin_texture")
    elif kind == "json_ashcon":
        return ((j.get("textures") or {}).get("skin") or {}).get("url")
    return None


def fetch_skin(uuid: str, refresh: bool = False):
    """Return (png_bytes, provider_name) using a chain of providers, cached on disk."""
    u = (uuid or "").replace("-", "").lower()
    now = int(time.time() * 1000)
    cache_path = SKINS_DIR / f"{u}.png"
    if not refresh and u in _SKIN_MEM:
        ts, prov, data = _SKIN_MEM[u]
        if now - ts < SKIN_TTL_MS:
            return data, prov
    if not refresh and cache_path.exists():
        try:
            if now - int(cache_path.stat().st_mtime * 1000) < SKIN_TTL_MS:
                data = cache_path.read_bytes()
                if _valid_skin_png(data):
                    _SKIN_MEM[u] = (now, "cache", data)
                    return data, "cache"
        except Exception:
            pass
    errors = []
    for name, kind, tmpl in SKIN_PROVIDERS:
        url = tmpl.format(u=u, d=dash_uuid(u))
        try:
            if kind == "png":
                data = _http_bytes(url)
            else:
                j = json.loads(_http_bytes(url).decode("utf-8", "replace"))
                tex_url = _extract_skin_url(kind, j)
                if not tex_url:
                    raise RuntimeError("no texture url")
                data = _http_bytes(tex_url)
            if not _valid_skin_png(data):
                raise RuntimeError("not a valid skin PNG")
            try:
                SKINS_DIR.mkdir(parents=True, exist_ok=True)
                cache_path.write_bytes(data)
            except Exception:
                pass
            _SKIN_MEM[u] = (now, name, data)
            try:
                with db_connect() as conn:
                    record_own_skin(conn, u, data, source=f"local:{name}")
            except Exception:
                pass
            return data, name
        except Exception as exc:
            errors.append(f"{name}: {type(exc).__name__}")
            continue
    if cache_path.exists():
        try:
            data = cache_path.read_bytes()
            if _valid_skin_png(data):
                return data, "stale-cache"
        except Exception:
            pass
    raise RuntimeError("Could not fetch skin from any provider (" + ", ".join(errors) + ")")


def get_face_png(uuid: str) -> bytes:
    key = ("face", uuid.replace("-", "").lower())
    if key in _RENDER_MEM:
        return _RENDER_MEM[key]
    skin, _prov = fetch_skin(uuid)
    png = render_skin_face(skin)
    _RENDER_MEM[key] = png
    return png


def get_body_png(uuid: str) -> bytes:
    key = ("body", uuid.replace("-", "").lower())
    if key in _RENDER_MEM:
        return _RENDER_MEM[key]
    skin, _prov = fetch_skin(uuid)
    png = render_skin_body(skin)
    _RENDER_MEM[key] = png
    return png


# ---------------------------------------------------------------------------
# Skin history aggregation (Mojang + Mineskin + MinecraftAPI.net + MCProfiles + local observations)
# ---------------------------------------------------------------------------

SKIN_HISTORY_DIR = DATA_DIR / "skins" / "history"
HISTORY_TTL_MS = 60 * 60 * 1000
_HISTORY_LAST_REFRESH: dict = {}


def _hash_hex(data: bytes) -> str:
    """Content hash of a skin: hash of decoded pixels, so re-encoded PNGs of the same skin merge."""
    try:
        w, h, rows = png_decode(data)
        hsh = hashlib.sha256()
        hsh.update(f"{w}x{h}:".encode())
        for row in rows:
            hsh.update(row)
        return hsh.hexdigest()
    except Exception:
        return hashlib.sha256(data).hexdigest()


def _store_history_skin(png: bytes) -> str:
    h = _hash_hex(png)
    try:
        SKIN_HISTORY_DIR.mkdir(parents=True, exist_ok=True)
        path = SKIN_HISTORY_DIR / f"{h}.png"
        if not path.exists():
            path.write_bytes(png)
    except Exception:
        pass
    return h


def load_history_skin(h: str) -> bytes | None:
    if not re.fullmatch(r"[0-9a-f]{64}", h or ""):
        return None
    path = SKIN_HISTORY_DIR / f"{h}.png"
    if path.exists():
        return path.read_bytes()
    return None


def upsert_skin_history(conn, uuid: str, h: str, texture_id=None, model=None,
                        first_seen=None, last_seen=None, changed_at=None, source=None):
    uuid = dash_uuid(uuid)
    row = conn.execute("SELECT * FROM skin_history WHERE uuid = ? AND hash = ?", (uuid, h)).fetchone()
    if row is None:
        conn.execute(
            """INSERT INTO skin_history (uuid, hash, texture_id, model, first_seen, last_seen, changed_at, sources)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (uuid, h, texture_id, model, first_seen, last_seen, changed_at,
             json.dumps([source] if source else [])),
        )
        return
    try:
        sources = set(json.loads(row["sources"] or "[]"))
    except Exception:
        sources = set()
    if source:
        sources.add(source)

    def pick_min(a, b):
        vals = [v for v in (a, b) if v is not None]
        return min(vals) if vals else None

    def pick_max(a, b):
        vals = [v for v in (a, b) if v is not None]
        return max(vals) if vals else None

    conn.execute(
        """UPDATE skin_history SET texture_id = COALESCE(?, texture_id), model = COALESCE(?, model),
               first_seen = ?, last_seen = ?, changed_at = COALESCE(?, changed_at), sources = ?
           WHERE uuid = ? AND hash = ?""",
        (
            texture_id, model,
            pick_min(row["first_seen"], first_seen),
            pick_max(row["last_seen"], last_seen),
            changed_at, json.dumps(sorted(sources)), uuid, h,
        ),
    )


def upsert_name_history(conn, uuid: str, name: str, changed_at=None, source=None):
    if not name:
        return
    uuid = dash_uuid(uuid)
    row = conn.execute("SELECT * FROM name_history WHERE uuid = ? AND name = ?", (uuid, name)).fetchone()
    if row is None:
        conn.execute(
            "INSERT INTO name_history (uuid, name, changed_at, sources) VALUES (?, ?, ?, ?)",
            (uuid, name, changed_at, json.dumps([source] if source else [])),
        )
        return
    try:
        sources = set(json.loads(row["sources"] or "[]"))
    except Exception:
        sources = set()
    if source:
        sources.add(source)
    conn.execute(
        "UPDATE name_history SET changed_at = COALESCE(changed_at, ?), sources = ? WHERE uuid = ? AND name = ?",
        (changed_at, json.dumps(sorted(sources)), uuid, name),
    )


def record_own_skin(conn, uuid: str, png: bytes, source: str = "local"):
    try:
        h = _store_history_skin(png)
        now = int(time.time() * 1000)
        upsert_skin_history(conn, uuid, h, first_seen=now, last_seen=now, changed_at=now, source=source)
        conn.commit()
    except Exception:
        pass


def _download_skin_bytes(url: str) -> bytes:
    data = _http_bytes(url, timeout=10)
    if not _valid_skin_png(data):
        raise RuntimeError("not a valid skin PNG")
    return data


def _texture_id_from_url(url: str) -> str | None:
    if not url:
        return None
    m = re.search(r"/texture/([0-9a-fA-F]{20,64})", url)
    return m.group(1).lower() if m else None


def refresh_skin_history(conn, uuid: str, refresh: bool = False) -> dict:
    """Aggregate skin history from external sources + local observations into SQLite."""
    uuid = dash_uuid(uuid)
    now = int(time.time() * 1000)
    last = _HISTORY_LAST_REFRESH.get(uuid, 0)
    if not refresh and now - last < HISTORY_TTL_MS:
        return {"refreshed": False, "used": [], "failed": []}

    used = []
    failed = []

    # current skin from our provider chain (also records a local observation)
    current_png = None
    try:
        current_png, prov = fetch_skin(uuid)
        record_own_skin(conn, uuid, current_png, source=f"local:{prov}")
        used.append("local")
    except Exception as exc:
        failed.append(f"local: {type(exc).__name__}")

    und = uuid.replace("-", "")

    # 0. Crafty.gg (skins with embedded base64 PNGs + changed_at timestamps, username history)
    try:
        req = urllib.request.Request("https://api.crafty.gg/api/v2/players/" + uuid,
                                     headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            cj = json.loads(resp.read().decode("utf-8", "replace"))
        cd = cj.get("data") if isinstance(cj, dict) else None
        if isinstance(cd, dict):
            for sk in cd.get("skins") or []:
                tex = sk.get("texture")
                if not tex:
                    continue
                try:
                    png = base64.b64decode(tex)
                    if not _valid_skin_png(png):
                        continue
                except Exception:
                    continue
                h = _store_history_skin(png)
                upsert_skin_history(
                    conn, uuid, h, texture_id=sk.get("hash"),
                    model="slim" if sk.get("slim") else "classic",
                    first_seen=parse_iso_ms(sk.get("created_at")),
                    changed_at=parse_iso_ms(sk.get("changed_at")),
                    source="crafty.gg",
                )
            for nm in cd.get("usernames") or []:
                upsert_name_history(conn, uuid, nm.get("username"), parse_iso_ms(nm.get("changed_at")), "crafty.gg")
            used.append("crafty.gg")
        else:
            failed.append("crafty.gg: no data")
    except Exception as exc:
        failed.append(f"crafty.gg: {type(exc).__name__}")

    # 1. Mineskin
    try:
        req = urllib.request.Request("https://mineskin.eu/history/" + und + ".json",
                                     headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
        for sk in data.get("skins") or []:
            url = sk.get("url")
            if not url:
                continue
            try:
                png = _download_skin_bytes(url)
            except Exception:
                continue
            h = _store_history_skin(png)
            upsert_skin_history(
                conn, uuid, h, texture_id=sk.get("texture"),
                model="slim" if sk.get("slim") else "classic",
                first_seen=parse_iso_ms(sk.get("first_seen")),
                last_seen=parse_iso_ms(sk.get("last_seen")),
                source="mineskin.eu",
            )
        for nm in data.get("names") or []:
            upsert_name_history(conn, uuid, nm.get("name"), parse_iso_ms(nm.get("changed_at")), "mineskin.eu")
        used.append("mineskin.eu")
    except Exception as exc:
        failed.append(f"mineskin.eu: {type(exc).__name__}")

    # 2. MinecraftAPI.net
    try:
        req = urllib.request.Request("https://api.minecraftapi.net/v3/profile/" + uuid,
                                     headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
        for sk in data.get("skin_history") or []:
            url = sk.get("url")
            if not url:
                continue
            try:
                png = _download_skin_bytes(url)
            except Exception:
                continue
            h = _store_history_skin(png)
            upsert_skin_history(
                conn, uuid, h, model=sk.get("model"),
                first_seen=parse_iso_ms(sk.get("first_seen_at")),
                changed_at=parse_iso_ms(sk.get("changed_at")),
                last_seen=now if sk.get("active") else None,
                source="minecraftapi.net",
            )
        for nm in data.get("name_history") or []:
            upsert_name_history(conn, uuid, nm.get("name"), parse_iso_ms(nm.get("changed_at")), "minecraftapi.net")
        used.append("minecraftapi.net")
    except Exception as exc:
        failed.append(f"minecraftapi.net: {type(exc).__name__}")

    # 3. MCProfiles
    try:
        req = urllib.request.Request("https://mcprofiles.me/api/player/" + uuid,
                                     headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = (json.loads(resp.read().decode("utf-8", "replace")) or {}).get("data") or {}
        for sk in data.get("skinHistory") or []:
            url = sk.get("skinTextureUrl")
            if not url:
                continue
            try:
                png = _download_skin_bytes(url)
            except Exception:
                continue
            h = _store_history_skin(png)
            upsert_skin_history(
                conn, uuid, h, texture_id=_texture_id_from_url(url),
                model=sk.get("modelType"),
                first_seen=parse_iso_ms(sk.get("observedAt")),
                source="mcprofiles.me",
            )
        for nm in data.get("usernameHistory") or []:
            upsert_name_history(conn, uuid, nm.get("username"), parse_iso_ms(nm.get("observedAt")), "mcprofiles.me")
        used.append("mcprofiles.me")
    except Exception as exc:
        failed.append(f"mcprofiles.me: {type(exc).__name__}")

    # 5. NameMC (Cloudflare-protected; attempted best-effort)
    try:
        req = urllib.request.Request("https://namemc.com/profile/" + uuid, headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9",
        })
        with urllib.request.urlopen(req, timeout=8) as resp:
            html = resp.read().decode("utf-8", "replace")
        if "Just a moment" in html or "challenge" in html[:2000].lower():
            raise RuntimeError("Cloudflare challenge")
        tex_ids = re.findall(r"/texture/([0-9a-fA-F]{20,64})", html)
        for tid in dict.fromkeys(tex_ids):
            try:
                png = _download_skin_bytes("https://textures.minecraft.net/texture/" + tid)
            except Exception:
                continue
            h = _store_history_skin(png)
            upsert_skin_history(conn, uuid, h, texture_id=tid, source="namemc.com")
        used.append("namemc.com")
    except Exception as exc:
        failed.append(f"namemc.com: {type(exc).__name__}")

    # 6. names.amplitudes.me (username + skin history with texture hashes and dates)
    try:
        req = urllib.request.Request("https://names.amplitudes.me/api/history/" + uuid,
                                     headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            aj = json.loads(resp.read().decode("utf-8", "replace"))
        for sk in aj.get("skin_history") or []:
            tid = sk.get("hash")
            if not tid:
                continue
            try:
                png = _download_skin_bytes("https://textures.minecraft.net/texture/" + tid)
            except Exception:
                continue
            h = _store_history_skin(png)
            upsert_skin_history(
                conn, uuid, h, texture_id=tid,
                model="slim" if sk.get("slim") else "classic",
                changed_at=parse_iso_ms(sk.get("changed_at")),
                source="names.amplitudes.me",
            )
        for nm in aj.get("username_history") or []:
            upsert_name_history(conn, uuid, nm.get("username"), parse_iso_ms(nm.get("changed_at")), "names.amplitudes.me")
        used.append("names.amplitudes.me")
    except Exception as exc:
        failed.append(f"names.amplitudes.me: {type(exc).__name__}")

    # 7. PitPal name history (names only, no dates)
    try:
        req = urllib.request.Request("https://pitpal.rocks/api/ign/name-history/" + uuid,
                                     headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            pj = json.loads(resp.read().decode("utf-8", "replace"))
        for nm in pj.get("data") or []:
            if isinstance(nm, str):
                upsert_name_history(conn, uuid, nm, None, "pitpal.rocks")
        used.append("pitpal.rocks")
    except Exception as exc:
        failed.append(f"pitpal.rocks: {type(exc).__name__}")

    conn.commit()
    _HISTORY_LAST_REFRESH[uuid] = now
    return {"refreshed": True, "used": used, "failed": failed}


def _hist_crafty(uuid):
    req = urllib.request.Request("https://api.crafty.gg/api/v2/players/" + uuid,
                                 headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        cj = json.loads(resp.read().decode("utf-8", "replace"))
    cd = cj.get("data") if isinstance(cj, dict) else None
    if not isinstance(cd, dict):
        raise RuntimeError("no data")
    out = {"skins": [], "names": []}
    for sk in cd.get("skins") or []:
        tex = sk.get("texture")
        if not tex:
            continue
        try:
            png = base64.b64decode(tex)
            if not _valid_skin_png(png):
                continue
        except Exception:
            continue
        out["skins"].append({
            "png": png, "texture_id": sk.get("hash"), "model": "slim" if sk.get("slim") else "classic",
            "first_seen": parse_iso_ms(sk.get("created_at")), "changed_at": parse_iso_ms(sk.get("changed_at")),
            "last_seen": None,
        })
    for nm in cd.get("usernames") or []:
        out["names"].append({"name": nm.get("username"), "changed_at": parse_iso_ms(nm.get("changed_at"))})
    return out


def _hist_mineskin(und):
    req = urllib.request.Request("https://mineskin.eu/history/" + und + ".json",
                                 headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8", "replace"))
    out = {"skins": [], "names": []}
    for sk in data.get("skins") or []:
        url = sk.get("url")
        if not url:
            continue
        try:
            png = _download_skin_bytes(url)
        except Exception:
            continue
        out["skins"].append({
            "png": png, "texture_id": sk.get("texture"), "model": "slim" if sk.get("slim") else "classic",
            "first_seen": parse_iso_ms(sk.get("first_seen")), "changed_at": None,
            "last_seen": parse_iso_ms(sk.get("last_seen")),
        })
    for nm in data.get("names") or []:
        out["names"].append({"name": nm.get("name"), "changed_at": parse_iso_ms(nm.get("changed_at"))})
    return out


def _hist_minecraftapi(uuid):
    req = urllib.request.Request("https://api.minecraftapi.net/v3/profile/" + uuid,
                                 headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8", "replace"))
    out = {"skins": [], "names": []}
    for sk in data.get("skin_history") or []:
        url = sk.get("url")
        if not url:
            continue
        try:
            png = _download_skin_bytes(url)
        except Exception:
            continue
        out["skins"].append({
            "png": png, "texture_id": None, "model": sk.get("model"),
            "first_seen": parse_iso_ms(sk.get("first_seen_at")), "changed_at": parse_iso_ms(sk.get("changed_at")),
            "last_seen": int(time.time() * 1000) if sk.get("active") else None,
        })
    for nm in data.get("name_history") or []:
        out["names"].append({"name": nm.get("name"), "changed_at": parse_iso_ms(nm.get("changed_at"))})
    return out


def _hist_mcprofiles(uuid):
    req = urllib.request.Request("https://mcprofiles.me/api/player/" + uuid,
                                 headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = (json.loads(resp.read().decode("utf-8", "replace")) or {}).get("data") or {}
    out = {"skins": [], "names": []}
    for sk in data.get("skinHistory") or []:
        url = sk.get("skinTextureUrl")
        if not url:
            continue
        try:
            png = _download_skin_bytes(url)
        except Exception:
            continue
        out["skins"].append({
            "png": png, "texture_id": _texture_id_from_url(url), "model": sk.get("modelType"),
            "first_seen": parse_iso_ms(sk.get("observedAt")), "changed_at": None, "last_seen": None,
        })
    for nm in data.get("usernameHistory") or []:
        out["names"].append({"name": nm.get("username"), "changed_at": parse_iso_ms(nm.get("observedAt"))})
    return out


def _hist_amplitudes(uuid):
    req = urllib.request.Request("https://names.amplitudes.me/api/history/" + uuid,
                                 headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        aj = json.loads(resp.read().decode("utf-8", "replace"))
    out = {"skins": [], "names": []}
    for sk in aj.get("skin_history") or []:
        tid = sk.get("hash")
        if not tid:
            continue
        try:
            png = _download_skin_bytes("https://textures.minecraft.net/texture/" + tid)
        except Exception:
            continue
        out["skins"].append({
            "png": png, "texture_id": tid, "model": "slim" if sk.get("slim") else "classic",
            "first_seen": None, "changed_at": parse_iso_ms(sk.get("changed_at")), "last_seen": None,
        })
    for nm in aj.get("username_history") or []:
        out["names"].append({"name": nm.get("username"), "changed_at": parse_iso_ms(nm.get("changed_at"))})
    return out


def _hist_pitpal(uuid):
    req = urllib.request.Request("https://pitpal.rocks/api/ign/name-history/" + uuid,
                                 headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        pj = json.loads(resp.read().decode("utf-8", "replace"))
    out = {"skins": [], "names": []}
    for nm in pj.get("data") or []:
        if isinstance(nm, str):
            out["names"].append({"name": nm, "changed_at": None})
    return out


def _hist_namemc(uuid):
    req = urllib.request.Request("https://namemc.com/profile/" + uuid, headers={
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9",
    })
    with urllib.request.urlopen(req, timeout=6) as resp:
        html = resp.read().decode("utf-8", "replace")
    if "Just a moment" in html or "challenge" in html[:2000].lower():
        raise RuntimeError("Cloudflare challenge")
    out = {"skins": [], "names": []}
    for tid in dict.fromkeys(re.findall(r"/texture/([0-9a-fA-F]{20,64})", html)):
        try:
            png = _download_skin_bytes("https://textures.minecraft.net/texture/" + tid)
        except Exception:
            continue
        out["skins"].append({"png": png, "texture_id": tid, "model": None, "first_seen": None, "changed_at": None, "last_seen": None})
    return out


def refresh_skin_history(conn, uuid: str, refresh: bool = False) -> dict:
    """Aggregate skin/name history from all sources in parallel, then merge into SQLite."""
    uuid = dash_uuid(uuid)
    now = int(time.time() * 1000)
    last = _HISTORY_LAST_REFRESH.get(uuid, 0)
    if not refresh and now - last < HISTORY_TTL_MS:
        return {"refreshed": False, "used": [], "failed": []}

    used, failed = [], []
    try:
        current_png, prov = fetch_skin(uuid)
        record_own_skin(conn, uuid, current_png, source=f"local:{prov}")
        used.append("local")
    except Exception as exc:
        failed.append(f"local: {type(exc).__name__}")

    und = uuid.replace("-", "")
    tasks = [
        ("crafty.gg", lambda: _hist_crafty(uuid)),
        ("mineskin.eu", lambda: _hist_mineskin(und)),
        ("minecraftapi.net", lambda: _hist_minecraftapi(uuid)),
        ("mcprofiles.me", lambda: _hist_mcprofiles(uuid)),
        ("names.amplitudes.me", lambda: _hist_amplitudes(uuid)),
        ("pitpal.rocks", lambda: _hist_pitpal(uuid)),
        ("namemc.com", lambda: _hist_namemc(uuid)),
    ]
    with ThreadPoolExecutor(max_workers=7) as pool:
        futures = {pool.submit(fn): name for name, fn in tasks}
        for fut in as_completed(futures):
            name = futures[fut]
            try:
                res = fut.result()
            except Exception as exc:
                failed.append(f"{name}: {type(exc).__name__}")
                continue
            try:
                for sk in res.get("skins") or []:
                    h = _store_history_skin(sk["png"])
                    upsert_skin_history(
                        conn, uuid, h, texture_id=sk.get("texture_id"), model=sk.get("model"),
                        first_seen=sk.get("first_seen"), last_seen=sk.get("last_seen"),
                        changed_at=sk.get("changed_at"), source=name,
                    )
                for nm in res.get("names") or []:
                    if nm.get("name"):
                        upsert_name_history(conn, uuid, nm["name"], nm.get("changed_at"), name)
                used.append(name)
            except Exception as exc:
                failed.append(f"{name}: {type(exc).__name__}")

    conn.commit()
    _HISTORY_LAST_REFRESH[uuid] = now
    return {"refreshed": True, "used": used, "failed": failed}


def api_skin_history(ident: str, refresh: bool = False) -> dict:
    ident = (ident or "").strip()
    if not ident:
        return {"success": False, "error": "No player given."}
    uuid = None
    if is_uuid(ident):
        uuid = dash_uuid(ident)
    else:
        try:
            uuid = resolve_uuid(ident)
        except Exception:
            uuid = None
    with db_connect() as conn:
        if uuid is None:
            row = conn.execute("SELECT uuid FROM players WHERE name_lower = ?", (ident.lower(),)).fetchone()
            if row:
                uuid = row["uuid"]
        if uuid is None:
            return {"success": False, "error": f"Could not resolve player {ident!r}."}

        meta = refresh_skin_history(conn, uuid, refresh=refresh)

        current_hash = None
        try:
            cur_png, _prov = fetch_skin(uuid)
            current_hash = _hash_hex(cur_png)
        except Exception:
            pass

        rows = conn.execute("SELECT * FROM skin_history WHERE uuid = ?", (uuid,)).fetchall()
        skins = []
        for r in rows:
            try:
                sources = json.loads(r["sources"] or "[]")
            except Exception:
                sources = []
            skins.append({
                "hash": r["hash"],
                "textureId": r["texture_id"],
                "model": r["model"],
                "firstSeen": r["first_seen"],
                "lastSeen": r["last_seen"],
                "changedAt": r["changed_at"],
                "active": bool(current_hash and r["hash"] == current_hash),
                "sources": sources,
                "skinUrl": "/api/skinhash/" + r["hash"] + ".png",
                "faceUrl": "/api/facehash/" + r["hash"] + ".png",
                "bodyUrl": "/api/bodyhash/" + r["hash"] + ".png",
            })
        skins.sort(key=lambda s: (s["firstSeen"] or s["changedAt"] or 0), reverse=True)

        names = []
        for r in conn.execute("SELECT * FROM name_history WHERE uuid = ?", (uuid,)).fetchall():
            try:
                sources = json.loads(r["sources"] or "[]")
            except Exception:
                sources = []
            names.append({"name": r["name"], "changedAt": r["changed_at"], "sources": sources})
        names.sort(key=lambda n: (n["changedAt"] or 0))

    return {
        "success": True,
        "uuid": uuid,
        "currentHash": current_hash,
        "skins": skins,
        "names": names,
        "providers": {"used": meta.get("used", []), "failed": meta.get("failed", [])},
        "refreshed": meta.get("refreshed", False),
    }


_PITPAL_HIST_LAST: dict = {}


def import_pitpal_history(conn, uuid: str, name: str | None = None):
    """Import PitPal's public playtime-history records as extra snapshot points (1h throttle)."""
    if not uuid or not name:
        return
    now = int(time.time() * 1000)
    if now - _PITPAL_HIST_LAST.get(uuid, 0) < 3600 * 1000:
        return
    _PITPAL_HIST_LAST[uuid] = now
    try:
        req = urllib.request.Request(
            "https://pitpal.rocks/api/ign/playtime-history/" + urllib.parse.quote(uuid),
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            pj = json.loads(resp.read().decode("utf-8", "replace"))
    except Exception:
        return
    rows = pj.get("data") or []
    existing = {r["ts"] for r in conn.execute("SELECT ts FROM snapshots WHERE uuid = ?", (uuid,)).fetchall()}
    added = 0
    for rec in rows:
        if not isinstance(rec, dict):
            continue
        ts = parse_iso_ms(rec.get("recordedAt"))
        if not ts or ts in existing:
            continue
        snap = {
            "ts": ts,
            "kills": int(rec.get("kills") or 0),
            "deaths": 0, "assists": 0,
            "xp": int(rec.get("xp") or 0),
            "gold": round(float(rec.get("gold") or 0), 2),
            "lifetimeGold": None,
            "playtime": int(rec.get("playtime_minutes") or 0),
            "highestStreak": 0, "damageDealt": 0,
            "renown": int(rec.get("current_renown") or 0),
            "tierThrees": 0, "bounty": 0,
            "level": None, "prestige": None,
            "source": "pitpal.rocks",
        }
        conn.execute("INSERT INTO snapshots (uuid, ts, data) VALUES (?, ?, ?)", (uuid, ts, json.dumps(snap)))
        existing.add(ts)
        added += 1
    if added:
        conn.commit()


def get_history_face(h: str) -> bytes:
    key = ("facehash", h)
    if key in _RENDER_MEM:
        return _RENDER_MEM[key]
    png = load_history_skin(h)
    if png is None:
        raise RuntimeError("Unknown skin hash")
    out = render_skin_face(png)
    _RENDER_MEM[key] = out
    return out


def get_history_body(h: str) -> bytes:
    key = ("bodyhash", h)
    if key in _RENDER_MEM:
        return _RENDER_MEM[key]
    png = load_history_skin(h)
    if png is None:
        raise RuntimeError("Unknown skin hash")
    out = render_skin_body(png)
    _RENDER_MEM[key] = out
    return out


# ---------------------------------------------------------------------------
# Similar items (exact enchant match): local cache + PitPanda global item DB
# ---------------------------------------------------------------------------

def _enchant_pairs(enchants) -> frozenset:
    out = set()
    for e in enchants or []:
        if isinstance(e, dict) and e.get("key"):
            try:
                out.add((str(e["key"]), int(e.get("tier") or 0)))
            except Exception:
                out.add((str(e["key"]), 0))
    return frozenset(out)


def _lookup_name_one(u: str):
    """Resolve one UUID to a username: Mojang session server -> Crafty.gg -> PlayerDB."""
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    try:
        req = urllib.request.Request(
            "https://sessionserver.mojang.com/session/minecraft/profile/" + u.replace("-", ""),
            headers=headers,
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
        if data.get("name"):
            return u, data["name"]
    except Exception:
        pass
    try:
        req = urllib.request.Request("https://api.crafty.gg/api/v2/players/" + u, headers=headers)
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
        name = ((data.get("data") or {}).get("username")) if isinstance(data, dict) else None
        if name:
            return u, name
    except Exception:
        pass
    try:
        req = urllib.request.Request("https://playerdb.co/api/player/minecraft/" + u, headers=headers)
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
        name = (((data.get("data") or {}).get("player") or {}).get("username")) if isinstance(data, dict) else None
        if name:
            return u, name
    except Exception:
        pass
    return u, None


def resolve_uuids_to_names(uuids) -> dict:
    """Resolve UUIDs to current usernames (Mojang -> Crafty -> PlayerDB), cached in known_names."""
    now = int(time.time() * 1000)
    out = {}
    missing = []
    with db_connect() as conn:
        for u in uuids:
            if not u:
                continue
            row = conn.execute("SELECT name, updated_at FROM known_names WHERE uuid = ?", (u,)).fetchone()
            if row and row["name"] and now - int(row["updated_at"] or 0) < 24 * 3600 * 1000:
                out[u] = row["name"]
                continue
            prow = conn.execute("SELECT name FROM players WHERE uuid = ?", (u,)).fetchone()
            if prow and prow["name"]:
                out[u] = prow["name"]
                continue
            missing.append(u)

    if missing:
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(_lookup_name_one, missing[:60]))
        with db_connect() as conn:
            for u, name in results:
                if name:
                    out[u] = name
                    conn.execute(
                        """INSERT INTO known_names (uuid, name, updated_at) VALUES (?, ?, ?)
                           ON CONFLICT(uuid) DO UPDATE SET name=excluded.name, updated_at=excluded.updated_at""",
                        (u, name, now),
                    )
            conn.commit()
    return out


def _parse_enchant_param(value: str) -> list:
    out = []
    for part in (value or "").split(","):
        part = part.strip()
        if not part or ":" not in part:
            continue
        key, _sep, tier = part.rpartition(":")
        try:
            t = int(tier)
        except Exception:
            continue
        if key:
            out.append({"key": key, "tier": t})
    return out


def _item_row_to_dict(r) -> dict:
    try:
        ench = json.loads(r["enchants"] or "[]")
    except Exception:
        ench = []
    try:
        meta = r["meta"]
    except Exception:
        meta = None
    try:
        ikey = r["item_key"]
    except Exception:
        ikey = None
    return {
        "uuid": r["uuid"],
        "player": r["player_name"],
        "location": r["location"],
        "itemId": r["item_id"],
        "damage": meta,
        "name": r["name"],
        "lore": (r["lore"] or "").split("\n") if r["lore"] else [],
        "enchants": ench,
        "nonce": r["nonce"],
        "key": ikey or (str(r["nonce"]) if r["nonce"] is not None else None),
        "updatedAt": r["updated_at"],
        "source": "local",
    }


def api_similar(enchants_param: str, exclude_nonce: str = "", limit: int = 40) -> dict:
    target = _parse_enchant_param(enchants_param)
    if not target:
        return {"success": False, "error": "No enchants given."}
    limit = max(1, min(100, int(limit or 40)))
    target_set = frozenset((e["key"], int(e["tier"])) for e in target)
    target_keys = frozenset(k for k, _t in target_set)
    exclude_nonce = str(exclude_nonce or "").strip()

    local = []
    close = []
    with db_connect() as conn:
        rows = conn.execute(
            """SELECT uuid, player_name, location, item_id, meta, name, lore, enchants, nonce, updated_at
               FROM items ORDER BY updated_at DESC"""
        ).fetchall()
    for r in rows:
        try:
            ench = json.loads(r["enchants"] or "[]")
        except Exception:
            ench = []
        pairs = _enchant_pairs(ench)
        if not pairs:
            continue
        if exclude_nonce and str(r["nonce"] or "") == exclude_nonce:
            continue
        if pairs == target_set:
            local.append(_item_row_to_dict(r))
        elif frozenset(k for k, _t in pairs) == target_keys:
            item = _item_row_to_dict(r)
            item["matchNote"] = "same enchants, different tiers"
            close.append(item)

    external = []
    external_error = None
    external_query = ",".join(f"{k}{t}" for k, t in sorted(target_set))
    try:
        resp = pitpanda_get("/api/itemsearch/" + urllib.parse.quote(external_query, safe=","), ttl_ms=10 * 60 * 1000)
        # cached player names for owner display
        with db_connect() as conn:
            name_rows = conn.execute("SELECT uuid, name FROM players").fetchall()
        names_by_uuid = {r["uuid"]: r["name"] for r in name_rows}
        for raw in resp.get("items") or []:
            it = raw.get("item") or {}
            nonce = str(raw.get("nonce") or it.get("nonce") or "")
            if exclude_nonce and nonce == exclude_nonce:
                continue
            owner_uuid = dash_uuid(str(raw.get("owner") or ""))
            lore = [str(x) for x in (it.get("desc") or [])]
            ench = parse_enchants_from_lore(lore)
            last_seen = raw.get("lastseen")
            external.append({
                "uuid": owner_uuid,
                "player": names_by_uuid.get(owner_uuid) or (owner_uuid[:8] if owner_uuid else "unknown"),
                "location": None,
                "itemId": it.get("id"),
                "damage": it.get("meta"),
                "name": it.get("name") or "Mystic item",
                "lore": lore,
                "enchants": ench or target,
                "nonce": nonce,
                "key": nonce,
                "lastSeen": int(last_seen) * 1000 if isinstance(last_seen, (int, float)) else None,
                "source": "pitpanda",
            })
            if len(external) >= limit:
                break
        if external:
            owner_names = resolve_uuids_to_names([e["uuid"] for e in external if e.get("uuid")])
            for e in external:
                nm = owner_names.get(e["uuid"])
                if nm:
                    e["player"] = nm
    except Exception as exc:
        external_error = str(exc)

    return {
        "success": True,
        "enchants": target,
        "query": external_query,
        "local": local[:limit],
        "close": close[:limit],
        "external": external,
        "externalError": external_error,
    }


# ---------------------------------------------------------------------------
# Global search (players, all items, enchants, leaderboards, pages) + token/rare filters
# ---------------------------------------------------------------------------

ENCHANT_SLANG = {
    "exe": "executioner", "perun": "perun's wrath", "cf": "critically funky", "moct": "moctezuma",
    "rgm": "retro-gravity microcosm", "dag": "david and goliath", "mlb": "mega longbow",
    "pcts": "punisher", "pct": "punisher", "ls": "lifesteal", "gboost": "gold boost",
    "gbump": "gold bump", "booboo": "boo-boo", "sweat": "sweaty", "telebow": "telebow",
}

STAT_LABELS_SERVER = {
    "kills": "Kills", "assists": "Assists", "deaths": "Deaths", "kdr": "K/D Ratio", "kadr": "K+A/D Ratio",
    "highestStreak": "Highest Streak", "damageDealt": "Damage Dealt", "damageReceived": "Damage Received",
    "damageRatio": "Damage Ratio", "xp": "XP", "gold": "Gold", "lifetimeGold": "Lifetime Gold",
    "playtime": "Playtime", "contracts": "Contracts Completed", "gapples": "Golden Apples Eaten",
    "gheads": "Gheads Eaten", "soups": "Soups Drank", "tierThrees": "Tier III Mystics",
    "darkPants": "Dark Pants Created", "leftClicks": "Left Clicks", "chatMessages": "Chat Messages",
    "wheatFarmed": "Wheat Farmed", "fishedAnything": "Things Fished", "blocksBroken": "Blocks Broken",
    "blocksPlaced": "Blocks Placed", "kingsQuests": "Kings Quests", "sewerTreasures": "Sewer Treasures",
    "nightQuests": "Night Quests", "renown": "Renown", "lifetimeRenown": "Lifetime Renown",
    "arrowShots": "Arrows Fired", "arrowHits": "Arrow Hits", "swordHits": "Sword Hits",
    "bountiesClaimed": "Bounties Claimed", "joins": "Joins", "enderchestOpened": "Ender Chests Opened",
    "diamondItemsPurchased": "Diamond Items Purchased", "fishingRodCasts": "Fishing Rod Casts",
    "vampireHealedHp": "Vampire HP Healed", "obsidianBroken": "Obsidian Broken", "ingotsPickedUp": "Ingots Picked Up",
    "level": "Level", "prestige": "Prestige", "bounty": "Bounty", "tierOnes": "Tier I Mystics", "tierTwos": "Tier II Mystics",
}

SEARCH_PAGES = [
    {"title": "Home", "href": "#/", "desc": "Search players, recent lookups, top killers and item activity."},
    {"title": "Quakecraft", "href": "#/quake", "desc": "Quakecraft tracker: ALL Quakecraft stats (solo, teams, tournament, headshots, accuracy, votes, cosmetics) plus snapshot tracking over time."},
    {"title": "All Hypixel Games", "href": "#/games", "desc": "Every Hypixel game tracker (Bed Wars, SkyWars, Duels, Murder Mystery, Build Battle, UHC, Mega Walls, Blitz, TNT, Arcade, Warlords, Wool Wars, Paintball, Turbo Kart Racers and more) keyless via Crafty.gg."},
    {"title": "Leaderboards", "href": "#/leaderboard", "desc": "Local-cache and global top-100 leaderboards across 47 stats."},
    {"title": "Item Search", "href": "#/items", "desc": "Search cached mystic items by enchant, name, nonce or owner."},
    {"title": "Item Tracking", "href": "#/tracking", "desc": "First sightings, ownership changes and item modifications."},
    {"title": "Price Check & Pit Slang", "href": "#/prices", "desc": "Community item prices with sources, dates and links; slang glossary (water, pure, tokens, gemmed...)."},
    {"title": "Seed Tools (Chunkbase)", "href": "#/tools", "desc": "Launch all 39 Chunkbase apps with your seed, backups, offline slime finder."},
    {"title": "Compare Players", "href": "#/compare", "desc": "Head-to-head comparison across 25 stats."},
    {"title": "Settings & Privacy", "href": "#/settings", "desc": "Hypixel API key, browser-storage preferences and data sources."},
]


def _parse_tier_token(tok: str):
    tok = str(tok or "").strip().lower()
    if tok.isdigit() and 1 <= int(tok) <= 3:
        return int(tok)
    return {"i": 1, "ii": 2, "iii": 3, "1": 1, "2": 2, "3": 3}.get(tok)


SEARCH_TEXT_STOPWORDS = {
    "diamond", "gold", "iron", "wood", "wooden", "stone", "leather", "chainmail", "netherite",
    "emerald", "red", "green", "blue", "yellow", "orange", "aqua", "dark", "fresh", "sword",
    "bow", "pants", "helmet", "chestplate", "leggings", "boots", "tier", "item", "items",
    "bread", "vile", "cactus", "feather", "feathers", "gem", "gems", "potion", "apple",
}


def _match_enchant_token(token: str) -> list:
    """Match a query token (or Pit slang) to mystic enchant definitions."""
    idx = _mystic_name_index()
    pm = load_pitmaster()
    defs = pm["Pit"].get("Mystics") or {}
    t = (token or "").strip().lower()
    if not t or t in SEARCH_TEXT_STOPWORDS:
        return []
    t = ENCHANT_SLANG.get(t, t)
    if not t:
        return []
    hits = []
    for name, key in idx.items():
        # prefix match only (plus slang aliases expanded above), so words like "diamond" stay text searches
        if name.startswith(t) or name == t:
            info = defs.get(key) or {}
            hits.append({
                "key": key,
                "name": strip_mc(info.get("Name") or name).replace("RARE!", "").strip(),
                "type": info.get("Type"),
                "rare": "RARE!" in (info.get("Name") or "").upper(),
            })
    return hits


def _rare_keys() -> set:
    pm = load_pitmaster()
    return {k for k, v in (pm["Pit"].get("Mystics") or {}).items() if "RARE!" in (v.get("Name") or "").upper()}


def _enrich_item_row(r) -> dict:
    d = _item_row_to_dict(r)
    ench = d.get("enchants") or []
    d["enchCount"] = len(ench)
    d["tokens"] = sum(int(e.get("tier") or 0) for e in ench if isinstance(e, dict))
    d["rare"] = any(e.get("key") in _rare_keys() for e in ench if isinstance(e, dict))
    return d


def api_global_search(q: str, player: str = "", tier: int = 0, min_ench: int = 0, max_ench: int = 0,
                      item_type: str = "", rare: int = 0, min_tokens: int = 0, max_tokens: int = 0,
                      limit: int = 40) -> dict:
    q = (q or "").strip()
    limit = max(1, min(100, int(limit or 40)))
    tokens = [t for t in re.split(r"\s+", q.lower()) if t]
    parsed_tier = int(tier or 0)
    text_tokens = []
    matched = []
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if tok in ("tier", "t") and i + 1 < len(tokens):
            tv = _parse_tier_token(tokens[i + 1])
            if tv:
                parsed_tier = tv
                i += 2
                continue
        if re.fullmatch(r"t[123]", tok):
            parsed_tier = int(tok[1])
            i += 1
            continue
        if tok in ("tokens", "token") and i + 1 < len(tokens) and tokens[i + 1].isdigit():
            min_tokens = max(min_tokens, int(tokens[i + 1]))
            i += 2
            continue
        hits = _match_enchant_token(tok)
        if hits:
            matched.extend(hits)
            i += 1
            continue
        text_tokens.append(tok)
        i += 1

    matched_keys = []
    for h in matched:
        if h["key"] not in matched_keys:
            matched_keys.append(h["key"])

    player = (player or "").strip()
    item_type = (item_type or "").strip().lower()
    rare_keys = _rare_keys()

    with db_connect() as conn:
        rows = conn.execute(
            """SELECT uuid, player_name, location, item_id, meta, name, lore, enchants, nonce, item_key, updated_at
               FROM items ORDER BY updated_at DESC"""
        ).fetchall()
        player_rows = []
        if q:
            like = f"%{q.lower()}%"
            player_rows = conn.execute(
                "SELECT uuid, name, data FROM players WHERE name_lower LIKE ? ORDER BY name_lower LIMIT 6",
                (like,),
            ).fetchall()

    items = []
    total = 0
    for r in rows:
        it = _enrich_item_row(r)
        ench = it.get("enchants") or []
        pairs = _enchant_pairs(ench)
        keys = {k for k, _t in pairs}
        hay = ((it.get("name") or "") + " " + " ".join(it.get("lore") or []) + " " + str(it.get("nonce") or "") + " " + str(it.get("key") or "")).lower()
        if player:
            pl = player.lower()
            if pl not in (it.get("player") or "").lower() and pl.replace("-", "") not in (it.get("uuid") or "").replace("-", "").lower():
                continue
        if text_tokens and not all(tok in hay for tok in text_tokens):
            continue
        if matched_keys:
            ok = True
            for k in matched_keys:
                tiers = [t for kk, t in pairs if kk == k]
                if not tiers:
                    ok = False
                    break
                if parsed_tier and parsed_tier not in tiers:
                    ok = False
                    break
            if not ok:
                continue
        elif parsed_tier:
            # tier filter without a specific enchant: item must have an enchant at that tier
            if not any(t == parsed_tier for _k, t in pairs):
                continue
        if item_type:
            ids = ITEM_TYPE_MAP.get(item_type)
            if item_type == "other":
                if any(it.get("itemId") in v for v in ITEM_TYPE_MAP.values()):
                    continue
            elif ids is not None and it.get("itemId") not in ids:
                continue
        if min_ench and it["enchCount"] < int(min_ench):
            continue
        if max_ench and it["enchCount"] > int(max_ench):
            continue
        if min_tokens and it["tokens"] < int(min_tokens):
            continue
        if max_tokens and it["tokens"] > int(max_tokens):
            continue
        if rare and not any(e.get("key") in rare_keys for e in ench if isinstance(e, dict)):
            continue
        total += 1
        if len(items) < limit:
            items.append(it)

    players_out = []
    for r in player_rows:
        try:
            d = json.loads(r["data"])
        except Exception:
            continue
        players_out.append({
            "uuid": r["uuid"], "name": r["name"], "formattedName": d.get("formattedName"),
            "level": d.get("level"), "prestige": d.get("prestige"), "isDemo": bool(d.get("isDemo")),
        })
    # Also ask PitPal's autocomplete so ANY Pit player name is found, even ones never looked up here.
    if q and len(players_out) < 10:
        try:
            ac = _pitpal_get("/api/ign/autocomplete?q=" + urllib.parse.quote(q) + "&limit=8&searchBy=player", timeout=8)
            seen = {p["uuid"] for p in players_out}
            for p in ac.get("data") or []:
                if not isinstance(p, dict):
                    continue
                u = dash_uuid(str(p.get("uuid") or ""))
                if not u or u in seen:
                    continue
                seen.add(u)
                players_out.append({
                    "uuid": u, "name": p.get("ign") or strip_mc(p.get("name") or ""),
                    "formattedName": p.get("name") or p.get("ign"), "level": None, "prestige": None,
                    "isDemo": False, "source": "pitpal.rocks", "levelText": p.get("level") or "",
                })
                if len(players_out) >= 10:
                    break
        except Exception:
            pass

    enchant_suggestions = []
    seen_keys = set()
    for tok in tokens + [q]:
        for h in _match_enchant_token(tok):
            if h["key"] not in seen_keys:
                seen_keys.add(h["key"])
                enchant_suggestions.append(h)
    enchant_suggestions = enchant_suggestions[:10]

    stats_out = []
    ql = q.lower()
    if ql:
        for k, label in STAT_LABELS_SERVER.items():
            if ql in k.lower() or ql in label.lower():
                stats_out.append({"key": k, "label": label})
        stats_out = stats_out[:8]

    pages_out = []
    if ql:
        for pg in SEARCH_PAGES:
            if ql in pg["title"].lower() or ql in pg["desc"].lower() or any(t in (pg["title"] + " " + pg["desc"]).lower() for t in text_tokens):
                pages_out.append(pg)
        if any(t in ("skin", "skins", "history", "name") for t in tokens):
            pages_out.append({"title": "Skin History (open any player → Skin History tab)", "href": "#/", "desc": "Search a player, then open the Skin History tab."})

    price_matches = _global_price_matches(q)

    return {
        "success": True,
        "query": q,
        "parsed": {
            "tier": parsed_tier or None,
            "enchants": matched,
            "text": text_tokens,
            "player": player or None,
            "minEnch": int(min_ench or 0), "maxEnch": int(max_ench or 0),
            "minTokens": int(min_tokens or 0), "maxTokens": int(max_tokens or 0),
            "rare": bool(rare), "type": item_type or None,
        },
        "items": items,
        "itemCount": total,
        "players": players_out,
        "enchantSuggestions": enchant_suggestions,
        "stats": stats_out,
        "pages": pages_out,
        "prices": price_matches["prices"],
        "glossary": price_matches["glossary"],
        "currencies": price_matches["currencies"],
    }


# ---------------------------------------------------------------------------
# Price check & Pit slang (community-sourced, with sources + dates + links)
# ---------------------------------------------------------------------------

PRICE_SOURCES = [
    {"name": "Pure Price Check guide (22/11/2023) — Hypixel Forums", "url": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "what": "Pure item values in gold / vile / fresh / PB."},
    {"name": "Hypixel/The Pit — NamuWiki item value table", "url": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "what": "Pure + mystic enchant values in vile, stacks, water; water = $1 USD."},
    {"name": "The Hypixel Pit Wiki — Chunk of Vile", "url": "https://pit.wiki/Chunk_of_Vile", "what": "What vile is and why it is used as trade currency."},
    {"name": "The Hypixel Pit Wiki — Mystic Well (tokens)", "url": "https://pit.wiki/Mystic_Well", "what": "Definition of 'tokens' (sum of enchant tiers, max 8 on normal Tier III)."},
    {"name": "The Hypixel Pit Wiki — Totally Legit Gem", "url": "https://pit.wiki/Totally_Legit_Gem", "what": "'Gemmed' items: +1 tier to one non-RARE! enchant, once per item."},
    {"name": "Pit Catalogs — Hypixel Forums", "url": "https://hypixel.net/threads/guide-pit-catalogs.3595205/", "what": "Glossary of Pit terms: Pure, Water, PB, etc. (notes IRL trading is bannable)."},
    {"name": "Pit slang — Hypixel Forums", "url": "https://hypixel.net/threads/pit-slang.4325777/", "what": "Community slang: pure, fresh, pb, water, fedur, etc."},
    {"name": "What is water and pure — Hypixel Forums", "url": "https://hypixel.net/threads/what-is-water-and-pure.3817361/", "what": "Water = IRL money; pure = feathers, PBs, cactus, fresh, gems, vile."},
    {"name": "Current prices for items? (Aug 2025) — Hypixel Forums", "url": "https://hypixel.net/threads/current-prices-for-items.5968113/", "what": "Fresh sword/bow, mini cake, vile, aqua values."},
    {"name": "Fair prices for mystic items? (Apr 2026) — Hypixel Forums", "url": "https://hypixel.net/threads/fair-prices-for-mystic-items.6082775/", "what": "Fresh sword 6–8v, bow 3–4v, Gamble 3 ~stack."},
    {"name": "Prices on Mystic Items (Apr 2026) — Hypixel Forums", "url": "https://hypixel.net/threads/prices-on-mystic-items.6088227/", "what": "Ghelm ~27–32 vile; PB 18–20v."},
    {"name": "PitPal — Hypixel Pit trading platform", "url": "https://pitpal.rocks/trades/browse", "what": "Live player trade listings (browse tab); API listing feed used for recent offers."},
    {"name": "PitMart — Pit marketplace", "url": "https://pitmart.net/", "what": "Community Pit marketplace (Cloudflare-protected; open in browser)."},
    {"name": "A Guide to Trading in The Pit — Hypixel Forums", "url": "https://hypixel.net/threads/a-guide-to-trading-in-the-pit.3304832/", "what": "How Pit trading works, avoiding sharking, pricing resources."},
    {"name": "The Pit Pricing Guide Discord thread — Hypixel Forums", "url": "https://hypixel.net/threads/the-pit-pricing-guide-discord.3236143/", "what": "Community pricing Discord."},
]

PRICE_ENTRIES = [
    {"name": "Chunk of Vile", "aliases": ["vile", "viles"], "category": "Pure", "price": "~5,000 gold each (1 fresh bow in some trades)", "source": "Pure Price Check guide (22/11/2023) + Current prices (Aug 2025)", "sourceUrl": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "date": "2023-11-22 / 2025-08-08"},
    {"name": "Fresh Pants (regular colours: red/green/blue/orange/yellow)", "aliases": ["fresh", "fresh pants", "regular fresh"], "category": "Pure", "price": "10,000–25,000 gold / 2–4 vile each", "source": "NamuWiki + Pure Price Check guide (2023) + forum posts (2024)", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "2023-11-22 (NamuWiki current)"},
    {"name": "Pants Bundle (PB) — 10 fresh pants", "aliases": ["pb", "pants bundle", "bundle"], "category": "Pure", "price": "18–20 vile (older: 38–46 vile / 150k gold)", "source": "Prices on Mystic Items (Apr 2026) + NamuWiki", "sourceUrl": "https://hypixel.net/threads/prices-on-mystic-items.6088227/", "date": "2026-04-18"},
    {"name": "Fresh Sword", "aliases": ["fresh sword", "fresh swords"], "category": "Pure", "price": "6–8 vile", "source": "Fair prices for mystic items? (Apr 2026)", "sourceUrl": "https://hypixel.net/threads/fair-prices-for-mystic-items.6082775/", "date": "2026-04-04"},
    {"name": "Fresh Bow", "aliases": ["fresh bow", "fresh bows"], "category": "Pure", "price": "3–4 vile", "source": "Fair prices for mystic items? (Apr 2026)", "sourceUrl": "https://hypixel.net/threads/fair-prices-for-mystic-items.6082775/", "date": "2026-04-04"},
    {"name": "Fresh Sewer Pants", "aliases": ["sewer", "fresh sewer", "sewers"], "category": "Pure", "price": "2–3 fresh pants (6 vile)", "source": "Pure Price Check guide (2023) + forum (2024)", "sourceUrl": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "date": "2023-11-22"},
    {"name": "Fresh Aqua Pants", "aliases": ["aqua", "aquas"], "category": "Pure", "price": "~2,000 gold (under 1 vile)", "source": "Current prices (Aug 2025) + Pure Price Check guide", "sourceUrl": "https://hypixel.net/threads/current-prices-for-items.5968113/", "date": "2025-08-08"},
    {"name": "Fresh Dark Pants", "aliases": ["dark", "fresh dark", "darks"], "category": "Pure", "price": "~2× regular fresh (~4–5 vile)", "source": "Hypixel Forums fresh-pants thread (Feb 2024)", "sourceUrl": "https://hypixel.net/threads/how-much-do-fresh-pants-sell-for-are-they-all-worth-the-same.5601049/", "date": "2024-02-18"},
    {"name": "Fresh Rage Pants", "aliases": ["rage", "fresh rage"], "category": "Pure", "price": "~17 vile to craft (cost floor)", "source": "Hypixel Forums fresh-pants thread (Feb 2024)", "sourceUrl": "https://hypixel.net/threads/how-much-do-fresh-pants-sell-for-are-they-all-worth-the-same.5601049/", "date": "2024-02-18"},
    {"name": "Feathers", "aliases": ["feather", "feathers", "fedur"], "category": "Pure", "price": "~10 vile (older guides: 1 PB)", "source": "Pure Price Check guide (2023) + Eght price guide (2021)", "sourceUrl": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "date": "2023-11-22"},
    {"name": "Gems (Totally Legit Gem)", "aliases": ["gem", "gems"], "category": "Pure", "price": "45–60 vile (2023 guide: ~50 vile; older: 4–5 fresh)", "source": "NamuWiki + Pure Price Check guide (2023)", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "2023-11-22"},
    {"name": "Philosopher's Cactus", "aliases": ["cactus", "cac", "cacti"], "category": "Pure", "price": "2.5–3 vile each", "source": "Pure Price Check guide (2023) + NamuWiki", "sourceUrl": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "date": "2023-11-22"},
    {"name": "Golden Helmet", "aliases": ["ghelm", "golden helmet", "ghelm"], "category": "Items", "price": "27–32 vile (full 50/50 lives); ~1–1.5 PB in 2023", "source": "Prices on Mystic Items (Apr 2026)", "sourceUrl": "https://hypixel.net/threads/prices-on-mystic-items.6088227/", "date": "2026-04-18"},
    {"name": "Mini Cake", "aliases": ["mini cake", "minicake"], "category": "Items", "price": "40,000 gold / 4–6 vile", "source": "Pure Price Check guide (22/11/2023)", "sourceUrl": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "date": "2023-11-22"},
    {"name": "Armageddon Boots", "aliases": ["armageddon boots", "arma boots"], "category": "Items", "price": "1.5 PB (2023); 1 stack (NamuWiki)", "source": "Pure Price Check guide + NamuWiki", "sourceUrl": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "date": "2023-11-22"},
    {"name": "Archangel Chestplate", "aliases": ["archangel chestplate", "archangel"], "category": "Items", "price": "1.5–2 PB (2023); 62–64 vile (NamuWiki)", "source": "Pure Price Check guide + NamuWiki", "sourceUrl": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "date": "2023-11-22"},
    {"name": "Hidden Jewel Pants", "aliases": ["hidden jewel", "hj pants"], "category": "Items", "price": "7 fresh (2023); 13–17 vile (NamuWiki)", "source": "Pure Price Check guide + NamuWiki", "sourceUrl": "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/", "date": "2023-11-22"},
    {"name": "Funky Feather", "aliases": ["funky feather"], "category": "Items", "price": "~40 vile", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Executioner III (plain)", "aliases": ["exe 3", "executioner 3", "exe3"], "category": "Enchants", "price": "~6–6.5 PB (2021 guide)", "source": "Guide: Mystic Prices (2021)", "sourceUrl": "https://hypixel.net/threads/guide-mystic-prices.3847319/", "date": "2021-02-04"},
    {"name": "Perun's Wrath III (plain)", "aliases": ["perun 3", "perun's wrath 3"], "category": "Enchants", "price": "~5.5–6 PB (2021 guide)", "source": "Guide: Mystic Prices (2021)", "sourceUrl": "https://hypixel.net/threads/guide-mystic-prices.3847319/", "date": "2021-02-04"},
    {"name": "Critically Funky III (plain)", "aliases": ["cf 3", "critically funky 3", "cf3"], "category": "Enchants", "price": "~15 vile (NamuWiki)", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Solitude III (plain)", "aliases": ["solitude 3", "sol 3"], "category": "Enchants", "price": "40–50 vile", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Sweaty III (plain)", "aliases": ["sweaty 3", "sweaty3"], "category": "Enchants", "price": "~1 vile per life", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Sweaty III + Critically Funky III", "aliases": ["sweaty 3 cf 3", "sweaty cf"], "category": "Enchants", "price": "30–50 water (USD)", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Moctezuma III + Gold Boost III", "aliases": ["moct 3 gboost 3", "moct gboost"], "category": "Enchants", "price": "50–100 water (USD)", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Regularity III + Solitude III", "aliases": ["reg 3 sol 3", "regularity solitude"], "category": "Enchants", "price": "~250 water (USD)", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "New Deal + Mirror", "aliases": ["new deal mirror", "nd mirror"], "category": "Enchants", "price": "30–50 vile", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Escape Pod III", "aliases": ["escape pod 3", "epod 3"], "category": "Enchants", "price": "3+ stacks (1 stack = 64 vile)", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Retro-Gravity Microcosm III", "aliases": ["rgm 3", "rgm3"], "category": "Enchants", "price": "~15 vile (RGM II ~10 vile)", "source": "NamuWiki item value table", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Gamble III (plain)", "aliases": ["gamble 3", "gam 3"], "category": "Enchants", "price": "~a stack (64 vile)", "source": "Fair prices for mystic items? (Apr 2026)", "sourceUrl": "https://hypixel.net/threads/fair-prices-for-mystic-items.6082775/", "date": "2026-04-04"},
    {"name": "Water (USD)", "aliases": ["water", "usd", "dollar"], "category": "Currency", "price": "1 water = $1 USD (NamuWiki); 1 stack = 64 vile ≈ 4–6 water", "source": "NamuWiki item value table + Pit Catalogs", "sourceUrl": "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit", "date": "NamuWiki (accessed 2026-12-25)"},
    {"name": "Bread (stack of 64)", "aliases": ["bread", "stack of bread"], "category": "Items", "price": "~1 vile–1 fresh per stack (2021 guide); used as a filler item", "source": "Eght price check guide (2021) + Pit FAQ", "sourceUrl": "https://hypixel.net/threads/the-official-hypixel-pit-price-check-full-guide-by-eght-pre-1-0-5-tryhard-patch-read-desc.4561793/", "date": "2021-09-22"},
]

GLOSSARY = [
    {"term": "Water", "meaning": "IRL money (USD / PayPal / crypto / gift cards). 'Trading pure for water' = selling in-game items for real money.", "note": "IRL trading is against Hypixel rules and can get you banned — the community uses 'water' to dodge chat filters."},
    {"term": "Pure", "meaning": "Baseline, stable trade commodities used like currency: fresh pants, pants bundles (PB), Chunk of Vile, feathers, cactus, gems (sometimes).", "note": "Mystics (enchanted items) are not pure."},
    {"term": "Fresh", "meaning": "An unenchanted mystic item (fresh pants / fresh sword / fresh bow).", "note": "Fresh pants come in coloured variants; aqua/sewer/rage/dark are priced differently."},
    {"term": "PB / Pants Bundle", "meaning": "A bundle of 10 fresh pants (a minecart item), a common unit of account.", "note": "Often quoted in vile (e.g. 'PB 18–20v')."},
    {"term": "Vile", "meaning": "Chunk of Vile — used to repair mystic lives and craft special pants; the main high-value trade currency.", "note": "Pit wiki: commonly used as currency because of gold trade limits."},
    {"term": "Stack", "meaning": "64 vile (one full inventory stack of Chunk of Vile).", "note": "~4–6 water per NamuWiki."},
    {"term": "Tokens", "meaning": "Community term for the total enchant tiers on an item: sum of every enchant's tier (e.g. Shark II + Gold Boost III = 5 tokens).", "note": "Max 8 tokens on a normal Tier III item (Pit wiki)."},
    {"term": "Gemmed", "meaning": "An item upgraded with a Totally Legit Gem: adds +1 tier to one non-RARE! enchant, once per item; shown with a green ♦ next to lives.", "note": "Cannot gem RARE! enchants; Tier III only."},
    {"term": "RARE!", "meaning": "Prefix on rare enchantments; items with two RARE! enchants get prefixes like 'Extraordinary'.", "note": "Rare enchants cannot be gemmed."},
    {"term": "Exe", "meaning": "Executioner (RARE! sword enchant: instantly kills enemies below a HP threshold).", "note": "'Exe 3' = Executioner III."},
    {"term": "Perun", "meaning": "Perun's Wrath (RARE! sword enchant: lightning strike).", "note": "Plain Perun 3 is one of the most expensive enchants."},
    {"term": "CF", "meaning": "Critically Funky (pants enchant: damage reduction / crit defense).", "note": "CF 3 is a staple pants enchant."},
    {"term": "Moct", "meaning": "Moctezuma (pants enchant: earn extra gold on kill).", "note": "Moct 3 + Gold Boost 3 is a classic 'water' priced pair."},
    {"term": "RGM", "meaning": "Retro-Gravity Microcosm (pants enchant).", "note": "RGM 2/3 are commonly traded."},
    {"term": "DAG", "meaning": "David and Goliath (pants enchant: damage reduction vs bounty holders).", "note": "DAG 3 + CF 3 is a known combo."},
    {"term": "MLB", "meaning": "Mega Longbow (bow enchant).", "note": "MLB 3 plain is a high-value bow."},
    {"term": "Telebow", "meaning": "Teleport Bow (bow enchant that teleports you where the arrow lands).", "note": "Telebow 3 is a well-known utility bow."},
    {"term": "Pcts / Punisher", "meaning": "Punisher (bow enchant: extra damage to low-HP targets).", "note": "Shown in lore as 'Pcts' in some places."},
    {"term": "Ghelm / Dhelm / Dlegs", "meaning": "Golden Helmet / Diamond Helmet / Diamond Leggings.", "note": "Ghelm is a high-value auction item (lives matter: 50/50 is full)."},
    {"term": "Cac", "meaning": "Philosopher's Cactus (a pure item).", "note": "1 PB ≈ 9 cac in older guides."},
    {"term": "Fedur", "meaning": "Feather (Funky Feather / feathers, a pure item).", "note": "Slang spelling of feather."},
    {"term": "Sharked", "meaning": "Scammed in a trade by being given far less value than your item is worth.", "note": "Always price-check before trading."},
    {"term": "Mystic overpay", "meaning": "Paying with mystic items (usually at a loss to the payer) instead of pure.", "note": "Common when buying high-value items."},
]


def fetch_pitpal_listings(limit: int = 30) -> list:
    now = int(time.time() * 1000)
    hit = _PP_CACHE.get("pitpal:listings")
    if hit and now - hit[0] < 5 * 60 * 1000:
        data = hit[1]
    else:
        try:
            req = urllib.request.Request("https://pitpal.rocks/api/listings",
                                         headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8", "replace")).get("data") or []
            if len(_PP_CACHE) > 400:
                _PP_CACHE.clear()
            _PP_CACHE["pitpal:listings"] = (now, data)
        except Exception:
            data = []
    out = []
    for l in data[:limit]:
        if not isinstance(l, dict):
            continue
        has = []
        for it in l.get("has") or []:
            if isinstance(it, dict):
                has.append({
                    "name": it.get("name"),
                    "nonce": it.get("nonce"),
                    "enchants": [{"key": e.get("Key"), "tier": e.get("Level")} for e in (it.get("enchpit") or []) if isinstance(e, dict)],
                })
        out.append({
            "id": l.get("_id"),
            "user": ((l.get("user") or {}).get("username") or "unknown"),
            "createdAt": parse_iso_ms(l.get("createdAt")),
            "updatedAt": parse_iso_ms(l.get("updatedAt")),
            "description": (l.get("description") or "")[:200],
            "has": has,
            "url": "https://pitpal.rocks/trades/browse",
        })
    return out


def api_prices(q: str = "") -> dict:
    q = (q or "").strip().lower()
    entries = PRICE_ENTRIES
    glossary = GLOSSARY
    price_tokens = [t for t in q.split() if len(t) >= 3 and t not in ("the", "and", "for", "with", "stack")]
    if q:
        def match_entry(e):
            hay = (e["name"] + " " + " ".join(e.get("aliases") or []) + " " + e.get("category", "")).lower()
            return q in hay or any(tok in hay for tok in price_tokens)
        entries = [e for e in entries if match_entry(e)]
        glossary = [g for g in glossary if q in (g["term"] + " " + g["meaning"] + " " + g.get("note", "")).lower()
                    or any(tok in (g["term"] + " " + g["meaning"]).lower() for tok in price_tokens)]
    listings = fetch_pitpal_listings(40)
    if q:
        listings = [l for l in listings if q in " ".join(
            [(it.get("name") or "") + " " + " ".join((e.get("key") or "") for e in it.get("enchants") or []) for it in l["has"]]
        ).lower() or q in (l.get("description") or "").lower() or q in (l.get("user") or "").lower()]
    return {
        "success": True,
        "query": q,
        "entries": entries,
        "glossary": glossary,
        "sources": PRICE_SOURCES,
        "listings": listings[:20],
        "disclaimer": "Community-sourced estimates that change over time. Always open the linked source and check its date. IRL trading ('water') is against Hypixel rules and bannable — never send real money or items to someone you don't trust.",
    }


# ---------------------------------------------------------------------------
# Consolidated price items: every quote from every source in ONE place
# ---------------------------------------------------------------------------

_U_PURE2023 = "https://hypixel.net/threads/pure-price-check-guide-22-11-2023.5542883/"
_U_NAMU = "https://en.namu.wiki/w/%ED%95%98%EC%9D%B4%ED%94%BD%EC%84%80/The%20Pit"
_U_CURRENT2025 = "https://hypixel.net/threads/current-prices-for-items.5968113/"
_U_FAIR2026 = "https://hypixel.net/threads/fair-prices-for-mystic-items.6082775/"
_U_MYSTIC2026 = "https://hypixel.net/threads/prices-on-mystic-items.6088227/"
_U_EGHT2021 = "https://hypixel.net/threads/the-official-hypixel-pit-price-check-full-guide-by-eght-pre-1-0-5-tryhard-patch-read-desc.4561793/"
_U_FAQ2020 = "https://hypixel.net/threads/guide-pit-faqs-anything-and-everything-you-need-to-know-about-the-pit.2601370/"
_U_MYSTICPRICES2021 = "https://hypixel.net/threads/guide-mystic-prices.3847319/"
_U_ALMYSTICS2020 = "https://hypixel.net/threads/guide-the-prices-of-all-mystics.2926609/"
_U_FRESH2024 = "https://hypixel.net/threads/how-much-do-fresh-pants-sell-for-are-they-all-worth-the-same.5601049/"
_U_ECON2021 = "https://hypixel.net/threads/guide-hypixel-the-pit-economy-guide.4128297/"
_U_PITWIKI_VILE = "https://pit.wiki/Chunk_of_Vile"
_U_PITWIKI_WELL = "https://pit.wiki/Mystic_Well"
_U_PITWIKI_GEM = "https://pit.wiki/Totally_Legit_Gem"
_U_CATALOGS = "https://hypixel.net/threads/guide-pit-catalogs.3595205/"
_U_SLANG = "https://hypixel.net/threads/pit-slang.4325777/"
_U_WATERPURE = "https://hypixel.net/threads/what-is-water-and-pure.3817361/"


def _q(price, source, speaker, url, date, note=""):
    return {"price": price, "source": source, "speaker": speaker, "url": url, "date": date, "note": note}


PRICE_ITEMS = [
    {"name": "Chunk of Vile", "aliases": ["vile", "viles", "chunk of vile"], "category": "Pure", "quotes": [
        _q("~5,000 gold each (1 fresh bow in some trades)", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("5k gold", "Current prices for items? (Aug 2025)", "Hypixel Forums user -JeffTheDuck-", _U_CURRENT2025, "2025-08-08"),
        _q("Vile = 5k gold", "How much do fresh pants sell for? (Feb 2024)", "Hypixel Forums user MasterlyA", _U_FRESH2024, "2024-02-18"),
        _q("1 stack = 64 vile ≈ 4–6 water (USD)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Vile usually goes for 7k to 5k gold", "Hypixel Pit economy guide (Apr 2021)", "Hypixel Forums guide", _U_ECON2021, "2021-04-16"),
        _q("Used as trade currency because of gold trade limits", "The Hypixel Pit Wiki — Chunk of Vile", "pit.wiki", _U_PITWIKI_VILE, "reference"),
    ]},
    {"name": "Fresh Pants (regular colours)", "aliases": ["fresh", "fresh pants", "regular fresh", "fresh mystic pants"], "category": "Pure", "quotes": [
        _q("15,000 gold / 2 viles", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("10,000–25,000 gold / 3–4 vile", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("12–15k gold for regular colours, or 2–3 vile each", "How much do fresh pants sell for? (Feb 2024)", "Hypixel Forums reply", _U_FRESH2024, "2024-02-18"),
        _q("10k for all regular pants", "How much do fresh pants sell for? (Feb 2024)", "Hypixel Forums user Flower3699", _U_FRESH2024, "2024-02-21"),
        _q("Fresh mystic pants = 8–10k gold", "Pit FAQs guide (Feb 2020)", "Hypixel Forums guide", _U_FAQ2020, "2020-02-13"),
        _q("One fresh is usually equal to 15k gold", "Hypixel Pit economy guide (Apr 2021)", "Hypixel Forums guide", _U_ECON2021, "2021-04-16"),
    ]},
    {"name": "Pants Bundle (PB) — 10 fresh pants", "aliases": ["pb", "pants bundle", "bundle"], "category": "Pure", "quotes": [
        _q("18 viles", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("PB 18–20 vile", "Prices on Mystic Items (Apr 2026)", "Hypixel Forums user TacoChime", _U_MYSTIC2026, "2026-04-18"),
        _q("1 PB = 38–46 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("PB usually equal to 150k gold", "Hypixel Pit economy guide (Apr 2021)", "Hypixel Forums guide", _U_ECON2021, "2021-04-16"),
    ]},
    {"name": "Fresh Sword", "aliases": ["fresh sword", "fresh swords"], "category": "Pure", "quotes": [
        _q("7–8K gold / 1–2 viles", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("6–7 vile", "Fair prices for mystic items? (Apr 2026)", "Hypixel Forums user Saucers", _U_FAIR2026, "2026-04-04"),
        _q("Fresh sword 7–8 vile", "Fair prices for mystic items? (Apr 2026)", "Hypixel Forums user TheRegalEagle", _U_FAIR2026, "2026-04-04"),
        _q("Fresh sword is 7 vile", "Current prices for items? (Aug 2025)", "Hypixel Forums user -JeffTheDuck-", _U_CURRENT2025, "2025-08-08"),
        _q("Fresh mystic sword = 5–6k gold", "Pit FAQs guide (Feb 2020)", "Hypixel Forums guide", _U_FAQ2020, "2020-02-13"),
    ]},
    {"name": "Fresh Bow", "aliases": ["fresh bow", "fresh bows"], "category": "Pure", "quotes": [
        _q("4–5K gold / 1 vile", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("3–4 vile", "Fair prices for mystic items? (Apr 2026)", "Hypixel Forums users Saucers / TheRegalEagle", _U_FAIR2026, "2026-04-04"),
        _q("Fresh bow is 3 vile, seen going for 4", "Current prices for items? (Aug 2025)", "Hypixel Forums user -JeffTheDuck-", _U_CURRENT2025, "2025-08-08"),
        _q("Fresh mystic bow = 1.5–2k gold", "Pit FAQs guide (Feb 2020)", "Hypixel Forums guide", _U_FAQ2020, "2020-02-13"),
    ]},
    {"name": "Fresh Sewer Pants", "aliases": ["sewer", "fresh sewer", "sewers", "sewer pants"], "category": "Pure", "quotes": [
        _q("2–3 fresh pants", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("20k–30k gold (depends)", "How much do fresh pants sell for? (Feb 2024)", "Hypixel Forums user Flower3699", _U_FRESH2024, "2024-02-21"),
        _q("Fresh sewers = 3 normal fresh pants (6 vile)", "How much do fresh pants sell for? (Feb 2024)", "Hypixel Forums user MasterlyA", _U_FRESH2024, "2024-02-18"),
        _q("Sewer pants = 15k gold or 2 fresh", "Pit FAQs guide (Feb 2020)", "Hypixel Forums guide", _U_FAQ2020, "2020-02-13"),
    ]},
    {"name": "Fresh Aqua Pants", "aliases": ["aqua", "aquas", "aqua pants"], "category": "Pure", "quotes": [
        _q("~2,000 gold", "Current prices for items? (Aug 2025)", "Hypixel Forums user -JeffTheDuck-", _U_CURRENT2025, "2025-08-08"),
        _q("2k for an aqua pant", "How much do fresh pants sell for? (Feb 2024)", "Hypixel Forums user Flower3699", _U_FRESH2024, "2024-02-21"),
        _q("Aqua fresh: under 1 vile per", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
        _q("Aquas = 4–5k gold", "Pit FAQs guide (Feb 2020)", "Hypixel Forums guide", _U_FAQ2020, "2020-02-13"),
    ]},
    {"name": "Fresh Dark Pants", "aliases": ["dark", "fresh dark", "darks", "dark pants"], "category": "Pure", "quotes": [
        _q("~2× regular fresh (~4–5 vile); 5 vile, 4 in bulk", "How much do fresh pants sell for? (Feb 2024)", "Hypixel Forums replies (MasterlyA et al.)", _U_FRESH2024, "2024-02-18"),
        _q("Fresh dark pants ≈ 2 fresh pants of regular colours", "How much do fresh pants sell for? (Feb 2024)", "Hypixel Forums reply", _U_FRESH2024, "2024-02-18"),
    ]},
    {"name": "Fresh Rage Pants", "aliases": ["rage", "fresh rage", "rage pants"], "category": "Pure", "quotes": [
        _q("~17 vile to craft (cost floor); 9 PB per rage PB", "How much do fresh pants sell for? (Feb 2024) + Eght guide", "Hypixel Forums users MasterlyA / Eght", _U_FRESH2024, "2024-02-18"),
        _q("Rage fresh: 1 PB per (or 9 PB per rage PB)", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
    ]},
    {"name": "Feathers", "aliases": ["feather", "feathers", "fedur"], "category": "Pure", "quotes": [
        _q("~10 viles", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("1 PB per", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
        _q("Feather = around 18–20 fresh", "Pit FAQs guide (Feb 2020)", "Hypixel Forums guide", _U_FAQ2020, "2020-02-13"),
    ]},
    {"name": "Gems (Totally Legit Gem)", "aliases": ["gem", "gems", "totally legit gem"], "category": "Pure", "quotes": [
        _q("~50 viles", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("45–60 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Gems: 4–5 fresh/cac per (3–4 in stacks)", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
        _q("Adds +1 tier to one non-RARE! enchant, once per item", "The Hypixel Pit Wiki — Totally Legit Gem", "pit.wiki", _U_PITWIKI_GEM, "reference"),
    ]},
    {"name": "Philosopher's Cactus", "aliases": ["cactus", "cac", "cacti"], "category": "Pure", "quotes": [
        _q("2.5 viles each", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("3 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("1 PB ≈ 9 cac in most trades", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
    ]},
    {"name": "Golden Helmet", "aliases": ["ghelm", "golden helmet"], "category": "Items", "quotes": [
        _q("27–32 vile (full 50/50 lives)", "Prices on Mystic Items (Apr 2026)", "Hypixel Forums user TacoChime", _U_MYSTIC2026, "2026-04-18"),
        _q("~1–1.5 PB", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("30 viles (full lives)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("1 vile per life (5/5 = 5 viles)", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
        _q("Ghelm = 25k gold", "Pit FAQs guide (Feb 2020)", "Hypixel Forums guide", _U_FAQ2020, "2020-02-13"),
    ]},
    {"name": "Mini Cake", "aliases": ["mini cake", "minicake"], "category": "Items", "quotes": [
        _q("40,000 gold / 4–6 vile", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("Depends on when you sell: 7 vile first day, 8 last, 6 middle", "Current prices for items? (Aug 2025)", "Hypixel Forums user -JeffTheDuck-", _U_CURRENT2025, "2025-08-08"),
        _q("Mini cake: 1–3 fresh", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
    ]},
    {"name": "Armageddon Boots", "aliases": ["armageddon boots", "arma boots"], "category": "Items", "quotes": [
        _q("1.5 PB", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("1 stack (64 vile)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Archangel Chestplate", "aliases": ["archangel chestplate", "archangel"], "category": "Items", "quotes": [
        _q("1.5–2 PB", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("62–64 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Hidden Jewel Pants", "aliases": ["hidden jewel", "hj pants"], "category": "Items", "quotes": [
        _q("7 fresh", "Pure Price Check guide (22/11/2023)", "Hypixel Forums guide", _U_PURE2023, "2023-11-22"),
        _q("13–17 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Hidden jewel pants: 7–9 fresh", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
    ]},
    {"name": "Funky Feather", "aliases": ["funky feather"], "category": "Items", "quotes": [
        _q("~40 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Bread (stack of 64)", "aliases": ["bread", "stack of bread"], "category": "Items", "quotes": [
        _q("~1 vile–1 fresh per stack", "Eght price check guide (Sep 2021)", "Hypixel Forums guide", _U_EGHT2021, "2021-09-22"),
        _q("Stack of bread (64x) = 20k gold or 2 fresh", "Pit FAQs guide (Feb 2020)", "Hypixel Forums guide", _U_FAQ2020, "2020-02-13"),
    ]},
    {"name": "Executioner III (plain)", "aliases": ["exe 3", "executioner 3", "exe3", "exe"], "category": "Enchants", "quotes": [
        _q("~6–6.5 PB", "Guide: Mystic Prices (Feb 2021)", "Hypixel Forums guide", _U_MYSTICPRICES2021, "2021-02-04"),
        _q("Plain Exe 3: 6–6.5 PB; Exe 2: 1.5–2 PB; Exe 1: 1–2 fresh", "The Prices of all Mystics (May 2020)", "Hypixel Forums guide", _U_ALMYSTICS2020, "2020-05-23"),
    ]},
    {"name": "Perun's Wrath III (plain)", "aliases": ["perun 3", "perun's wrath 3", "perun"], "category": "Enchants", "quotes": [
        _q("~5.5–6 PB", "Guide: Mystic Prices (Feb 2021)", "Hypixel Forums guide", _U_MYSTICPRICES2021, "2021-02-04"),
        _q("Plain Perun 3: 5.5–6 PB; Perun 2: 1.5–2 PB; Perun 1: 5–7 fresh", "The Prices of all Mystics (May 2020)", "Hypixel Forums guide", _U_ALMYSTICS2020, "2020-05-23"),
    ]},
    {"name": "Critically Funky III (plain)", "aliases": ["cf 3", "critically funky 3", "cf3", "cf"], "category": "Enchants", "quotes": [
        _q("~15 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Plain CF: 8 fresh", "Guide: Mystic Prices (Feb 2021)", "Hypixel Forums guide", _U_MYSTICPRICES2021, "2021-02-04"),
        _q("Plain Critically Funky 3: 1 PB", "The Prices of all Mystics (May 2020)", "Hypixel Forums guide", _U_ALMYSTICS2020, "2020-05-23"),
    ]},
    {"name": "Solitude III (plain)", "aliases": ["solitude 3", "sol 3", "solitude"], "category": "Enchants", "quotes": [
        _q("40–50 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Plain Solitude 3: 1.5–2 PB", "The Prices of all Mystics (May 2020)", "Hypixel Forums guide", _U_ALMYSTICS2020, "2020-05-23"),
    ]},
    {"name": "Sweaty III (plain)", "aliases": ["sweaty 3", "sweaty3", "sweaty"], "category": "Enchants", "quotes": [
        _q("~1 vile per life", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Plain Sweaty: 3–4 fresh", "Guide: Mystic Prices (Feb 2021)", "Hypixel Forums guide", _U_MYSTICPRICES2021, "2021-02-04"),
    ]},
    {"name": "Sweaty III + Critically Funky III", "aliases": ["sweaty 3 cf 3", "sweaty cf"], "category": "Enchants", "quotes": [
        _q("30–50 water (USD)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("CF 3 Sweaty 3: 13–14 PB (old scale)", "The Prices of all Mystics (May 2020)", "Hypixel Forums guide", _U_ALMYSTICS2020, "2020-05-23"),
    ]},
    {"name": "Moctezuma III + Gold Boost III", "aliases": ["moct 3 gboost 3", "moct gboost"], "category": "Enchants", "quotes": [
        _q("50–100 water (USD)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Plain Moct 3: 3–4 fresh", "Guide: Mystic Prices (Feb 2021)", "Hypixel Forums guide", _U_MYSTICPRICES2021, "2021-02-04"),
    ]},
    {"name": "Moctezuma III + Gold Bump III", "aliases": ["moct 3 gbump 3", "moct gbump"], "category": "Enchants", "quotes": [
        _q("25–30 water (USD)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Regularity III + Solitude III", "aliases": ["reg 3 sol 3", "regularity solitude"], "category": "Enchants", "quotes": [
        _q("~250 water (USD)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Regularity III + Escape Pod III", "aliases": ["reg 3 epod 3", "regularity escape pod"], "category": "Enchants", "quotes": [
        _q("~180 water (USD)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Regularity III + Critically Funky III", "aliases": ["reg 3 cf 3"], "category": "Enchants", "quotes": [
        _q("4–6 stacks (1 stack = 64 vile)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Regularity III + Peroxide III", "aliases": ["reg 3 pero 3"], "category": "Enchants", "quotes": [
        _q("8–15 stacks", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Regularity III + Boo-boo III", "aliases": ["reg 3 booboo 3"], "category": "Enchants", "quotes": [
        _q("2–3 stacks", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Regularity III + Mirror", "aliases": ["reg 3 mirror", "regularity mirror"], "category": "Enchants", "quotes": [
        _q("~30 water (USD)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "New Deal + Mirror", "aliases": ["new deal mirror", "nd mirror"], "category": "Enchants", "quotes": [
        _q("30–50 viles", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Escape Pod III", "aliases": ["escape pod 3", "epod 3"], "category": "Enchants", "quotes": [
        _q("3+ stacks (1 stack = 64 vile)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
    ]},
    {"name": "Retro-Gravity Microcosm III", "aliases": ["rgm 3", "rgm3", "rgm"], "category": "Enchants", "quotes": [
        _q("~15 viles (RGM II ~10 viles)", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Plain RGM 3: 4–5 PB; Plain RGM 2: 3–4 PB", "Guide: Mystic Prices (Feb 2021)", "Hypixel Forums guide", _U_MYSTICPRICES2021, "2021-02-04"),
    ]},
    {"name": "Gamble III (plain)", "aliases": ["gamble 3", "gam 3", "gamble"], "category": "Enchants", "quotes": [
        _q("~a stack (64 vile)", "Fair prices for mystic items? (Apr 2026)", "Hypixel Forums user TheRegalEagle", _U_FAIR2026, "2026-04-04"),
        _q("Plain Gamble 1: 5 fresh", "Guide: Mystic Prices (Feb 2021)", "Hypixel Forums guide", _U_MYSTICPRICES2021, "2021-02-04"),
    ]},
    {"name": "Water (USD)", "aliases": ["water", "usd", "dollar"], "category": "Currency", "quotes": [
        _q("1 water = $1 USD; 1 stack (64 vile) ≈ 4–6 water", "NamuWiki item value table", "NamuWiki contributors", _U_NAMU, "accessed 2026-12-25"),
        _q("Water = IRL money such as PayPal, BTC, ETH, gift cards", "What is water and pure (Jan 2021)", "Hypixel Forums users Woolio / goforfun101", _U_WATERPURE, "2021-01-28"),
        _q("Water = U.S. $", "Pit slang (Jun 2021)", "Hypixel Forums user", _U_SLANG, "2021-06-15"),
        _q("Water = IRL money; IRL-to-in-game trading is BANNABLE", "Pit Catalogs guide (Dec 2020)", "Hypixel Forums guide", _U_CATALOGS, "2020-12-01"),
    ]},
]


def _price_date_key(date_str: str) -> str:
    dates = re.findall(r"\d{4}-\d{2}-\d{2}", date_str or "")
    return max(dates) if dates else "0000-00-00"


def _price_tokens(q: str) -> list:
    return [t for t in (q or "").lower().split()
            if len(t) >= 3 and t not in ("the", "and", "for", "with", "stack", "price", "prices")]


def _price_item_hay(it: dict) -> str:
    return (it["name"] + " " + " ".join(it.get("aliases") or []) + " " + it.get("category", "")).lower()


def _price_item_quote_match(it: dict, q: str, toks: list) -> bool:
    for qt in it.get("quotes", []):
        qh = (qt.get("price", "") + " " + qt.get("source", "") + " " + qt.get("speaker", "") + " " + qt.get("note", "")).lower()
        if q in qh or any(tok in qh for tok in toks):
            return True
    return False


def _glossary_hay(g: dict) -> str:
    return (g["term"] + " " + g["meaning"] + " " + g.get("note", "")).lower()


def _price_glossary_match(glossary: list, q: str, toks: list) -> list:
    """Term-first glossary matching: 'vile' returns the Vile term, not every term whose text mentions vile."""
    exact = [g for g in glossary if q in g["term"].lower()]
    if exact:
        return exact
    named = [g for g in glossary if any(tok in g["term"].lower() for tok in toks)]
    if named:
        return named
    return [g for g in glossary if q in _glossary_hay(g) or any(tok in (g["term"] + " " + g["meaning"]).lower() for tok in toks)]


def _price_filter_items(q: str, toks: list) -> list:
    """Name/alias/category matches win (exact phrase first, then any token); quote text is only
    searched when no item name matched — so searching 'vile' shows the Vile entry, not all 28 items."""
    exact = [it for it in PRICE_ITEMS if q in _price_item_hay(it)]
    if exact:
        return exact
    named = [it for it in PRICE_ITEMS if any(tok in _price_item_hay(it) for tok in toks)]
    if named:
        return named
    return [it for it in PRICE_ITEMS if _price_item_quote_match(it, q, toks)]


def _price_latest_quote(it: dict) -> dict | None:
    qs = list(it.get("quotes") or [])
    if not qs:
        return None
    qs.sort(key=lambda x: _price_date_key(x.get("date", "")), reverse=True)
    return qs[0]


def _price_summary_entry(it: dict) -> dict:
    qt = _price_latest_quote(it) or {}
    return {
        "name": it["name"], "category": it.get("category", ""), "aliases": it.get("aliases") or [],
        "price": qt.get("price", ""), "source": qt.get("source", ""), "speaker": qt.get("speaker", ""),
        "date": qt.get("date", ""), "url": qt.get("url", ""), "note": qt.get("note", ""),
        "quoteCount": len(it.get("quotes") or []), "query": it["name"],
    }


def _global_price_matches(q: str, limit: int = 6) -> dict:
    """Price entries, glossary terms and currency rows matching a global-search query."""
    q = (q or "").strip().lower()
    out = {"prices": [], "glossary": [], "currencies": []}
    if not q:
        return out
    toks = _price_tokens(q)
    items = _price_filter_items(q, toks)
    out["prices"] = [_price_summary_entry(it) for it in items[:limit]]
    out["glossary"] = [
        {"term": g["term"], "meaning": g["meaning"], "note": g.get("note", "")}
        for g in _price_glossary_match(GLOSSARY, q, toks)
    ][:limit]
    cur = []
    for c in CURRENCY_ROWS:
        hay = (c["name"] + " " + c.get("kind", "")).lower()
        if q in hay or any(tok in hay for tok in toks):
            cur.append(c)
    out["currencies"] = cur[:limit]
    return out


def api_prices(q: str = "") -> dict:
    q = (q or "").strip().lower()
    price_tokens = _price_tokens(q)
    items = PRICE_ITEMS
    glossary = GLOSSARY
    if q:
        items = _price_filter_items(q, price_tokens)
        glossary = _price_glossary_match(glossary, q, price_tokens)

    out_items = []
    total_quotes = 0
    for it in items:
        quotes = []
        for qt in it.get("quotes", []):
            item = dict(qt)
            item["dateKey"] = _price_date_key(qt.get("date", ""))
            quotes.append(item)
        quotes.sort(key=lambda x: x["dateKey"], reverse=True)
        for i, qt in enumerate(quotes):
            qt["latest"] = (i == 0)
        total_quotes += len(quotes)
        out_items.append({
            "name": it["name"], "aliases": it.get("aliases") or [], "category": it.get("category", ""),
            "quotes": quotes, "quoteCount": len(quotes),
            "latestDate": quotes[0]["dateKey"] if quotes else None,
        })

    listings = fetch_pitpal_listings(40)
    if q:
        listings = [l for l in listings if q in " ".join(
            [(it.get("name") or "") + " " + " ".join((e.get("key") or "") for e in it.get("enchants") or []) for it in l["has"]]
        ).lower() or q in (l.get("description") or "").lower() or q in (l.get("user") or "").lower()]
    return {
        "success": True,
        "query": q,
        "items": out_items,
        "itemCount": len(out_items),
        "quoteCount": total_quotes,
        "glossary": glossary,
        "sources": PRICE_SOURCES,
        "listings": listings[:20],
        "disclaimer": "Community-sourced estimates that change over time — every quote shows who said it, the source, the date and a link. Always open the source and check its date. IRL trading ('water') is against Hypixel rules and bannable — never send real money or items to someone you don't trust.",
    }


# ---------------------------------------------------------------------------
# Enchant guide data + currency comparison table + fixed shop prices
# ---------------------------------------------------------------------------

def api_enchants() -> dict:
    pm = load_pitmaster()
    defs = pm["Pit"].get("Mystics") or {}
    reverse_slang = {}
    for slang, full in ENCHANT_SLANG.items():
        reverse_slang.setdefault(full.lower(), []).append(slang)
    out = []
    for key, v in defs.items():
        raw_name = v.get("Name") or ""
        rare = "RARE!" in raw_name.upper()
        clean = strip_mc(raw_name).replace("RARE!", "").replace("!", "").strip()
        descs = v.get("Descriptions") or []
        tiers = []
        for i, lines in enumerate(descs):
            if isinstance(lines, list):
                tiers.append({"tier": i + 1, "lines": [str(x) for x in lines]})
        out.append({
            "key": key,
            "name": clean,
            "rare": rare,
            "type": v.get("Type") or "any",
            "classes": v.get("Classes") or [],
            "maxTier": len(tiers),
            "tiers": tiers,
            "slang": sorted(set(reverse_slang.get(clean.lower(), []))),
        })
    out.sort(key=lambda e: (e["type"], e["name"].lower()))
    mechanics = {
        "tokens": "Tokens = the total enchant tiers on an item (sum of every enchant's tier). A Tier I enchant gives 1–2 tokens (low-grade enchants), Tier II adds 1–2 tokens, Tier III adds 1–4 tokens — up to 8 tokens total on a normal Tier III item (Pit wiki, Mystic Well).",
        "well": "Mystic Well costs: Tier I = 1,000g, Tier II = 4,000g, Tier III = 8,000g + a sacrifice of pants of the same colour (swords/bows sacrifice a random standard colour). Pants enchanting needs Mysticism IX; swords/bows need Mysticism I/IV.",
        "gem": "Totally Legit Gem ('gemming'): +1 tier to ONE non-RARE! enchant, once per item, Tier III only; gemmed items show a green ♦ next to the lives.",
        "rare": "RARE! enchants are rarer rolls and cannot be gemmed. Items with two RARE! enchants get the 'Extraordinary' prefix.",
        "pools": {
            "sword": "Mystic Swords roll sword enchants + universal ('any') enchants (e.g. resource enchants like Sweaty, Critically Rich).",
            "bow": "Mystic Bows roll bow enchants + universal enchants.",
            "pants": "Standard-colour pants (and Rage Pants) roll pants enchants + universal enchants. Rage Pants can be re-rolled by sacrificing another Rage Pants.",
            "dark": "Dark Pants roll dark-only enchants.",
            "sewer": "Sewer Pants roll sewer-only enchants.",
            "aqua": "Aqua Pants only have Tier I enchants (aqua-only pool).",
            "helmet": "Golden Helmet has its own enchant (Royalty).",
            "chestplate": "Archangel Chestplate has its own enchant.",
            "boots": "Armageddon Boots have their own enchant.",
        },
        "reroll": "Rage Pants can be re-enchanted at the Mystic Well (sacrifice another Rage Pants) — this replaces the enchants and resets lives, which is why an item's history can show enchants changing, being removed or added, and max lives changing.",
    }
    return {"success": True, "enchants": out, "count": len(out), "mechanics": mechanics}


CURRENCY_ROWS = [
    {"name": "Vile (Chunk of Vile)", "kind": "Currency", "gold": "~5,000 (range ~3,000–7,000)", "vile": "1", "fresh": "~0.3–0.5", "pb": "~0.05–0.1", "water": "1 stack (64) = $4–6 → ~$0.06–0.09 each",
     "notes": "Main high-value trade currency; used to repair mystic lives and craft special pants.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["Current prices Aug 2025", _U_CURRENT2025], ["Fresh pants thread Feb 2024", _U_FRESH2024], ["Economy guide 2021", _U_ECON2021], ["NamuWiki", _U_NAMU], ["pit.wiki", _U_PITWIKI_VILE]]},
    {"name": "Fresh Pants (regular colours)", "kind": "Currency", "gold": "10,000–25,000 (typical 12–15k)", "vile": "2–4 (typical 2–3)", "fresh": "1", "pb": "0.1", "water": "~$0.15–0.35 (via vile)",
     "notes": "Red/green/blue/orange/yellow fresh mystic pants; the base 'pure' unit.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["NamuWiki", _U_NAMU], ["Fresh pants thread Feb 2024", _U_FRESH2024], ["Pit FAQ 2020", _U_FAQ2020], ["Economy guide 2021", _U_ECON2021]]},
    {"name": "Pants Bundle (PB) — 10 fresh pants", "kind": "Currency", "gold": "~150k (2021) – 400k (via 2026 vile)", "vile": "18–20 (2026) · 38–46 (NamuWiki)", "fresh": "10", "pb": "1", "water": "~$1.2–4 (range across sources)",
     "notes": "10 fresh pants in a minecart item; the standard bulk unit.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["Prices on Mystic Items Apr 2026", _U_MYSTIC2026], ["NamuWiki", _U_NAMU], ["Economy guide 2021", _U_ECON2021]]},
    {"name": "Stack (64 vile)", "kind": "Currency", "gold": "~320,000 (64 × 5k)", "vile": "64", "fresh": "~21–32", "pb": "~3.2–3.5", "water": "$4–6",
     "notes": "NamuWiki: 1 stack = 64 vile = 4–6 water.", "sources": [["NamuWiki", _U_NAMU]]},
    {"name": "Water ($1 USD)", "kind": "Currency", "gold": "~55,000–80,000 (derived: 11–16 vile × 5k)", "vile": "~11–16 (derived from 64 vile = $4–6)", "fresh": "~4–8", "pb": "~0.3–0.9", "water": "$1",
     "notes": "'Water' = real money. IRL trading is bannable — shown only so you understand what people mean.", "sources": [["NamuWiki", _U_NAMU], ["What is water and pure 2021", _U_WATERPURE], ["Pit slang", _U_SLANG], ["Pit Catalogs", _U_CATALOGS]]},
    {"name": "Fresh Sword", "kind": "Pure", "gold": "5,000–8,000", "vile": "6–8", "fresh": "~2–4", "pb": "~0.3–0.4", "water": "~$0.4–0.7", "notes": "Unenchanted mystic sword.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["Fair prices Apr 2026", _U_FAIR2026], ["Current prices Aug 2025", _U_CURRENT2025], ["Pit FAQ 2020", _U_FAQ2020]]},
    {"name": "Fresh Bow", "kind": "Pure", "gold": "1,500–5,000", "vile": "3–4", "fresh": "~1–2", "pb": "~0.15–0.2", "water": "~$0.2–0.4", "notes": "Unenchanted mystic bow.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["Fair prices Apr 2026", _U_FAIR2026], ["Current prices Aug 2025", _U_CURRENT2025], ["Pit FAQ 2020", _U_FAQ2020]]},
    {"name": "Fresh Sewer Pants", "kind": "Pure", "gold": "20,000–30,000", "vile": "4–9 (2–3 fresh)", "fresh": "2–3", "pb": "~0.2–0.3", "water": "~$0.3–0.6", "notes": "Sewer pants from sewer treasures; pricier than regular fresh.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["Fresh pants thread Feb 2024", _U_FRESH2024], ["Pit FAQ 2020", _U_FAQ2020]]},
    {"name": "Fresh Aqua Pants", "kind": "Pure", "gold": "~2,000", "vile": "<1 (under 1 vile)", "fresh": "~0.15–0.3", "pb": "~0.02–0.03", "water": "~$0.05–0.1", "notes": "Cheapest colour; Aqua Pants only have Tier I enchants.", "sources": [["Current prices Aug 2025", _U_CURRENT2025], ["Fresh pants thread Feb 2024", _U_FRESH2024], ["Eght guide 2021", _U_EGHT2021], ["Pit FAQ 2020", _U_FAQ2020]]},
    {"name": "Fresh Dark Pants", "kind": "Pure", "gold": "~30,000–50,000 (derived)", "vile": "4–5", "fresh": "~2", "pb": "~0.2–0.25", "water": "~$0.3–0.5", "notes": "About double regular fresh; 5 vile, 4 in bulk.", "sources": [["Fresh pants thread Feb 2024", _U_FRESH2024]]},
    {"name": "Fresh Rage Pants", "kind": "Pure", "gold": "~85,000+ (derived: 17 vile × 5k)", "vile": "~17 (craft cost floor)", "fresh": "~8–9", "pb": "~1 (9 PB per rage PB per 2021 guide)", "water": "~$1–1.5", "notes": "Costs 17 vile in materials to craft (Pure Rage renown upgrade, pres 9); rarely sold cheaper.", "sources": [["Fresh pants thread Feb 2024", _U_FRESH2024], ["Eght guide 2021", _U_EGHT2021]]},
    {"name": "Aqua Pants Bundle (Aqua PB)", "kind": "Derived bundle", "gold": "~20,000 (10 × ~2k)", "vile": "~3–4 (10 × <1)", "fresh": "~1.5–3", "pb": "~0.2", "water": "~$0.5", "notes": "Derived: 10 × fresh aqua price — not a commonly quoted item.", "sources": [["Current prices Aug 2025", _U_CURRENT2025]]},
    {"name": "Dark Pants Bundle (Dark PB)", "kind": "Derived bundle", "gold": "~300,000–500,000 (derived)", "vile": "40–50 (10 × 4–5)", "fresh": "~20", "pb": "~2–2.5", "water": "~$3–5", "notes": "Derived: 10 × fresh dark price.", "sources": [["Fresh pants thread Feb 2024", _U_FRESH2024]]},
    {"name": "Rage Pants Bundle (Rage PB)", "kind": "Derived bundle", "gold": "~850,000+ (derived)", "vile": "~170 (10 × ~17) · 9 PB per 2021 guide", "fresh": "~80–90", "pb": "~9", "water": "~$10–15", "notes": "Derived: 10 × fresh rage price; Eght 2021 lists '9 PB per rage PB'.", "sources": [["Fresh pants thread Feb 2024", _U_FRESH2024], ["Eght guide 2021", _U_EGHT2021]]},
    {"name": "Feathers", "kind": "Pure", "gold": "~50,000–100,000 (derived)", "vile": "10 (2023) · 1 PB (2021)", "fresh": "~4–5", "pb": "~0.25–1", "water": "~$0.7–1.5", "notes": "Funky Feather is a separate higher-value item (~40 vile).", "sources": [["Pure Price Check 2023", _U_PURE2023], ["Eght guide 2021", _U_EGHT2021], ["Pit FAQ 2020", _U_FAQ2020]]},
    {"name": "Funky Feather", "kind": "Items", "gold": "~200,000 (derived: 40 vile × 5k)", "vile": "~40", "fresh": "~13–20", "pb": "~1–2", "water": "~$2.5–3.5", "notes": "NamuWiki item value table.", "sources": [["NamuWiki", _U_NAMU]]},
    {"name": "Gems (Totally Legit Gem)", "kind": "Pure", "gold": "~225,000–300,000 (derived)", "vile": "45–60 (2023: ~50)", "fresh": "~15–30 (older guides 4–5)", "pb": "~1–1.5 (older 0.4–0.5)", "water": "~$3–5", "notes": "Adds +1 tier to one non-RARE! enchant, once per item.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["NamuWiki", _U_NAMU], ["Eght guide 2021", _U_EGHT2021]]},
    {"name": "Philosopher's Cactus (Cac)", "kind": "Pure", "gold": "~12,500–15,000 (derived)", "vile": "2.5–3", "fresh": "~0.7–1.2", "pb": "~0.11–0.17 (1 PB ≈ 9 cac)", "water": "~$0.15–0.3", "notes": "Common small-change pure item.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["NamuWiki", _U_NAMU], ["Eght guide 2021", _U_EGHT2021]]},
    {"name": "Golden Helmet (Ghelm, 50/50 lives)", "kind": "Items", "gold": "~135,000–160,000 (derived)", "vile": "27–32 (2026) · 1 vile per life", "fresh": "~9–16", "pb": "~1–1.5 (2023)", "water": "~$2–3", "notes": "Auction item; price scales with lives (1 vile/life per Eght 2021).", "sources": [["Prices on Mystic Items Apr 2026", _U_MYSTIC2026], ["Pure Price Check 2023", _U_PURE2023], ["NamuWiki", _U_NAMU], ["Eght guide 2021", _U_EGHT2021], ["Pit FAQ 2020", _U_FAQ2020]]},
    {"name": "Mini Cake", "kind": "Items", "gold": "~40,000", "vile": "4–6", "fresh": "1–3", "pb": "~0.2–0.35", "water": "~$0.3–0.6", "notes": "Event item; price varies during the event (7 vile first day, 8 last, 6 middle per Aug 2025).", "sources": [["Pure Price Check 2023", _U_PURE2023], ["Current prices Aug 2025", _U_CURRENT2025], ["Eght guide 2021", _U_EGHT2021]]},
    {"name": "Hidden Jewel Pants", "kind": "Items", "gold": "~105,000–150,000 (derived)", "vile": "13–17 (2023: 7 fresh)", "fresh": "7–9", "pb": "~0.35–0.8", "water": "~$1–1.5", "notes": "Hidden Jewel pants from auctions.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["NamuWiki", _U_NAMU], ["Eght guide 2021", _U_EGHT2021]]},
    {"name": "Hidden Jewel Sword", "kind": "Items", "gold": "~300,000–375,000 (derived)", "vile": "~60–75 (derived)", "fresh": "~25–30", "pb": "2–2.5 (2021) · 3 stacks (NamuWiki)", "water": "~$4–5", "notes": "High-value jewel sword.", "sources": [["Eght guide 2021", _U_EGHT2021], ["NamuWiki", _U_NAMU]]},
    {"name": "Archangel Chestplate", "kind": "Items", "gold": "~310,000–400,000 (derived)", "vile": "62–64 (NamuWiki) · 1.5–2 PB (2023)", "fresh": "~20–32", "pb": "1.5–2", "water": "~$4–5.5", "notes": "Auction chestplate.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["NamuWiki", _U_NAMU]]},
    {"name": "Armageddon Boots", "kind": "Items", "gold": "~320,000 (derived)", "vile": "64 (1 stack, NamuWiki) · 1.5 PB (2023)", "fresh": "~21–32", "pb": "1.5", "water": "~$4–5", "notes": "Auction boots.", "sources": [["Pure Price Check 2023", _U_PURE2023], ["NamuWiki", _U_NAMU]]},
    {"name": "Bread (stack of 64)", "kind": "Items", "gold": "~5,000–20,000", "vile": "~1 (or 1 fresh)", "fresh": "~0.3–1", "pb": "~0.03–0.1", "water": "~$0.06–0.15", "notes": "Filler/junk item; used as a throw-in in trades.", "sources": [["Eght guide 2021", _U_EGHT2021], ["Pit FAQ 2020", _U_FAQ2020]]},
    {"name": "Sewer Rubbish", "kind": "Items", "gold": "500–700 (range 300–1,000)", "vile": "~0.1–0.2", "fresh": "~0.03–0.06", "pb": "~0.005", "water": "~$0.01", "notes": "Low-value junk from sewer treasures (Eght 2021).", "sources": [["Eght guide 2021", _U_EGHT2021]]},
    {"name": "Fish / caught fish", "kind": "Items", "gold": "Sold to the NPC shop for gold (varies by fish) — no standard community trade price", "vile": "—", "fresh": "—", "pb": "—", "water": "—", "notes": "Fish are mainly a fishing/quest resource; players don't usually trade them at a fixed rate.", "sources": [["pit.wiki", "https://pit.wiki/Fishing"]]},
    {"name": "Milk / Worm / Aegis (low-tier items)", "kind": "Items", "gold": "Milk ~3k–1 vile; Worm & Aegis max 1 fresh each", "vile": "Milk ~0.2–1", "fresh": "Milk ~0.2–1 · Worm/Aegis ≤1", "pb": "—", "water": "—", "notes": "Eght 2021 price guide.", "sources": [["Eght guide 2021", _U_EGHT2021]]},
]


# Numeric rates for the price calculator + auto-generated "quick conversions".
# Every unit is expressed as a range of Chunk of Vile (vileLow..vileHigh) + a typical midpoint
# (vileMid), so any amount can be converted to any other unit with the math shown.
# gold: 1 vile = 5,000 gold (range 3,000–7,000) -> 1 gold = 1/7,000..1/3,000 vile, mid 1/5,000.
# water: 1 water ($1 USD) = 11–16 vile (NamuWiki: 1 stack of 64 vile ≈ $4–6).
CURRENCY_UNITS = [
    {"id": "vile", "name": "Vile (Chunk of Vile)", "kind": "Currency", "vileLow": 1, "vileHigh": 1, "vileMid": 1, "aliases": ["vile", "viles", "chunk of vile"]},
    {"id": "fresh", "name": "Fresh pants (pure)", "kind": "Pure", "vileLow": 2, "vileHigh": 4, "vileMid": 3, "aliases": ["fresh", "fresh pants", "pure", "fresh mystic pants"]},
    {"id": "pb", "name": "Pants Bundle (PB) — 10 fresh pants", "kind": "Currency", "vileLow": 18, "vileHigh": 20, "vileMid": 19, "aliases": ["pb", "pants bundle", "bundle"]},
    {"id": "stack", "name": "Stack (64 vile)", "kind": "Currency", "vileLow": 64, "vileHigh": 64, "vileMid": 64, "aliases": ["stack", "stacks"]},
    {"id": "gold", "name": "Gold (g)", "kind": "Currency", "vileLow": 1 / 7000, "vileHigh": 1 / 3000, "vileMid": 1 / 5000, "aliases": ["gold", "g", "coins"]},
    {"id": "water", "name": "Water ($1 USD)", "kind": "Currency", "vileLow": 11, "vileHigh": 16, "vileMid": 13.5, "aliases": ["water", "usd", "dollar", "$"]},
    {"id": "sword", "name": "Fresh sword", "kind": "Pure", "vileLow": 6, "vileHigh": 8, "vileMid": 7, "aliases": ["fresh sword", "sword"]},
    {"id": "bow", "name": "Fresh bow", "kind": "Pure", "vileLow": 3, "vileHigh": 4, "vileMid": 3.5, "aliases": ["fresh bow", "bow"]},
    {"id": "sewer", "name": "Fresh sewer pants", "kind": "Pure", "vileLow": 4, "vileHigh": 9, "vileMid": 6.5, "aliases": ["sewer", "sewer pants", "fresh sewer"]},
    {"id": "aqua", "name": "Fresh aqua pants", "kind": "Pure", "vileLow": 0.3, "vileHigh": 0.8, "vileMid": 0.5, "aliases": ["aqua", "aqua pants", "fresh aqua"]},
    {"id": "dark", "name": "Fresh dark pants", "kind": "Pure", "vileLow": 4, "vileHigh": 5, "vileMid": 4.5, "aliases": ["dark", "dark pants", "fresh dark"]},
    {"id": "rage", "name": "Fresh rage pants", "kind": "Pure", "vileLow": 17, "vileHigh": 17, "vileMid": 17, "aliases": ["rage", "rage pants", "fresh rage"]},
    {"id": "aqua_pb", "name": "Aqua Pants Bundle (Aqua PB) — 10 aqua pants", "kind": "Derived bundle", "vileLow": 3, "vileHigh": 4, "vileMid": 3.5, "aliases": ["aqua pb", "aqua bundle"]},
    {"id": "dark_pb", "name": "Dark Pants Bundle (Dark PB) — 10 dark pants", "kind": "Derived bundle", "vileLow": 40, "vileHigh": 50, "vileMid": 45, "aliases": ["dark pb", "dark bundle"]},
    {"id": "rage_pb", "name": "Rage Pants Bundle (Rage PB) — 10 rage pants", "kind": "Derived bundle", "vileLow": 170, "vileHigh": 170, "vileMid": 170, "aliases": ["rage pb", "rage bundle"]},
    {"id": "feathers", "name": "Feathers", "kind": "Pure", "vileLow": 10, "vileHigh": 10, "vileMid": 10, "aliases": ["feather", "feathers", "fedur"]},
    {"id": "funky", "name": "Funky Feather", "kind": "Items", "vileLow": 40, "vileHigh": 40, "vileMid": 40, "aliases": ["funky feather"]},
    {"id": "gems", "name": "Gems (Totally Legit Gem)", "kind": "Pure", "vileLow": 45, "vileHigh": 60, "vileMid": 52.5, "aliases": ["gem", "gems", "totally legit gem"]},
    {"id": "cactus", "name": "Philosopher's Cactus (cac)", "kind": "Pure", "vileLow": 2.5, "vileHigh": 3, "vileMid": 2.75, "aliases": ["cactus", "cac", "cacti"]},
    {"id": "ghelm", "name": "Golden Helmet (ghelm)", "kind": "Items", "vileLow": 27, "vileHigh": 32, "vileMid": 29.5, "aliases": ["ghelm", "golden helmet"]},
    {"id": "cake", "name": "Mini Cake", "kind": "Items", "vileLow": 4, "vileHigh": 6, "vileMid": 5, "aliases": ["mini cake", "minicake"]},
    {"id": "hj_pants", "name": "Hidden Jewel Pants", "kind": "Items", "vileLow": 13, "vileHigh": 17, "vileMid": 15, "aliases": ["hidden jewel pants", "hj pants"]},
    {"id": "hj_sword", "name": "Hidden Jewel Sword", "kind": "Items", "vileLow": 60, "vileHigh": 75, "vileMid": 67.5, "aliases": ["hidden jewel sword", "hj sword"]},
    {"id": "archangel", "name": "Archangel Chestplate", "kind": "Items", "vileLow": 62, "vileHigh": 64, "vileMid": 63, "aliases": ["archangel", "archangel chestplate"]},
    {"id": "armageddon", "name": "Armageddon Boots", "kind": "Items", "vileLow": 64, "vileHigh": 64, "vileMid": 64, "aliases": ["armageddon", "armageddon boots", "arma boots"]},
    {"id": "bread", "name": "Bread (stack of 64)", "kind": "Items", "vileLow": 1, "vileHigh": 1, "vileMid": 1, "aliases": ["bread", "stack of bread"]},
    {"id": "rubbish", "name": "Sewer Rubbish", "kind": "Items", "vileLow": 0.1, "vileHigh": 0.2, "vileMid": 0.15, "aliases": ["sewer rubbish"]},
]


def api_fixed_prices() -> dict:
    pm = load_pitmaster()
    perks = []
    for key, v in (pm["Pit"].get("Perks") or {}).items():
        perks.append({"key": key, "name": strip_mc(v.get("Name") or key), "cost": v.get("Cost"), "description": [strip_mc(x) for x in (v.get("Description") or [])]})
    perks.sort(key=lambda x: (x["cost"] is None, x["cost"] or 0, x["name"]))
    killstreaks = []
    for key, v in (pm["Pit"].get("Killstreaks") or {}).items():
        killstreaks.append({"key": key, "name": strip_mc(v.get("Name") or key), "cost": v.get("Cost"), "interval": v.get("Interval"), "category": v.get("Category")})
    killstreaks.sort(key=lambda x: (x["cost"] is None, x["cost"] or 0, x["name"]))
    renown = []
    for key, v in (pm["Pit"].get("RenownUpgrades") or {}).items():
        costs = v.get("Costs") or []
        renown.append({"key": key, "name": strip_mc(v.get("Name") or key), "costs": costs, "total": sum(c for c in costs if isinstance(c, (int, float))), "category": v.get("Category"), "description": [strip_mc(x) for x in (v.get("Description") or [])][:2]})
    renown.sort(key=lambda x: (x["total"], x["name"]))
    upgrades = []
    for key, v in (pm["Pit"].get("Upgrades") or {}).items():
        upgrades.append({"key": key, "name": strip_mc(v.get("Name") or key), "levels": v.get("Levels") or []})
    return {"perks": perks, "killstreaks": killstreaks, "renown": renown, "upgrades": upgrades}


def api_prices_full(q: str = "") -> dict:
    data = api_prices(q)
    data["currencies"] = CURRENCY_ROWS
    data["units"] = CURRENCY_UNITS
    data["calc"] = {
        "base": "vile",
        "goldPerVile": {"low": 3000, "mid": 5000, "high": 7000},
        "waterVile": {"low": 11, "mid": 13.5, "high": 16},
        "note": "All calculator rates are expressed in Chunk of Vile: low/high are the community range, mid is the typical value used for the single-number estimate. Gold: 1 vile = 3,000–7,000 gold (typical 5,000). Water: $1 = 11–16 vile (1 stack of 64 vile ≈ $4–6, NamuWiki).",
    }
    data["fixed"] = api_fixed_prices()
    data["mechanics"] = {
        "mysticWell": [
            {"tier": "Tier I", "cost": "1,000 gold", "tokens": "1–2 tokens (low-grade enchants)"},
            {"tier": "Tier II", "cost": "4,000 gold", "tokens": "adds 1–2 tokens"},
            {"tier": "Tier III", "cost": "8,000 gold + sacrifice pants of the same colour", "tokens": "adds 1–4 tokens (max 8 total)"},
        ],
        "note": "Tokens = sum of every enchant's tier on the item. Perks, killstreaks and renown upgrades are bought from NPC shops at fixed prices (not traded), shown here for reference.",
    }
    return data


# ---------------------------------------------------------------------------
# HTTP API
# ---------------------------------------------------------------------------

_PIT_ACH_CACHE = {"ts": 0, "data": None}


def _transform_pit_achievements(resp: dict) -> dict:
    games = resp.get("achievements") or {}
    pit = games.get("pit") or {}
    one = []
    for key, a in (pit.get("one_time") or {}).items():
        if not isinstance(a, dict):
            continue
        one.append({
            "key": key, "name": a.get("name") or key.replace("_", " ").title(),
            "description": a.get("description") or "", "points": int(a.get("points") or 0),
            "gamePercentUnlocked": a.get("gamePercentUnlocked"), "globalPercentUnlocked": a.get("globalPercentUnlocked"),
        })
    tiered = []
    for key, a in (pit.get("tiered") or {}).items():
        if not isinstance(a, dict):
            continue
        tiers = sorted(
            [{"tier": int(t.get("tier") or 0), "points": int(t.get("points") or 0), "amount": t.get("amount")}
             for t in (a.get("tiers") or []) if isinstance(t, dict)],
            key=lambda x: x["tier"],
        )
        tiered.append({
            "key": key, "name": a.get("name") or key.replace("_", " ").title(),
            "description": a.get("description") or "", "tiers": tiers,
            "maxPoints": sum(t["points"] for t in tiers),
        })
    one.sort(key=lambda x: (-x["points"], x["name"] or ""))
    tiered.sort(key=lambda x: x["name"] or "")
    return {
        "success": True, "source": "api.hypixel.net /v2/resources/achievements",
        "lastUpdated": resp.get("lastUpdated"),
        "oneTime": one, "tiered": tiered,
        "totalPoints": sum(a["points"] for a in one) + sum(t["maxPoints"] for t in tiered),
    }


def api_achievements_catalogue() -> dict:
    """Pit achievement definitions from Hypixel's public keyless resources endpoint (cached 12h)."""
    now = int(time.time() * 1000)
    if _PIT_ACH_CACHE["data"] and now - _PIT_ACH_CACHE["ts"] < 12 * 3600 * 1000:
        return _PIT_ACH_CACHE["data"]
    try:
        resp = _http_json("https://api.hypixel.net/v2/resources/achievements", timeout=20)
        out = _transform_pit_achievements(resp)
        _PIT_ACH_CACHE.update({"ts": now, "data": out})
        return out
    except Exception as exc:
        if _PIT_ACH_CACHE["data"]:
            return _PIT_ACH_CACHE["data"]
        return {"success": False, "error": str(exc)}


def api_info() -> dict:
    with db_connect() as conn:
        players = conn.execute("SELECT COUNT(*) AS c FROM players").fetchone()["c"]
        items = conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"]
        demo = conn.execute("SELECT COUNT(*) AS c FROM players WHERE is_demo = 1").fetchone()["c"]
    return {
        "success": True,
        "hasKey": bool(get_api_key()),
        "demo": DEMO_MODE,
        "demoPlayers": demo,
        "cachedPlayers": players,
        "itemCount": items,
        "quake": {"hasKey": bool(get_api_key()), "demo": DEMO_MODE, "keyless": True, "source": "crafty.gg"},
        "games": {"keyless": True, "source": "crafty.gg", "count": len(GAME_DEFAULT_BOARDS)},
        "sources": {
            "hypixel": bool(get_api_key()),
            "pitpanda": True,
            "crafty": True,
            "mojang": True,
            "skins": True,
        },
        "avatarProviders": [{"name": n, "url": t} for n, t in AVATAR_PROVIDERS],
        "skinProviders": [n for n, _k, _t in SKIN_PROVIDERS],
    }


def api_leaderboard(stat: str, page: int = 1, per_page: int = 25, scope: str = "local") -> dict:
    scope = (scope or "local").strip().lower()
    page = max(1, int(page))
    per_page = max(1, min(100, int(per_page)))

    if scope == "global":
        # PitPanda's public leaderboard is paginated 100 rows per page via ?page=N (page 0 = ranks 1-100,
        # page 1 = 101-200, ... deep pages work). Every PitPanda page is cached in SQLite (lb_cache) for 6 hours,
        # stale copies (up to 14 days) are served when PitPanda rate-limits (429), and top-100 pages fall back
        # to PitPal's leaderboard for the 5 stats it supports. PitPanda itself builds its leaderboards from its
        # own Hypixel-API indexer (Redis sorted sets) — there is no public third-party deep leaderboard besides it.
        pp_stat = stat if stat in PITPANDA_LB_STATS else "kills"
        offset = (page - 1) * per_page
        pp_page = offset // 100
        in_page = offset % 100
        pages_needed = (in_page + per_page + 99) // 100
        now = int(time.time() * 1000)
        fresh_ms = 6 * 3600 * 1000
        stale_ms = 14 * 24 * 3600 * 1000
        rows = []
        last_full = False
        stale_used = False
        cached_at = None
        fallback = None
        try:
            with db_connect() as conn:
                for k in range(pages_needed):
                    pg = pp_page + k
                    key = f"{pp_stat}:{pg}"
                    row = conn.execute("SELECT ts, data FROM lb_cache WHERE key = ?", (key,)).fetchone()
                    batch = None
                    if row and now - int(row["ts"]) < fresh_ms:
                        try:
                            batch = json.loads(row["data"])
                            cached_at = int(row["ts"])
                        except Exception:
                            batch = None
                    if batch is None:
                        err = None
                        try:
                            batch = _pp_lb_page(pp_stat, pg)
                            conn.execute(
                                "INSERT INTO lb_cache (key, ts, data) VALUES (?, ?, ?) "
                                "ON CONFLICT(key) DO UPDATE SET ts = excluded.ts, data = excluded.data",
                                (key, now, json.dumps(batch)),
                            )
                            conn.commit()
                            cached_at = now
                        except Exception as exc:
                            err = exc
                            if row and now - int(row["ts"]) < stale_ms:
                                try:
                                    batch = json.loads(row["data"])
                                    stale_used = True
                                    cached_at = int(row["ts"])
                                except Exception:
                                    batch = None
                            if batch is None and pg == 0 and stat in PITPAL_LB_FALLBACK:
                                fb = _pitpal_lb_rows(stat)
                                if fb:
                                    batch = fb
                                    fallback = "pitpal.rocks"
                            if batch is None:
                                return {
                                    "success": False,
                                    "error": str(err) if err else "Leaderboard source unavailable.",
                                    "retryAfter": 6,
                                }
                    last_full = len(batch) >= 100
                    for i, r in enumerate(batch):
                        rows.append({
                            "rank": pg * 100 + i + 1,
                            "uuid": dash_uuid(str(r.get("uuid") or "")),
                            "name": strip_mc(r.get("name") or ""),
                            "formattedName": r.get("name") or "",
                            "value": r.get("score"),
                        })
                    if not last_full:
                        break
        except Exception as exc:
            return {"success": False, "error": str(exc)}
        sliced = rows[in_page:in_page + per_page]
        has_more = (len(rows) > in_page + per_page) or (len(rows) == in_page + per_page and last_full)
        return {
            "success": True,
            "stat": pp_stat,
            "requestedStat": stat,
            "scope": "global",
            "source": fallback or "pitpanda",
            "total": None,
            "page": page,
            "perPage": per_page,
            "startRank": offset + 1,
            "hasMore": has_more,
            "stale": stale_used,
            "cachedAt": cached_at,
            "fallback": fallback,
            "rows": sliced,
        }

    stat = stat if stat in LEADERBOARD_STATS else "kills"
    rows = []
    with db_connect() as conn:
        for r in conn.execute("SELECT uuid, name, data FROM players"):
            try:
                d = json.loads(r["data"])
            except Exception:
                continue
            if stat in ("level", "prestige", "bounty"):
                val = d.get(stat)
            else:
                val = (d.get("stats") or {}).get(stat)
            if val is None:
                continue
            rows.append({"uuid": r["uuid"], "name": r["name"], "value": val})
    rows.sort(key=lambda x: x["value"], reverse=True)
    total = len(rows)
    start = (page - 1) * per_page
    return {
        "success": True,
        "stat": stat,
        "scope": "local",
        "source": "local",
        "total": total,
        "page": page,
        "perPage": per_page,
        "rows": rows[start:start + per_page],
    }


# ---------------------------------------------------------------------------
# Global rank lookup for any player (leaderboard "Find a player's rank")
# ---------------------------------------------------------------------------

PITPAL_STAT_MAP = {
    "kills": "kills", "deaths": "deaths", "assists": "assists", "highestStreak": "max_streak",
    "damageDealt": "damage_dealt", "damageReceived": "damage_received", "xp": "total_xp",
    "gold": "current_gold", "lifetimeGold": "lifetime_gold", "playtime": "playtime",
    "contracts": "contracts_completed", "gapples": "golden_apples_eaten", "gheads": "golden_heads_eaten",
    "tierThrees": "tier_3_enchantments", "darkPants": "dark_pants_crafted", "leftClicks": "left_clicks",
    "chatMessages": "chat_messages", "wheatFarmed": "wheat_farmed", "fishedAnything": "fished_anything",
    "blocksBroken": "blocks_broken", "blocksPlaced": "blocks_placed", "kingsQuests": "kings_quest_completions",
    "sewerTreasures": "sewer_treasures", "nightQuests": "night_quests", "renown": "renown",
    "lifetimeRenown": "lifetime_renown", "arrowShots": "arrows_shot", "arrowHits": "arrow_hits",
    "bountiesClaimed": "bounties_claimed", "joins": "joins", "enderchestOpened": "enderchests_opened",
    "diamondItemsPurchased": "diamond_items_purchased", "fishingRodCasts": "fishing_rod_casts",
    "vampireHealedHp": "vampire_healing", "obsidianBroken": "obsidian_broken", "ingotsPickedUp": "ingots_gathered",
    "lavaBuckets": "lava_buckets_emptied", "jumpsIntoPit": "jumps_into_mid", "launcherLaunches": "launcher_launches",
    "hiddenJewelsTriggered": "hidden_jewels_triggered", "ragePotatoesEaten": "rage_potatoes_eaten",
    "tierOnes": "tier_1_enchantments", "tierTwos": "tier_2_enchantments",
    "meleeDamageDealt": "melee_damage_dealt", "meleeDamageReceived": "melee_damage_received",
    "bowDamageDealt": "bow_damage_dealt", "bowDamageReceived": "bow_damage_received",
}

PITPAL_POSITION_LABELS = {
    "arrow_hits": "Arrow Hits", "arrows_shot": "Arrows Fired", "assists": "Assists",
    "blocks_broken": "Blocks Broken", "blocks_placed": "Blocks Placed", "bow_damage_dealt": "Bow Damage Dealt",
    "bow_damage_received": "Bow Damage Received", "chat_messages": "Chat Messages",
    "contracts_completed": "Contracts Completed", "contracts_started": "Contracts Started",
    "current_gold": "Gold (current)", "damage_dealt": "Damage Dealt", "damage_received": "Damage Received",
    "dark_pants_crafted": "Dark Pants Crafted", "deaths": "Deaths", "diamond_items_purchased": "Diamond Items Purchased",
    "enderchests_opened": "Ender Chests Opened", "endless_quiver_arrows": "Endless Quiver Arrows",
    "extra_gold_from_trickle_down": "Extra Gold from Trickle Down", "fished_anything": "Things Fished",
    "fishing_rod_casts": "Fishing Rod Casts", "gold_from_farming": "Gold from Farming", "gold_from_ingots": "Gold from Ingots",
    "golden_apples_eaten": "Golden Apples Eaten", "golden_heads_eaten": "Gheads Eaten",
    "hidden_jewels_triggered": "Hidden Jewels Triggered", "ingots_gathered": "Ingots Picked Up", "joins": "Joins",
    "jumps_into_mid": "Jumps into the Pit", "kills": "Kills", "kings_quest_completions": "Kings Quests",
    "launched_by_angel_spawn": "Launched by Angel Spawn", "launcher_launches": "Launcher Launches",
    "lava_buckets_emptied": "Lava Buckets Emptied", "left_clicks": "Left Clicks", "lifetime_gold": "Lifetime Gold",
    "max_streak": "Highest Streak", "melee_damage_dealt": "Melee Damage Dealt",
    "melee_damage_received": "Melee Damage Received", "mystics_enchanted": "Mystics Enchanted",
    "night_quests": "Night Quests", "obsidian_broken": "Obsidian Broken", "playtime": "Playtime",
    "rage_pants_crafted": "Rage Pants Crafted", "rage_potatoes_eaten": "Rage Potatoes Eaten",
    "sewer_treasures": "Sewer Treasures", "tier_1_enchantments": "Tier I Mystics",
    "tier_2_enchantments": "Tier II Mystics", "total_xp": "XP", "vampire_healing": "Vampire HP Healed",
    "wheat_farmed": "Wheat Farmed", "vile": "Vile", "profile_views_monthly": "Profile Views (monthly)",
    "profile_views_total": "Profile Views (total)", "playtime_weekly": "Playtime (weekly)",
    "playtime_weekly_prestige5": "Playtime (weekly, pres 5+)",
}


PITPAL_LB_FALLBACK = {"kills": "kills", "deaths": "deaths", "assists": "assists", "xp": "xp", "playtime": "playtime"}


def _pitpal_lb_rows(stat: str) -> list:
    """Top-100 fallback rows from PitPal for the few stats its public leaderboard really supports."""
    pp = PITPAL_LB_FALLBACK.get(stat)
    if not pp:
        return []
    try:
        d = _pitpal_get("/api/ign/leaderboard/" + pp, timeout=12)
        out = []
        for r in d.get("data") or []:
            if not isinstance(r, dict):
                continue
            out.append({"name": r.get("name") or r.get("ign"), "uuid": r.get("uuid"), "score": r.get("value")})
        return out
    except Exception:
        return []


def _pp_lb_page(pp_stat: str, page: int) -> list:
    resp = pitpanda_get(f"/api/leaderboard/{pp_stat}?page={page}", ttl_ms=10 * 60 * 1000)
    return resp.get("leaderboard") or []


def _pitpanda_rank_of(uuid: str, pp_stat: str, value=None):
    """Find a player's rank on a PitPanda leaderboard by scanning page 0 then binary-searching pages."""
    uuid = dash_uuid(uuid)
    first = _pp_lb_page(pp_stat, 0)
    for i, r in enumerate(first):
        if dash_uuid(str(r.get("uuid") or "")) == uuid:
            return {"rank": i + 1, "value": r.get("score")}
    if len(first) < 100 or value is None:
        return None
    lo, hi = 1, 2
    found_page = None
    while hi <= 20000:
        batch = _pp_lb_page(pp_stat, hi)
        if not batch:
            found_page = hi  # empty -> target is before this page
            break
        for i, r in enumerate(batch):
            if dash_uuid(str(r.get("uuid") or "")) == uuid:
                return {"rank": hi * 100 + i + 1, "value": r.get("score")}
        try:
            if float(value) > float(batch[0].get("score") or 0):
                found_page = hi
                break
        except Exception:
            pass
        if len(batch) < 100:
            return None
        lo = hi + 1
        hi *= 2
    if found_page is not None:
        hi = found_page - 1
    else:
        hi = 20000
    while lo <= hi:
        mid = (lo + hi) // 2
        batch = _pp_lb_page(pp_stat, mid)
        if not batch:
            hi = mid - 1
            continue
        for i, r in enumerate(batch):
            if dash_uuid(str(r.get("uuid") or "")) == uuid:
                return {"rank": mid * 100 + i + 1, "value": r.get("score")}
        try:
            if float(value) > float(batch[0].get("score") or 0):
                hi = mid - 1
            elif float(value) < float(batch[-1].get("score") or 0):
                lo = mid + 1
            else:
                return None
        except Exception:
            return None
    return None


def api_leaderboard_player(ident: str, stat: str = "kills") -> dict:
    """Look up any player's global rank for a stat (PitPal positions first, PitPanda page search fallback)."""
    ident = (ident or "").strip()
    if not ident:
        return {"success": False, "error": "Enter a player name or UUID."}
    stat = stat if stat in LEADERBOARD_STATS else "kills"
    try:
        data = lookup_player(ident)
    except Exception as exc:
        try:
            uuid = resolve_uuid(ident)
        except Exception:
            return {"success": False, "error": str(exc)}
        data = {"uuid": uuid, "name": ident, "formattedName": ident, "stats": {}}
    uuid = data["uuid"]
    value = data.get(stat) if stat in ("level", "prestige", "bounty") else (data.get("stats") or {}).get(stat)
    pp_type = PITPAL_STAT_MAP.get(stat)
    positions = []
    rank_info = None
    try:
        pj = _pitpal_get("/api/ign/leaderboard-positions/" + urllib.parse.quote(uuid), timeout=15)
        raw = pj.get("data") or []
        for p in raw:
            if not isinstance(p, dict) or not p.get("type"):
                continue
            positions.append({
                "type": p.get("type"), "label": PITPAL_POSITION_LABELS.get(p.get("type"), p.get("type")),
                "rank": p.get("rank"), "value": p.get("value"),
            })
        if pp_type:
            hit = next((p for p in raw if isinstance(p, dict) and p.get("type") == pp_type), None)
            if hit and hit.get("rank"):
                rank_info = {"rank": hit.get("rank"), "value": hit.get("value"), "source": "pitpal.rocks"}
    except Exception:
        pass
    if rank_info is None and stat in PITPANDA_LB_STATS:
        try:
            found = _pitpanda_rank_of(uuid, stat, value)
            if found:
                rank_info = {"rank": found["rank"], "value": found["value"], "source": "pitpanda.rocks"}
        except Exception:
            pass
    ranks = [p.get("rank") for p in positions if isinstance(p.get("rank"), (int, float)) and p.get("rank") > 0]
    return {
        "success": True, "uuid": uuid, "name": data.get("name"),
        "formattedName": data.get("formattedName") or data.get("name"),
        "level": data.get("level"), "prestige": data.get("prestige"),
        "stat": stat, "label": STAT_LABELS_SERVER.get(stat, stat), "value": value,
        "rank": rank_info, "positions": positions,
        "trackedPlayers": max(ranks) if ranks else None,
    }


ITEM_TYPE_MAP = {
    "sword": {276, 267, 272, 268, 283},
    "bow": {261},
    "pants": {300},
}


def api_items(q: str, limit: int = 60, item_type: str = "", tier: int = 0) -> dict:
    limit = max(1, min(200, int(limit)))
    q = (q or "").strip()
    item_type = (item_type or "").strip().lower()
    tier = int(tier or 0)
    like = f"%{q}%"
    with db_connect() as conn:
        rows = conn.execute(
            """SELECT uuid, player_name, location, item_id, meta, name, lore, enchants, nonce, item_key, updated_at
               FROM items
               WHERE ? = '' OR name LIKE ? OR lore LIKE ? OR enchants LIKE ? OR player_name LIKE ? OR nonce LIKE ?
               ORDER BY updated_at DESC""",
            (q, like, like, like, like, like),
        ).fetchall()
    out = []
    for r in rows:
        try:
            ench = json.loads(r["enchants"] or "[]")
        except Exception:
            ench = []
        if item_type:
            if item_type == "other":
                if any(r["item_id"] in ids for ids in ITEM_TYPE_MAP.values()):
                    continue
            elif r["item_id"] not in ITEM_TYPE_MAP.get(item_type, set()):
                continue
        if tier:
            if not any(isinstance(e, dict) and int(e.get("tier") or 0) >= tier for e in ench):
                continue
        out.append({
            "uuid": r["uuid"],
            "player": r["player_name"],
            "location": r["location"],
            "itemId": r["item_id"],
            "damage": r["meta"],
            "name": r["name"],
            "lore": (r["lore"] or "").split("\n") if r["lore"] else [],
            "enchants": ench,
            "nonce": r["nonce"],
            "key": r["item_key"] if "item_key" in r.keys() else (str(r["nonce"]) if r["nonce"] is not None else None),
            "updatedAt": r["updated_at"],
        })
        if len(out) >= limit:
            break
    return {"success": True, "query": q, "type": item_type, "tier": tier, "count": len(out), "items": out}


def api_search(q: str, limit: int = 8) -> dict:
    q = (q or "").strip().lower()
    if not q:
        return {"success": True, "players": []}
    limit = max(1, min(20, int(limit)))
    with db_connect() as conn:
        rows = conn.execute(
            "SELECT uuid, name, data FROM players WHERE name_lower LIKE ? ORDER BY name_lower LIMIT ?",
            (q + "%", limit),
        ).fetchall()
    players = []
    for r in rows:
        try:
            d = json.loads(r["data"])
        except Exception:
            continue
        players.append({
            "uuid": r["uuid"], "name": r["name"],
            "formattedName": d.get("formattedName"), "isDemo": bool(d.get("isDemo")),
        })
    return {"success": True, "players": players}


def _event_row_to_dict(r) -> dict:
    try:
        state = json.loads(r["state"] or "{}")
    except Exception:
        state = {}
    try:
        prev_state = json.loads(r["prev_state"]) if r["prev_state"] else None
    except Exception:
        prev_state = None
    return {
        "id": r["id"],
        "nonce": r["nonce"],
        "ts": r["ts"],
        "lastSeenTs": r["last_seen_ts"] or r["ts"],
        "event": r["event"],
        "uuid": r["uuid"],
        "playerName": r["player_name"],
        "prevUuid": r["prev_uuid"],
        "prevPlayerName": r["prev_player_name"],
        "state": state,
        "prevState": prev_state,
    }


def api_item_history(nonce: str) -> dict:
    nonce = str(nonce or "").strip()
    if not nonce:
        return {"success": False, "error": "No nonce given."}
    with db_connect() as conn:
        rows = conn.execute("SELECT * FROM item_events WHERE nonce = ? ORDER BY id ASC", (nonce,)).fetchall()
        holders = conn.execute(
            "SELECT DISTINCT uuid, player_name FROM items WHERE item_key = ? OR nonce = ?", (nonce, nonce)
        ).fetchall()
    if not rows:
        return {"success": False, "error": f"No item history recorded for {nonce}. Look up a player holding it first."}
    events = [_event_row_to_dict(r) for r in rows]
    owners = []
    owner_map = {}
    latest = events[-1]
    for ev in events:
        u = ev["uuid"]
        if u not in owner_map:
            owner_map[u] = {"uuid": u, "name": ev["playerName"], "firstSeen": ev["ts"],
                            "lastSeen": ev["lastSeenTs"], "events": 0}
            owners.append(owner_map[u])
        o = owner_map[u]
        o["events"] += 1
        o["lastSeen"] = max(o["lastSeen"], ev["lastSeenTs"])
        o["name"] = ev["playerName"] or o["name"]
    for o in owners:
        o["current"] = (o["uuid"] == latest["uuid"])
    return {
        "success": True,
        "nonce": nonce,
        "kind": "plain" if str(nonce).startswith("p:") else "mystic",
        "firstSeen": events[0]["ts"],
        "lastSeen": max(ev["lastSeenTs"] for ev in events),
        "current": latest,
        "owners": owners,
        "holders": [{"uuid": h["uuid"], "name": h["player_name"]} for h in holders],
        "events": events,
    }


def api_tracking(event_type: str = "", limit: int = 50) -> dict:
    limit = max(1, min(200, int(limit)))
    event_type = (event_type or "").strip().lower()
    with db_connect() as conn:
        if event_type in ("first_seen", "owner_change", "state_change"):
            rows = conn.execute(
                "SELECT * FROM item_events WHERE event = ? ORDER BY ts DESC, id DESC LIMIT ?",
                (event_type, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM item_events ORDER BY ts DESC, id DESC LIMIT ?", (limit,)
            ).fetchall()
    events = [_event_row_to_dict(r) for r in rows]
    return {"success": True, "type": event_type, "count": len(events), "events": events}


def api_recent(limit: int = 12) -> dict:
    limit = max(1, min(50, int(limit)))
    with db_connect() as conn:
        rows = conn.execute(
            "SELECT uuid, name, data FROM players ORDER BY updated_at DESC LIMIT ?", (limit,)
        ).fetchall()
    out = []
    for r in rows:
        try:
            d = json.loads(r["data"])
        except Exception:
            continue
        out.append({
            "uuid": r["uuid"], "name": r["name"], "formattedName": d.get("formattedName"),
            "formattedLevel": d.get("formattedLevel"), "gold": d.get("gold"),
            "playtime": d.get("playtime"), "prestige": d.get("prestige"),
            "level": d.get("level"), "isDemo": bool(d.get("isDemo")),
        })
    return {"success": True, "players": out}


def api_random() -> dict:
    with db_connect() as conn:
        rows = conn.execute("SELECT uuid, name FROM players ORDER BY RANDOM() LIMIT 1").fetchall()
    if rows:
        return {"success": True, "uuid": rows[0]["uuid"], "name": rows[0]["name"], "source": "local"}
    try:
        resp = pitpanda_get("/api/randomplayers")
        players = resp.get("players") or []
        if players:
            p = random.choice(players)
            return {
                "success": True,
                "uuid": dash_uuid(str(p.get("uuid") or "")),
                "name": strip_mc(p.get("name") or ""),
                "source": "pitpanda",
            }
    except Exception:
        pass
    return {"success": False, "error": "No cached players yet."}


# ---------------------------------------------------------------------------
# PitPal public API proxy (players hub: active players, autocomplete, wrapped, wipes)
# PitPal only allows CORS from its own origins, so the browser talks to our backend instead.
# ---------------------------------------------------------------------------

PITPAL_BASE = "https://pitpal.rocks"


def _pitpal_get(path: str, timeout: int = 20):
    req = urllib.request.Request(PITPAL_BASE + path, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", "replace"))


def api_pitpal(kind: str, qs: dict) -> dict:
    try:
        if kind == "active":
            try:
                limit = max(1, min(24, int(qs.get("limit", ["8"])[0] or 8)))
            except Exception:
                limit = 8
            data = (_pitpal_get(f"/api/ign/random-high-xp?limit={limit}").get("data") or [])
            players = []
            for p in data:
                if not isinstance(p, dict):
                    continue
                players.append({
                    "uuid": dash_uuid(str(p.get("uuid") or "")),
                    "ign": p.get("ign") or strip_mc(p.get("name") or ""),
                    "name": p.get("name") or p.get("ign") or "?",
                    "level": p.get("level") or "",
                    "feathers": int(p.get("feathers") or 0), "cactus": int(p.get("cactus") or 0),
                    "vile": int(p.get("vile") or 0), "gems": int(p.get("gems") or 0),
                })
            return {"success": True, "source": "pitpal.rocks", "players": players}
        if kind == "autocomplete":
            q = (qs.get("q", [""])[0] or "").strip()
            if not q:
                return {"success": True, "source": "pitpal.rocks", "players": []}
            try:
                limit = max(1, min(20, int(qs.get("limit", ["8"])[0] or 8)))
            except Exception:
                limit = 8
            data = (_pitpal_get("/api/ign/autocomplete?q=" + urllib.parse.quote(q) + f"&limit={limit}&searchBy=player").get("data") or [])
            players = []
            for p in data:
                if not isinstance(p, dict):
                    continue
                players.append({
                    "uuid": dash_uuid(str(p.get("uuid") or "")),
                    "ign": p.get("ign") or strip_mc(p.get("name") or ""),
                    "name": p.get("name") or p.get("ign") or "?",
                    "level": p.get("level") or "",
                    "xp": int(p.get("xp") or 0),
                })
            return {"success": True, "source": "pitpal.rocks", "players": players}
        if kind == "wrapped-stats":
            d = _pitpal_get("/api/ign/wrapped-stats").get("data") or {}
            return {"success": True, "source": "pitpal.rocks", "stats": d}
        if kind == "latest-wipe":
            d = _pitpal_get("/api/ign/latest-wipe").get("data") or {}
            return {"success": True, "source": "pitpal.rocks", "wipe": d}
        if kind == "wrapped":
            ident = (qs.get("uuid", [""])[0] or "").strip()
            if not ident:
                return {"success": False, "error": "No player given."}
            d = _pitpal_get("/api/ign/wrapped-year-positions/" + urllib.parse.quote(ident), timeout=25).get("data")
            return {"success": True, "source": "pitpal.rocks", "positions": d}
        return {"success": False, "error": "Unknown pitpal endpoint: " + kind}
    except Exception as exc:
        return {"success": False, "error": str(exc)}


class Handler(BaseHTTPRequestHandler):
    server_version = "PitPandaLocal/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    def _send(self, code: int, body: bytes, ctype: str):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass

    def _json(self, code: int, obj: dict):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _static(self, rel: str):
        try:
            target = (STATIC_DIR / rel).resolve()
            if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
                self._send(404, b"Not found", "text/plain; charset=utf-8")
                return
            ctype = {
                ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
                ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
            }.get(target.suffix.lower(), "application/octet-stream")
            self._send(200, target.read_bytes(), ctype)
        except Exception as exc:
            self._send(500, str(exc).encode("utf-8"), "text/plain; charset=utf-8")

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)
        try:
            if path in ("/", "/index.html"):
                self._static("index.html")
            elif path.startswith("/static/"):
                self._static(urllib.parse.unquote(path[len("/static/"):]))
            elif path == "/favicon.ico":
                self._send(204, b"", "image/x-icon")
            elif path == "/api/info":
                self._json(200, api_info())
            elif path == "/api/games":
                self._json(200, api_games())
            elif path.startswith("/api/game/"):
                rest = path[len("/api/game/"):]
                parts = rest.split("/", 1)
                slug = urllib.parse.unquote(parts[0]).strip().lower()
                sub = parts[1] if len(parts) > 1 else ""
                if sub == "leaderboard":
                    try:
                        page = int(qs.get("page", ["1"])[0] or 1)
                    except Exception:
                        page = 1
                    self._json(200, api_game_leaderboard(slug, qs.get("board", [""])[0], page))
                else:
                    ident = urllib.parse.unquote(sub).strip()
                    refresh = (qs.get("refresh", ["0"])[0] in ("1", "true", "yes"))
                    self._json(200, api_game(slug, ident, refresh=refresh))
            elif path == "/api/quake":
                self._json(200, api_quake(""))
            elif path == "/api/quake/leaderboard":
                try:
                    page = int(qs.get("page", ["1"])[0] or 1)
                except Exception:
                    page = 1
                self._json(200, api_quake_leaderboard(qs.get("board", ["quake.kills"])[0], page))
            elif path.startswith("/api/quake/"):
                ident = urllib.parse.unquote(path[len("/api/quake/"):]).strip()
                refresh = (qs.get("refresh", ["0"])[0] in ("1", "true", "yes"))
                self._json(200, api_quake(ident, refresh=refresh))
            elif path.startswith("/api/player/"):
                ident = urllib.parse.unquote(path[len("/api/player/"):]).strip()
                refresh = (qs.get("refresh", ["0"])[0] in ("1", "true", "yes"))
                try:
                    data = lookup_player(ident, refresh=refresh)
                    with db_connect() as conn:
                        import_pitpal_history(conn, data["uuid"], data.get("name"))
                        history = get_history(conn, data["uuid"])
                        positions = compute_positions(conn, data)
                        item_history = player_item_history(conn, data)
                        presence = get_presence(conn, data["uuid"])
                    self._json(200, {
                        "success": True, "data": data, "history": history,
                        "positions": positions, "itemHistory": item_history,
                        "presence": presence,
                    })
                except RuntimeError as exc:
                    self._json(200, {"success": False, "error": str(exc)})
                except LookupError as exc:
                    self._json(200, {"success": False, "error": str(exc)})
            elif path == "/api/leaderboard/player":
                self._json(200, api_leaderboard_player(qs.get("ident", [""])[0], qs.get("stat", ["kills"])[0]))
            elif path == "/api/leaderboard":
                stat = qs.get("stat", ["kills"])[0]
                page = int(qs.get("page", ["1"])[0] or 1)
                per_page = int(qs.get("per_page", ["25"])[0] or 25)
                scope = qs.get("scope", ["local"])[0]
                self._json(200, api_leaderboard(stat, page, per_page, scope))
            elif path == "/api/items":
                q = qs.get("q", [""])[0]
                limit = int(qs.get("limit", ["60"])[0] or 60)
                item_type = qs.get("type", [""])[0]
                tier = int(qs.get("tier", ["0"])[0] or 0)
                self._json(200, api_items(q, limit, item_type, tier))
            elif path == "/api/search":
                q = qs.get("q", [""])[0]
                self._json(200, api_search(q))
            elif path.startswith("/api/item/"):
                nonce = urllib.parse.unquote(path[len("/api/item/"):]).strip()
                self._json(200, api_item_history(nonce))
            elif path == "/api/tracking":
                event_type = qs.get("type", [""])[0]
                limit = int(qs.get("limit", ["50"])[0] or 50)
                self._json(200, api_tracking(event_type, limit))
            elif path.startswith("/api/face/"):
                ident = urllib.parse.unquote(path[len("/api/face/"):])
                if ident.lower().endswith(".png"):
                    ident = ident[:-4]
                try:
                    png = get_face_png(ident)
                    self._send(200, png, "image/png")
                except Exception as exc:
                    self._json(404, {"success": False, "error": str(exc)})
            elif path.startswith("/api/body/"):
                ident = urllib.parse.unquote(path[len("/api/body/"):])
                if ident.lower().endswith(".png"):
                    ident = ident[:-4]
                try:
                    png = get_body_png(ident)
                    self._send(200, png, "image/png")
                except Exception as exc:
                    self._json(404, {"success": False, "error": str(exc)})
            elif path == "/api/similar":
                e = qs.get("e", [""])[0]
                nonce = qs.get("nonce", [""])[0]
                limit = int(qs.get("limit", ["40"])[0] or 40)
                self._json(200, api_similar(e, nonce, limit))
            elif path == "/api/search/global":
                def qint(name, default=0):
                    try:
                        return int(qs.get(name, [str(default)])[0] or default)
                    except Exception:
                        return default
                self._json(200, api_global_search(
                    q=qs.get("q", [""])[0],
                    player=qs.get("player", [""])[0],
                    tier=qint("tier"),
                    min_ench=qint("min_ench"),
                    max_ench=qint("max_ench"),
                    item_type=qs.get("type", [""])[0],
                    rare=qint("rare"),
                    min_tokens=qint("min_tokens"),
                    max_tokens=qint("max_tokens"),
                    limit=qint("limit", 40),
                ))
            elif path == "/api/prices":
                self._json(200, api_prices_full(qs.get("q", [""])[0]))
            elif path == "/api/enchants":
                self._json(200, api_enchants())
            elif path == "/api/achievements":
                self._json(200, api_achievements_catalogue())
            elif path.startswith("/api/skinhistory/"):
                ident = urllib.parse.unquote(path[len("/api/skinhistory/"):]).strip()
                refresh = qs.get("refresh", ["0"])[0] in ("1", "true", "yes")
                try:
                    self._json(200, api_skin_history(ident, refresh))
                except Exception as exc:
                    self._json(200, {"success": False, "error": str(exc)})
            elif path.startswith("/api/skinhash/"):
                h = urllib.parse.unquote(path[len("/api/skinhash/"):])
                if h.lower().endswith(".png"):
                    h = h[:-4]
                png = load_history_skin(h)
                if png:
                    self._send(200, png, "image/png")
                else:
                    self._json(404, {"success": False, "error": "Unknown skin hash"})
            elif path.startswith("/api/facehash/"):
                h = urllib.parse.unquote(path[len("/api/facehash/"):])
                if h.lower().endswith(".png"):
                    h = h[:-4]
                try:
                    self._send(200, get_history_face(h), "image/png")
                except Exception as exc:
                    self._json(404, {"success": False, "error": str(exc)})
            elif path.startswith("/api/bodyhash/"):
                h = urllib.parse.unquote(path[len("/api/bodyhash/"):])
                if h.lower().endswith(".png"):
                    h = h[:-4]
                try:
                    self._send(200, get_history_body(h), "image/png")
                except Exception as exc:
                    self._json(404, {"success": False, "error": str(exc)})
            elif path.startswith("/api/skininfo/"):
                ident = urllib.parse.unquote(path[len("/api/skininfo/"):]).strip()
                try:
                    skin, prov = fetch_skin(ident)
                    w, h, _ = png_decode(skin)
                    self._json(200, {
                        "success": True, "provider": prov, "width": w, "height": h,
                        "skinUrl": "/api/skin/" + urllib.parse.quote(ident) + ".png",
                        "faceUrl": "/api/face/" + urllib.parse.quote(ident) + ".png",
                        "bodyUrl": "/api/body/" + urllib.parse.quote(ident) + ".png",
                    })
                except Exception as exc:
                    self._json(200, {"success": False, "error": str(exc)})
            elif path.startswith("/api/skin/"):
                ident = urllib.parse.unquote(path[len("/api/skin/"):])
                if ident.lower().endswith(".png"):
                    ident = ident[:-4]
                refresh = qs.get("refresh", ["0"])[0] in ("1", "true", "yes")
                try:
                    skin, _prov = fetch_skin(ident, refresh=refresh)
                    self._send(200, skin, "image/png")
                except Exception as exc:
                    self._json(404, {"success": False, "error": str(exc)})
            elif path.startswith("/api/card/") and path.endswith(".svg"):
                ident = urllib.parse.unquote(path[len("/api/card/"):-len(".svg")]).strip()
                try:
                    data = lookup_player(ident)
                    svg = build_card_svg(data)
                    self._send(200, svg.encode("utf-8"), "image/svg+xml; charset=utf-8")
                except Exception as exc:
                    self._json(200, {"success": False, "error": str(exc)})
            elif path == "/api/recent":
                limit = int(qs.get("limit", ["12"])[0] or 12)
                self._json(200, api_recent(limit))
            elif path == "/api/random":
                self._json(200, api_random())
            elif path.startswith("/api/pitpal/"):
                self._json(200, api_pitpal(path[len("/api/pitpal/"):], qs))
            else:
                self._json(404, {"success": False, "error": "Not found"})
        except Exception as exc:
            try:
                self._json(500, {"success": False, "error": f"Server error: {exc}"})
            except Exception:
                pass

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/api/config":
            try:
                # Security: on a public deployment this endpoint must not let random visitors
                # overwrite the owner's saved key. Set HYPIXEL_API_KEY as an env var (managed) or
                # PITTOOL_ADMIN_TOKEN to require the X-Admin-Token header for this endpoint.
                admin_token = (os.environ.get("PITTOOL_ADMIN_TOKEN") or "").strip()
                if admin_token and (self.headers.get("X-Admin-Token") or "").strip() != admin_token:
                    self._json(403, {"success": False, "error": "Saving the API key from the browser is locked on this server (admin token required)."})
                    return
                if (os.environ.get("HYPIXEL_API_KEY") or "").strip():
                    self._json(200, {"success": False, "error": "The Hypixel API key on this server is managed by the HYPIXEL_API_KEY environment variable — saving from the browser is disabled."})
                    return
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                key = str(body.get("api_key") or "").strip()
                if not key:
                    self._json(200, {"success": False, "error": "API key is empty."})
                    return
                save_api_key(key)
                self._json(200, {"success": True, "hasKey": True})
            except Exception as exc:
                self._json(200, {"success": False, "error": str(exc)})
            return
        self._json(404, {"success": False, "error": "Not found"})


# ---------------------------------------------------------------------------
# Self-tests
# ---------------------------------------------------------------------------

def run_tests() -> int:
    passed = 0

    def eq(a, b):
        nonlocal passed
        assert a == b, f"{a!r} != {b!r}"
        passed += 1

    # NBT parser on a hand-built compound: {hello: "world"}
    raw = bytes.fromhex("0a000008000568656c6c6f0005776f726c6400")
    eq(parse_nbt(raw), {"hello": "world"})

    # roman numerals
    eq(roman_num(4), "IV")
    eq(roman_num(9), "IX")
    eq(roman_num(31), "XXXI")
    eq(roman_num(0), "")

    # level calc against real pitmaster tables
    pm = load_pitmaster()
    lv = calc_level(0, 0, pm["Pit"]["Prestiges"], pm["Pit"]["Levels"])
    eq(lv["level"], 0)
    lv2 = calc_level(0, 15 * 10, pm["Pit"]["Prestiges"], pm["Pit"]["Levels"])
    eq(lv2["level"], 10)

    # item conversion
    nbt_item = {
        "id": 276, "Count": 1, "Damage": 0,
        "tag": {
            "display": {"Name": "\u00a7cMystic Sword", "Lore": ["\u00a77Lives: \u00a7a5\u00a77/5"]},
            "ExtraAttributes": {"CustomEnchants": [{"Key": "melee_gamble", "Level": 3}], "Nonce": 12345},
            "ench": [{"id": 16, "lvl": 5}],
        },
    }
    it = nbt_item_to_dict(nbt_item, slot=0, location="main")
    eq(it["name"], "\u00a7cMystic Sword")
    eq(it["enchants"], [{"key": "melee_gamble", "tier": 3}])
    eq(it["nonce"], 12345)
    eq(it["mystic"], True)
    eq(it["vanilla_enchants"], ["Sharpness V"])
    eq(nbt_item_to_dict({"Count": 1}), None)
    plain = nbt_item_to_dict({"id": 322, "Count": 3, "tag": {"display": {"Name": "\u00a76Golden Apple"}}})
    eq(plain["mystic"], False)
    eq(plain["name"], "\u00a76Golden Apple")

    # process_player on a synthetic raw player
    fake = {
        "uuid": "11111111111141118111111111111111",
        "displayname": "Tester",
        "newPackageRank": "MVP_PLUS",
        "stats": {"Pit": {
            "profile": {"xp": 100000, "cash": 1234.5, "renown": 7,
                        "prestiges": [{"index": 1, "timestamp": 1}],
                        "cash_during_prestige_0": 12000, "cash_during_prestige_1": 13000,
                        "bounties": [{"amount": 100}, {"amount": 50}],
                        "selected_perk_0": "golden_heads",
                        "selected_perk_1": "strength_chaining",
                        "selected_killstreak_0": "second_gapple",
                        "renown_unlocks": [{"key": "extra_perk_slot", "tier": 0, "acquireDate": 1}],
                        "unlocks_1": [{"key": "xp_boost", "tier": 2, "acquireDate": 2}]},
            "pit_stats_ptl": {"kills": 100, "deaths": 50, "assists": 25, "playtime_minutes": 120,
                              "max_streak": 9, "cash_earned": 5000, "enchanted_tier3": 2},
        }},
    }
    d = process_player(fake, {"session": {"online": True}}, pm, now_ms=1)
    eq(d["name"], "Tester")
    eq(d["prestige"], 1)
    eq(d["uuid"], "11111111-1111-4111-8111-111111111111")
    eq(d["bounty"], 150)
    eq(d["online"], True)
    eq(d["stats"]["kdr"], 2.0)
    eq(d["stats"]["kadr"], 2.5)
    eq(d["stats"]["tierThrees"], 2)
    eq(d["stats"]["lifetimeRenown"], 7)
    eq(d["xpProgress"]["value"], 100000 - pm["Pit"]["Prestiges"][0]["SumXp"])
    eq(d["goldProgress"]["value"], 12000)
    assert d["formattedName"].startswith("\u00a7b[MVP\u00a7c+\u00a7b] Tester")
    passed += 1
    assert "\u00a7\u00a7" not in d["formattedLevel"], d["formattedLevel"]
    assert d["formattedLevel"].endswith("]") and "Tester" not in d["formattedLevel"]
    passed += 1

    # loadout, renown unlocks, prestige history
    eq(len(d["perks"]), 4)
    eq(d["perks"][0]["name"], "Golden Heads")
    eq(d["perks"][2]["key"], "none")
    eq(d["killstreaks"][0]["name"], "Second Gapple")
    eq(d["renownUnlocks"][0]["name"], "Extra Perk Slot")
    eq(len(d["prestigeHistory"]), 1)
    eq(d["prestigeHistory"][0]["prestige"], 1)
    eq(d["prestigeHistory"][0]["gold"], 13000)
    eq(d["prestigeHistory"][0]["unlocks"][0]["name"], "XP Boost")
    eq(d["bounties"], [{"amount": 100}, {"amount": 50}])

    # snapshot + svg card
    snap = make_snapshot(d, 12345)
    eq(snap["kills"], 100)
    eq(snap["ts"], 12345)
    eq(snap["bounty"], 150)
    svg = build_card_svg(d)
    assert svg.startswith("<svg") and "Tester" in svg and "KILLS" in svg
    passed += 1
    eq(strip_mc("\u00a7b[MVP\u00a7c+\u00a7b] Tester"), "[MVP+] Tester")

    # demo players build cleanly
    demos = demo_players()
    eq(len(demos), 3)
    assert all(p["mystics"] for p in demos)
    passed += 1
    eq(demos[0]["mystics"][0]["enchants"][0]["key"], "melee_gamble")

    # PitPanda doc conversion (keyless fallback source)
    eq(roman_to_int("XXI"), 21)
    eq(parse_formatted_level("\u00a75[\u00a7eXXI\u00a75-\u00a74\u00a7l82\u00a7r\u00a75]"), (21, 82))
    eq(parse_formatted_level("\u00a77[\u00a7a42\u00a77]"), (0, 42))
    assert parse_iso_ms("2026-12-24T22:35:48.392Z") > 0
    pp_doc = {
        "_id": "b04ffc6496bd42939bab4370fef7ec73", "name": "ElReyCurro", "rank": "VIP",
        "formattedRank": "\u00a7a[VIP]", "colouredName": "\u00a7aElReyCurro",
        "formattedLevel": "\u00a75[\u00a7eXXI\u00a75-\u00a74\u00a7l82\u00a7r\u00a75]",
        "xp": 8736971, "gold": 20772.89, "lifetimeGold": 11056789, "playtime": 43230,
        "kills": 71764, "deaths": 6755, "assists": 80728, "highestStreak": 768,
        "bounty": 450, "renown": 75, "tierThrees": 578, "lifetimeRenown": 1141,
        "prestigeTimes": ["2020-12-19T01:16:42.920Z", "2021-01-08T00:24:44.084Z"],
        "lastsave": "2026-12-24T22:35:48.392Z",
        "flag": {"type": "scammer", "notes": "Fake feather scam."},
    }
    pp = pitpanda_doc_to_player(pp_doc, pm, now_ms=1)
    eq(pp["uuid"], "b04ffc64-96bd-4293-9bab-4370fef7ec73")
    eq(pp["name"], "ElReyCurro")
    eq(pp["prestige"], 21)
    eq(pp["level"], 82)
    eq(pp["source"], "pitpanda")
    eq(pp["stats"]["kills"], 71764)
    eq(pp["stats"]["kdr"], 10.624)
    eq(pp["flag"]["type"], "scammer")
    eq(pp["prestigeHistory"][0]["prestige"], 1)
    assert pp["lastSave"] and pp["formattedName"].startswith("\u00a7a[VIP] \u00a7aElReyCurro")
    passed += 1

    # PitPanda simple-item conversion (bot/profile inventories)
    si = _pp_item_to_ours({
        "name": "\u00a7cTier III Sword", "id": 283, "meta": 0, "count": 1,
        "desc": ["\u00a77Lives: \u00a7a13\u00a77/17", "\u00a79Gamble"],
        "nonce": 424242, "mysticEnchants": [{"key": "melee_gamble", "tier": 3}],
        "vanillaEnchants": ["Sharpness V"],
    }, slot=3, location="main")
    eq(si["name"], "\u00a7cTier III Sword")
    eq(si["lore"][0], "\u00a77Lives: \u00a7a13\u00a77/17")
    eq(si["enchants"], [{"key": "melee_gamble", "tier": 3}])
    eq(si["vanilla_enchants"], ["Sharpness V"])
    eq(si["nonce"], 424242)
    eq(si["mystic"], True)
    eq(_pp_item_to_ours({}, 0, "main"), None)
    plain_si = _pp_item_to_ours({"name": "Iron Sword", "id": 267, "meta": 0, "count": 1, "desc": []}, 1, "main")
    eq(plain_si["mystic"], False)
    eq(_pp_interval_from_desc(["\u00a77Triggers on: \u00a7c50 kills", "\u00a77On trigger:"]), 50)
    eq(_pp_renown_unlocks([{"name": "\u00a79Tenacity II", "count": 2}, {"name": "\u00a7cAutobuy ", "count": 0}]), [{"key": None, "name": "Tenacity II", "tier": None, "acquireDate": None}])

    # global-search parsing helpers
    eq(_parse_tier_token("3"), 3)
    eq(_parse_tier_token("iii"), 3)
    eq(_parse_tier_token("x"), None)
    exe_hits = _match_enchant_token("exe")
    assert any(h["key"] and h["name"].lower() == "executioner" for h in exe_hits), exe_hits
    assert any(h["name"].lower() == "critically funky" for h in _match_enchant_token("cf"))
    assert any(h["name"].lower() == "sweaty" for h in _match_enchant_token("sweat"))

    # item tracking: first_seen -> state_change -> owner_change on an in-memory DB
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA_SQL)
    item = {
        "nonce": 777, "id": 276, "name": "\u00a7cMystic Sword",
        "lore": ["\u00a77Lives: \u00a7a5\u00a77/5", "\u00a77Nonce: \u00a7e777"],
        "enchants": [{"key": "melee_gamble", "tier": 2}], "location": "main",
    }
    p_a = {"uuid": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "name": "Alice", "updatedAt": 1000, "mystics": [item]}
    log_item_events(conn, p_a)
    rows = conn.execute("SELECT * FROM item_events WHERE nonce = '777'").fetchall()
    eq(len(rows), 1)
    eq(rows[0]["event"], "first_seen")
    eq(rows[0]["uuid"], p_a["uuid"])

    # same item, same owner, same state -> no new event, last_seen updated
    p_a2 = dict(p_a, updatedAt=2000)
    log_item_events(conn, p_a2)
    rows = conn.execute("SELECT * FROM item_events WHERE nonce = '777'").fetchall()
    eq(len(rows), 1)
    eq(rows[0]["last_seen_ts"], 2000)

    # same owner, upgraded enchant -> state_change
    item_v2 = dict(item, enchants=[{"key": "melee_gamble", "tier": 3}], lore=["\u00a77Lives: \u00a7a5\u00a77/5", "\u00a7cGamble III", "\u00a77Nonce: \u00a7e777"])
    p_a3 = dict(p_a, updatedAt=3000, mystics=[item_v2])
    log_item_events(conn, p_a3)
    rows = conn.execute("SELECT * FROM item_events WHERE nonce = '777' ORDER BY id").fetchall()
    eq(len(rows), 2)
    eq(rows[1]["event"], "state_change")
    eq(rows[1]["uuid"], p_a["uuid"])

    # different owner -> owner_change
    p_b = {"uuid": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "name": "Bob", "updatedAt": 4000, "mystics": [item_v2]}
    log_item_events(conn, p_b)
    rows = conn.execute("SELECT * FROM item_events WHERE nonce = '777' ORDER BY id").fetchall()
    eq(len(rows), 3)
    eq(rows[2]["event"], "owner_change")
    eq(rows[2]["prev_uuid"], p_a["uuid"])
    eq(rows[2]["uuid"], p_b["uuid"])
    hist = player_item_history(conn, p_b)
    eq(hist["777"]["ownersCount"], 2)
    eq(hist["777"]["traded"], True)
    eq(hist["777"]["changed"], True)
    eq([o["name"] for o in hist["777"]["previousOwners"]], ["Alice"])

    # regular (non-mystic) items also get tracked, keyed by type + meta + name per player
    helmet = {"id": 306, "count": 1, "damage": 0, "name": "Iron Helmet", "lore": [], "enchants": [], "location": "armor"}
    eq(item_key_for(helmet), "p:306:0:iron helmet")
    eq(item_key_for(item), "777")
    pa_plain = {"uuid": p_a["uuid"], "name": "Alice", "updatedAt": 5000, "inventories": {"armor": [helmet], "main": []}}
    log_item_events(conn, pa_plain)
    prows = conn.execute("SELECT * FROM item_events WHERE nonce = 'p:306:0:iron helmet'").fetchall()
    eq(len(prows), 1)
    eq(prows[0]["event"], "first_seen")
    eq(prows[0]["uuid"], p_a["uuid"])
    pb_plain = {"uuid": p_b["uuid"], "name": "Bob", "updatedAt": 6000, "inventories": {"armor": [helmet], "main": []}}
    log_item_events(conn, pb_plain)
    prows = conn.execute("SELECT * FROM item_events WHERE nonce = 'p:306:0:iron helmet' ORDER BY id").fetchall()
    eq(len(prows), 2)
    eq(prows[1]["uuid"], p_b["uuid"])
    phist = player_item_history(conn, pb_plain)
    eq(phist["p:306:0:iron helmet"]["plain"], True)
    eq(phist["p:306:0:iron helmet"]["ownersCount"], 2)
    eq([o["name"] for o in phist["p:306:0:iron helmet"]["previousOwners"]], ["Alice"])
    conn.close()

    # PNG codec + skin rendering on a synthetic 64x64 skin
    W = H = 64
    px = [[(0, 0, 0, 0)] * W for _ in range(H)]
    for y in range(8, 16):
        for x in range(8, 16):
            px[y][x] = (255, 0, 0, 255)          # face base: red
    for y in range(8, 16):
        for x in range(40, 48):
            px[y][x] = (0, 0, 255, 128)          # hat overlay: semi-transparent blue
    for y in range(20, 32):
        for x in range(20, 28):
            px[y][x] = (0, 255, 0, 255)          # body front: green
    skin_rows = [bytes(v for p in row for v in p) for row in px]
    skin_png = png_encode(W, H, skin_rows)
    reencoded = png_encode(W, H, [bytes(r) for r in skin_rows])
    eq(_hash_hex(skin_png), _hash_hex(reencoded))  # content hash ignores PNG encoding differences
    dw, dh, drows = png_decode(skin_png)
    eq(dw, 64)
    eq(dh, 64)
    eq(drows[10][8 * 4:8 * 4 + 4], bytes((255, 0, 0, 255)))
    face_png = render_skin_face(skin_png)
    fw, fh, frows = png_decode(face_png)
    eq(fw, 64)
    eq(fh, 64)
    fr, fg, fb, fa = frows[0][0:4]
    assert fr > 100 and fb > 100 and fg < 60 and fa == 255, (fr, fg, fb, fa)
    passed += 1
    body_png = render_skin_body(skin_png)
    bw, bh, brows = png_decode(body_png)
    eq(bw, 96)
    eq(bh, 192)
    eq(brows[3][(4 * 6 + 3) * 4:(4 * 6 + 3) * 4 + 4], bytes((127, 0, 128, 255)))  # head pixel (red + hat overlay)
    eq(brows[8 * 6 + 3][(4 * 6 + 3) * 4:(4 * 6 + 3) * 4 + 4], bytes((0, 255, 0, 255)))  # body pixel
    passed += 1

    # enchant parsing from lore (PitPanda bot/profile items only carry lore, not enchant keys)
    sample_lore = [
        "\u00a77Lives: \u00a7a12\u00a77/12", "", "\u00a79McSwimmer III",
        "\u00a77Receive \u00a79-60% \u00a77melee damage", "",
        "\u00a7dRARE! \u00a79Assassin III", "\u00a77Sneaking teleports you behind your",
        "\u00a77attacker. (3s cooldown)", "", "\u00a7aAs strong as iron",
    ]
    eq(parse_enchants_from_lore(sample_lore),
       [{"key": "less_damage_when_swimming", "tier": 3}, {"key": "sneak_teleport", "tier": 3}])
    eq(parse_enchants_from_lore(["\u00a77Lives: \u00a7a5\u00a77/5"]), [])
    eq(parse_enchants_from_lore(["\u00a7dRARE! \u00a79Instaboom TNT II"]), [{"key": "instaboom_tnt", "tier": 2}])
    eq(_parse_enchant_param("less_damage_when_swimming:3,sneak_teleport:3"),
       [{"key": "less_damage_when_swimming", "tier": 3}, {"key": "sneak_teleport", "tier": 3}])
    eq(_enchant_pairs([{"key": "a", "tier": 2}, {"key": "b", "tier": 3}]), frozenset({("a", 2), ("b", 3)}))
    eq(_texture_id_from_url("http://textures.minecraft.net/texture/34358211f49a0d31b05f128edaf5a4d8633d21d3c65ca17074c8fcd27a4ec03d"),
       "34358211f49a0d31b05f128edaf5a4d8633d21d3c65ca17074c8fcd27a4ec03d")

    # skin history merge (in-memory DB)
    sconn = sqlite3.connect(":memory:")
    sconn.row_factory = sqlite3.Row
    sconn.executescript(SCHEMA_SQL)
    su = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    upsert_skin_history(sconn, su, "a" * 64, texture_id="tex1", model="classic", first_seen=1000, last_seen=2000, source="mineskin.eu")
    upsert_skin_history(sconn, su, "a" * 64, model="slim", first_seen=500, last_seen=3000, changed_at=1500, source="minecraftapi.net")
    srow = sconn.execute("SELECT * FROM skin_history WHERE uuid = ? AND hash = ?", (su, "a" * 64)).fetchone()
    eq(srow["first_seen"], 500)
    eq(srow["last_seen"], 3000)
    eq(srow["changed_at"], 1500)
    eq(srow["model"], "slim")
    eq(srow["texture_id"], "tex1")
    eq(json.loads(srow["sources"]), ["minecraftapi.net", "mineskin.eu"])
    upsert_skin_history(sconn, su, "b" * 64, first_seen=4000, source="local")
    eq(sconn.execute("SELECT COUNT(*) AS c FROM skin_history WHERE uuid = ?", (su,)).fetchone()["c"], 2)
    upsert_name_history(sconn, su, "OldName", 100, "mineskin.eu")
    upsert_name_history(sconn, su, "OldName", 50, "mcprofiles.me")
    nrow = sconn.execute("SELECT * FROM name_history WHERE uuid = ? AND name = 'OldName'", (su,)).fetchone()
    eq(nrow["changed_at"], 100)
    eq(json.loads(nrow["sources"]), ["mcprofiles.me", "mineskin.eu"])
    sconn.close()

    # presence/session tracking
    pconn = sqlite3.connect(":memory:")
    pconn.row_factory = sqlite3.Row
    pconn.executescript(SCHEMA_SQL)
    pu = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
    record_presence(pconn, pu, True, 1000, "test")
    record_presence(pconn, pu, True, 2000, "test")
    record_presence(pconn, pu, False, 3000, "test")
    pr = get_presence(pconn, pu)
    eq(pr["online"], False)
    eq(pr["sessionCount"], 1)
    eq(pr["sessions"][0]["start"], 1000)
    eq(pr["sessions"][0]["end"], 2000)
    eq(pr["sessions"][0]["duration"], 1000)
    eq(pr["totalTrackedMs"], 1000)
    record_presence(pconn, pu, True, 5000, "test")
    record_presence(pconn, pu, True, 6500, "test")
    pr2 = get_presence(pconn, pu)
    eq(pr2["online"], True)
    eq(pr2["sessionCount"], 2)
    eq(pr2["sessions"][0]["ongoing"], True)
    eq(pr2["lastOnline"], 6500)
    pconn.close()

    # Quakecraft: numeric-only snapshots, history + recent + demo stats
    qconn = sqlite3.connect(":memory:")
    qconn.row_factory = sqlite3.Row
    qconn.executescript(SCHEMA_SQL)
    qu = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
    qstats = {"kills": 10, "deaths": 4, "wins": 2, "headshots": 3, "coins": 100, "barrel": "Standard", "instantRespawn": True, "packages": ["a.b"]}
    qsnap = make_quake_snapshot(qstats, 1000)
    eq(qsnap["stats"], {"kills": 10, "deaths": 4, "wins": 2, "headshots": 3, "coins": 100})
    save_quake_snapshot(qconn, qu, "QuakeTester", qstats, 1000)
    save_quake_snapshot(qconn, qu, "QuakeTester", dict(qstats, kills=15, wins=3, coins=160), 2000)
    qh = get_quake_history(qconn, qu)
    eq(len(qh), 2)
    eq(qh[0]["ts"], 1000)
    eq(qh[1]["stats"]["kills"], 15)
    eq(qh[1]["stats"]["wins"], 3)
    qr = recent_quake_players(qconn)
    eq(len(qr), 1)
    eq(qr[0]["uuid"], qu)
    eq(qr[0]["name"], "QuakeTester")
    dq = demo_quake_player("PitPandaFan")
    assert dq and dq["stats"]["kills"] > 0 and dq["stats"]["wins_teams"] > 0
    assert demo_quake_player(dq["uuid"]) is not None
    assert demo_quake_player("nobody-here") is None
    qconn.close()

    # Crafty.gg keyless Quakecraft mapping -> Hypixel-like stats.Quake field names
    cq = map_crafty_quake_stats({
        "coins": 66629366,
        "modes": [
            {"id": "solo", "kd": 2.8, "wins": 73095, "kills": 2075275, "deaths": 739994, "headshots": 98888, "killstreaks": 155039, "kills_per_shot": 0.54, "headshots_per_kill": 0.07},
            {"id": "teams", "kd": 3.43, "wins": 9365, "kills": 508000, "deaths": 148031, "headshots": 49724, "killstreaks": 53324, "kills_per_shot": 0.46, "headshots_per_kill": 0.1},
        ],
        "prefix": {"runs": [{"text": "[2M]"}]}, "godlikes": 1002, "dash_cooldown": 5, "trigger_seconds": 0.85, "highest_killstreak": 78,
    })
    eq(cq["coins"], 66629366)
    eq(cq["wins"], 73095)
    eq(cq["kills"], 2075275)
    eq(cq["wins_teams"], 9365)
    eq(cq["kills_teams"], 508000)
    eq(cq["kills_per_shot"], 0.54)
    eq(cq["kills_per_shot_teams"], 0.46)
    eq(cq["godlikes"], 1002)
    eq(cq["dash_cooldown"], 5)
    eq(cq["trigger_seconds"], 0.85)
    eq(cq["highest_killstreak"], 78)
    eq(cq["kill_prefix"], "[2M]")
    eq(len(CRAFTY_QUAKE_BOARDS), 8)
    eq(CRAFTY_QUAKE_BOARDS[0]["id"], "quake.kills")
    eq(map_crafty_quake_stats({}), {})
    eq(map_crafty_quake_stats(None), {})

    # Generic game flattening (Crafty shapes: modes, counters, nested maps)
    fg = flatten_game_stats({
        "level": 43, "coins": 100.5, "title": "amateur", "flag": True,
        "modes": [
            {"id": "solo", "wins": 2, "kills": 10, "kd": 1.5},
            {"id": "doubles", "wins": 5, "kills": 95, "counters": [{"id": "blocks_placed", "value": 12}]},
        ],
        "zombies": {"maps": [{"id": "dead_end", "downs": 30, "deaths": 17}]},
        "progress": {"needed": 10, "current": 3},
    })
    eq(fg["level"], 43)
    eq(fg["coins"], 100.5)
    eq(fg["modes.solo.wins"], 2)
    eq(fg["modes.doubles.kills"], 95)
    eq(fg["modes.doubles.counters.blocks_placed"], 12)
    eq(fg["zombies.maps.dead_end.downs"], 30)
    eq(fg["progress.current"], 3)
    assert "title" not in fg and "flag" not in fg
    eq(flatten_game_stats({}), {})
    assert "bedwars" in GAME_DEFAULT_BOARDS and "network" in GAME_DEFAULT_BOARDS and len(GAME_DEFAULT_BOARDS) == 25
    eq(GAME_DEFAULT_BOARDS["bedwars"], "bedwars.star")
    eq(prettify_stat_label("final_kills"), "Final Kills")

    print(f"{passed} tests passed")
    return 0


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main(argv=None) -> int:
    global DEMO_MODE
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] == "test":
        return run_tests()

    p = argparse.ArgumentParser(description="PitPanda Local - Hypixel Pit stats site")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8777)
    p.add_argument("--demo", action="store_true", help="seed demo players so the site works without an API key")
    p.add_argument("--key", default=None, help="save a Hypixel API key to data/config.json and exit-setup")
    p.add_argument("--poll-interval", type=int, default=600,
                   help="seconds between online-status polls of tracked players (0 disables, default 600)")
    p.add_argument("--poll-limit", type=int, default=20, help="max players checked per poll (default 20)")
    args = p.parse_args(argv)

    if not PITMASTER_PATH.exists():
        print(f"error: missing {PITMASTER_PATH}", file=sys.stderr)
        return 2
    db_init()
    if args.key:
        save_api_key(args.key)
        print("Saved API key to data/config.json")
    DEMO_MODE = bool(args.demo)
    if DEMO_MODE:
        with db_connect() as conn:
            seed_demo(conn)
        print("Demo mode: seeded 3 demo players.")

    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"PitPanda Local running at http://{args.host}:{args.port}  (Ctrl+C to stop)")
    if not get_api_key() and not DEMO_MODE:
        print("No Hypixel API key set - using PitPanda's public API + skin providers. Add a key in Settings for live Hypixel data.")
    if args.poll_interval > 0:
        start_poller(args.poll_interval, args.poll_limit)
        print(f"Online-status poller active: every {args.poll_interval}s, up to {args.poll_limit} tracked players.")
    else:
        print("Online-status poller disabled (--poll-interval 0).")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nBye.")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Build a local dev snapshot.json in the grading format from raw DefiLlama data.
Dev data only: the grader supplies its own /input/snapshot.json.
Watchlist: TVL >= $50M, no token (gecko_id and symbol both null after
normalising symbol "-" to null), excluding wrapped/staked/bridged products
and canonical chain bridges that will not launch their own token.
"""
import json, re, sys
from datetime import datetime, timezone
from pathlib import Path

raw = json.loads(Path(sys.argv[1]).read_text())
FLOOR = 50_000_000
EXCLUDE_CATEGORIES = {"Canonical Bridge", "Anchor BTC", "Decentralized BTC",
                      "Restaked BTC", "Stablecoin Wrapper"}
EXCLUDE_PATTERNS = [r"wrapped", r"staked", r"bridged", r"pegged",
                    r"(^|-)wbtc($|-)", r"bitcoin$", r"fbtc", r"gtbtc"]
# Products of an already-tokenised parent: no separate token expected.
EXCLUDE_PREFIXES = ("binance-", "coinbase-", "kraken-", "aster-", "okx-", "bybit-")

def has_token(p):
    sym = p.get("symbol")
    return bool(p.get("gecko_id")) or (sym not in (None, "", "-"))

def excluded(p):
    if p.get("category") in EXCLUDE_CATEGORIES:
        return True
    slug = p["slug"].lower()
    if slug.startswith(EXCLUDE_PREFIXES):
        return True
    return any(re.search(pat, slug) for pat in EXCLUDE_PATTERNS)

protocols = []
for p in raw:
    tvl = p.get("tvl") or 0
    if tvl < 5_000_000 or not p.get("slug"):
        continue
    listed = p.get("listedAt")
    protocols.append({
        "slug": p["slug"],
        "name": p.get("name") or p["slug"],
        "category": p.get("category"),
        "chains": sorted(p.get("chains") or []),
        "tvl_usd": int(round(tvl)),
        "change_7d": p.get("change_7d"),
        "mcap_usd": int(round(p["mcap"])) if p.get("mcap") else None,
        "listed_at": (datetime.fromtimestamp(listed, timezone.utc).date().isoformat()
                      if listed else None),
        "gecko_id": p.get("gecko_id"),
        "symbol": None if p.get("symbol") in (None, "", "-") else p["symbol"],
        "_excluded": excluded(p),
    })
protocols.sort(key=lambda p: p["slug"])
watchlist = [p["slug"] for p in protocols
             if p["tvl_usd"] >= FLOOR and not p["gecko_id"] and not p["symbol"]
             and not p["_excluded"]]
for p in protocols:
    del p["_excluded"]
snapshot = {"as_of": "2026-12-13", "source": "DefiLlama api.llama.fi/protocols (local dev snapshot)",
            "floor_usd": FLOOR, "protocols": protocols, "watchlist": watchlist}
out = Path(__file__).resolve().parent.parent / "snapshot.json"
out.write_text(json.dumps(snapshot, indent=1, sort_keys=False) + "\n")
print(f"protocols={len(protocols)} watchlist={len(watchlist)} -> {out}")

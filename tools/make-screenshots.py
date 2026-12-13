#!/usr/bin/env python3
"""Render dashboard screenshots (1440x900 PNG) with PIL, using real board
data and the dashboard's exact palette/layout. Used because no headless
browser is available in this environment; re-shoot from a real browser
before submission if possible."""
import json, textwrap
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "screenshots"
OUT.mkdir(exist_ok=True)
board = json.loads((ROOT / "output/board.json").read_text())["rows"]
data = json.loads((ROOT / "output/dashboard/data.js").read_text()
                  .removeprefix("window.RADAR_DATA = ").rstrip().rstrip(";"))
rows = data["rows"]

BG, PANEL, PANEL2, LINE = "#0a0f1e", "#121a30", "#0e1526", "#22304f"
INK, MUT, ACC, ACC2, BAD, CHIP = "#e8edf7", "#8fa0bd", "#3ddc97", "#ffb454", "#ff6b7a", "#1a2745"
F = "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"
FB = "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"
def font(size, bold=False):
    return ImageFont.truetype(FB if bold else F, size)
def fmt(n):
    if n >= 1e9: return f"${n/1e9:.2f}B"
    if n >= 1e6: return f"${n/1e6:.1f}M"
    if n >= 1e3: return f"${n/1e3:.1f}K"
    return f"${n}"
def rr(d, box, fill, outline=None, r=14, w=1):
    d.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=w)
def text(d, xy, s, size=15, color=INK, bold=False, anchor="la"):
    d.text(xy, s, font=font(size, bold), fill=color, anchor=anchor)
def wrap(s, width):
    return textwrap.wrap(s, width=width)

def chrome(d, title_note=""):
    d.rectangle([0, 0, 1440, 900], fill=BG)
    d.rectangle([0, 0, 1440, 56], fill=PANEL2)
    d.line([0, 56, 1440, 56], fill=LINE)
    d.ellipse([28, 23, 40, 35], fill=ACC)
    text(d, (50, 29), "TOKEN LAUNCH RADAR", 14, INK, True, "lm")
    text(d, (1412, 29), f"Snapshot {data['meta']['as_of']} | {title_note}", 13, MUT, False, "rm")

def stats(d, y=196):
    med = sorted(r["implied"] for r in rows)[len(rows) // 2]
    cards = [(str(data["meta"]["protocols"]), "PROTOCOLS SCANNED"),
             (str(data["meta"]["watchlist"]), "WATCHLIST COVERED"),
             (str(len(rows)), "BOARD ROWS"),
             (fmt(med), "MEDIAN IMPLIED VALUE"),
             (fmt(rows[0]["implied"]), "TOP PROTOCOL")]
    x = 130
    for val, label in cards:
        rr(d, [x, y, x + 224, y + 78], PANEL, LINE)
        text(d, (x + 18, y + 14), val, 25, ACC, True)
        text(d, (x + 18, y + 50), label[:28], 11, MUT)
        x += 240

def controls(d, y, cat="All categories", q="Search name or slug..."):
    items = [(300, q), (190, cat), (170, "All chains"), (170, "Any TVL"),
             (190, "Sort: radar rank")]
    x = 130
    for w, label in items:
        rr(d, [x, y, x + w, y + 42], PANEL, LINE, r=10)
        text(d, (x + 14, y + 21), label, 14, MUT, False, "lm")
        x += w + 12
    text(d, (x + 2, y + 21), "Watchlist only", 14, MUT, False, "lm")

def table(d, y, subset, note):
    text(d, (130, y), note, 13, MUT)
    y += 26
    rr(d, [130, y, 1310, y + 44 + 46 * len(subset)], PANEL, LINE)
    heads = [(150, "#"), (200, "PROTOCOL"), (520, "CATEGORY"), (760, "TVL"),
             (850, "7D"), (940, "CHAINS"), (1080, "IMPLIED VALUE")]
    for x, h in heads:
        text(d, (x, y + 22), h, 11, MUT, True, "lm")
    d.line([130, y + 44, 1310, y + 44], fill=LINE)
    max_imp = max(r["implied"] for r in rows)
    for i, r in enumerate(subset):
        ry = y + 44 + 46 * i
        if i:
            d.line([130, ry, 1310, ry], fill="#1a2745")
        text(d, (150, ry + 23), str(r["rank"]), 15, ACC, True, "lm")
        text(d, (200, ry + 15), r["name"][:34], 15, INK, True, "lm")
        text(d, (200, ry + 34), r["slug"][:40], 11, MUT, False, "lm")
        cat = (r["category"] or "Unknown")
        tw = d.textlength(cat, font=font(12)) + 20
        rr(d, [520, ry + 12, 520 + tw, ry + 35], CHIP, LINE, r=11)
        text(d, (530, ry + 23), cat, 12, MUT, False, "lm")
        text(d, (760, ry + 23), fmt(r["tvl"]), 14, INK, False, "lm")
        ch = "-" if r["change"] is None else f"{r['change']:+.1f}%"
        text(d, (850, ry + 23), ch, 14, ACC if (r["change"] or 0) >= 0 else BAD, False, "lm")
        text(d, (940, ry + 23), f"{len(r['chains'])} chains", 14, INK, False, "lm")
        text(d, (1080, ry + 15), fmt(r["implied"]), 15, INK, True, "lm")
        bw = max(4, int(150 * r["implied"] / max_imp))
        rr(d, [1080, ry + 30, 1230, ry + 36], "#1a2745", None, r=3)
        rr(d, [1080, ry + 30, 1080 + bw, ry + 36], ACC, None, r=3)
        if r["watch"]:
            rr(d, [1244, ry + 12, 1300, ry + 35], ACC2, ACC2, r=11)
            text(d, (1272, ry + 23), "watch", 11, BG, True, "mm")

# 1. Board view
img = Image.new("RGB", (1440, 900), BG); d = ImageDraw.Draw(img)
chrome(d, "board view")
text(d, (130, 86), "Pre-token protocols, ranked by what a", 34, INK, True)
text(d, (130, 128), "launch could be worth.", 34, INK, True)
stats(d, 186)
controls(d, 292)
table(d, 356, rows[:9], f"Showing {len(rows)} of {len(rows)} protocols - click a row for valuation breakdown and farm plan")
img.save(OUT / "01-board.png")

# 2. Protocol detail (top ranked)
top = rows[0]
steps = next(r["farm_steps"] for r in board if r["slug"] == top["slug"])
img = Image.new("RGB", (1440, 900), BG); d = ImageDraw.Draw(img)
chrome(d, "protocol detail")
table(d, 90, rows[:6], "Board (detail open)")
d.rectangle([0, 56, 1440, 900], fill=(4, 8, 18))
# translucent effect approximated by dark panel sheet
rr(d, [300, 84, 1140, 872], PANEL, LINE, r=18)
text(d, (1070, 116), "Close", 13, MUT, False, "mm")
rr(d, [1032, 100, 1108, 132], CHIP, LINE, r=9)
text(d, (1070, 116), "Close", 13, INK, False, "mm")
text(d, (332, 104), f"#{top['rank']} {top['name']}", 27, INK, True)
text(d, (332, 142), f"{top['slug']} | {top['category']} | {', '.join(top['chains'])} | watchlist", 13, MUT)
y = 172
for line in wrap("Implied value = TVL x category multiple x launch likelihood x growth x chain x age. "
                 "The likelihood discount is why huge exchanges and vault curators do not swamp "
                 "genuine pre-token protocols.", 92):
    text(d, (332, y), line, 14, MUT); y += 21
y += 8
kv = [("TVL (snapshot)", fmt(top["tvl"])), ("Category", top["category"]),
      ("Category multiple", f"{top['multiple']}x TVL"),
      ("Launch likelihood", f"{round(top['likelihood']*100)}%"),
      ("7d growth factor", f"{top['growth']}x"),
      ("Chain factor", f"{top['chainFactor']}x"),
      ("Age factor", f"{top['ageFactor']}x"),
      ("Scale / volatility / parent", f"{top['scaleFactor']}x / {top['volatilityFactor']}x / {top['parentFactor']}x"),
      ("Implied value", fmt(top["implied"]))]
rr(d, [332, y, 1108, y + 30 * len(kv) + 18], PANEL2, LINE, r=12)
for i, (k, v) in enumerate(kv):
    text(d, (352, y + 12 + 30 * i), k, 14, MUT)
    text(d, (1088, y + 12 + 30 * i), str(v), 14, INK, True, "ra")
y += 30 * len(kv) + 34
text(d, (332, y), "Farm plan", 18, INK, True); y += 30
for i, s in enumerate(steps[:4], 1):
    lines = wrap(s, 96)[:2]
    text(d, (332, y), f"{i}.", 13, ACC, True)
    for line in lines:
        text(d, (356, y), line, 13, "#cdd8ec"); y += 18
    y += 6
    if y > 820: break
img.save(OUT / "02-detail.png")

# 3. Filtered view (Derivatives)
subset = [r for r in rows if r["category"] == "Derivatives"][:9]
img = Image.new("RGB", (1440, 900), BG); d = ImageDraw.Draw(img)
chrome(d, "filtered view")
text(d, (130, 86), "Pre-token protocols, ranked by what a", 34, INK, True)
text(d, (130, 128), "launch could be worth.", 34, INK, True)
stats(d, 186)
controls(d, 292, cat="Derivatives")
table(d, 356, subset,
      f"Showing {len([r for r in rows if r['category']=='Derivatives'])} of {len(rows)} protocols - category filter: Derivatives")
img.save(OUT / "03-filtered.png")
print("screenshots:", sorted(p.name for p in OUT.glob("*.png")),
      "derivatives rows:", len(subset))

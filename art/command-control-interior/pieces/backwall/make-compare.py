"""Pair reference crops with same-camera Three.js renders (MODELING.md section 6)."""
import json
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent
sheet = Image.open(root / "reference-sheet-v1.png").convert("RGB")
panels = json.loads((root / "sheet-panels.json").read_text())
rows = []
for p in panels:
    ref = sheet.crop(p["box"])
    model = Image.open(root / ("render-" + p["name"] + ".png")).convert("RGB")
    row = Image.new("RGB", (ref.width * 2 + 24, ref.height + 35), "#242129")
    row.paste(ref, (0, 35))
    row.paste(model, (ref.width + 24, 35))
    draw = ImageDraw.Draw(row)
    draw.text((10, 10), p["name"].upper() + " — REFERENCE", fill="white")
    draw.text((ref.width + 34, 10), "FORMA MODEL", fill="white")
    row.save(root / ("compare-" + p["name"] + ".png"))
    rows.append(row)
out = Image.new("RGB", (max(r.width for r in rows), sum(r.height for r in rows) + 16 * len(rows)), "#242129")
y = 0
for row in rows:
    out.paste(row, (0, y))
    y += row.height + 16
out.thumbnail((1800, 1800))
out.save(root / "compare.png")
print(root / "compare.png")

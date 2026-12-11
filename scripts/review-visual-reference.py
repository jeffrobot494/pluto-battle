"""Decode every capture and build disposable review contact sheets (requires Pillow)."""
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageStat

root = Path('docs/visual-reference')
out = Path('artifacts/visual-reference-review')
out.mkdir(parents=True, exist_ok=True)
groups = {}
report = []
for path in sorted(root.rglob('*.png')):
    with Image.open(path) as image:
        image.load()
        rgb = image.convert('RGB')
        variance = sum(ImageStat.Stat(rgb.resize((64, 64))).var) / 3
        if variance < 1:
            raise RuntimeError(f'Nearly uniform capture: {path}')
        report.append({'file': path.as_posix(), 'size': list(image.size), 'variance': variance})
    relative = path.relative_to(root)
    group = '/'.join(relative.parts[:2]) if relative.parts[0] == 'battlefields' else relative.parts[0]
    groups.setdefault(group, []).append(path)

for group, paths in groups.items():
    for start in range(0, len(paths), 24):
        batch = paths[start:start + 24]
        sheet = Image.new('RGB', (1200, ((len(batch) + 3) // 4) * 225), '#26302c')
        draw = ImageDraw.Draw(sheet)
        for i, path in enumerate(batch):
            x, y = (i % 4) * 300, (i // 4) * 225
            with Image.open(path) as image:
                image.thumbnail((292, 196))
                sheet.paste(image, (x + (300 - image.width) // 2, y))
            draw.text((x + 5, y + 200), path.stem[:40], fill='white')
        sheet.save(out / f'{group.replace("/", "-")}-{start // 24 + 1}.jpg', quality=90)

(out / 'decode-report.json').write_text(json.dumps(report, indent=2))
print(f'Decoded {len(report)} nonuniform images; contact sheets in {out}')

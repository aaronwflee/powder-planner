"""Render the link-preview image (data/og.png) from today's forecast.

Run by the daily 12 PM job after data/latest.json is written. Shows the
three best snow windows on your resort list over a mountain backdrop.
"""
import json
import math
import random
from datetime import date
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONTS = ROOT / 'assets' / 'fonts'
W, H = 1200, 630


def font(name, size):
    return ImageFont.truetype(str(FONTS / name), size)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def ridge(seed, base, peaks, noise):
    """Jagged ridgeline: the highest of several triangular peaks at each x."""
    rnd = random.Random(seed)
    tops = [(rnd.uniform(-100, W + 100), rnd.uniform(0.4, 1) * peaks, rnd.uniform(0.45, 0.9)) for _ in range(7)]
    pts = []
    for x in range(-10, W + 11, 6):
        lift = max(max(0, hgt - abs(x - cx) * slope) for cx, hgt, slope in tops)
        pts.append((x, base - lift + rnd.uniform(-noise, noise)))
    return pts


def background():
    img = Image.new('RGB', (W, H))
    d = ImageDraw.Draw(img)
    top, bot = (6, 14, 32), (23, 58, 120)
    for y in range(H):
        d.line([(0, y), (W, y)], fill=lerp(top, bot, y / H))
    # Soft glow behind the peaks.
    glow = Image.new('L', (W, H), 0)
    ImageDraw.Draw(glow).ellipse([W * 0.35, H * 0.25, W * 1.25, H * 1.3], fill=120)
    glow = glow.filter(ImageFilter.GaussianBlur(120))
    img = Image.composite(Image.new('RGB', (W, H), (92, 196, 239)), img, glow.point(lambda v: v * 0.45))
    d = ImageDraw.Draw(img)
    layers = [(11, 430, 300, 2, (40, 84, 158), 250), (23, 500, 210, 2.5, (22, 52, 108), 330), (37, 575, 140, 3, (10, 26, 58), None)]
    for seed, base, peaks, noise, col, snowline in layers:
        pts = ridge(seed, base, peaks, noise)
        d.polygon(pts + [(W + 10, H), (-10, H)], fill=col)
        if snowline:
            # Snow on everything above the snowline, with a ragged lower edge.
            rnd = random.Random(seed + 1)
            cap = Image.new('L', (W, H), 0)
            cd = ImageDraw.Draw(cap)
            cd.polygon(pts + [(W + 10, H), (-10, H)], fill=255)
            edge = [(x, snowline + rnd.uniform(-14, 14) + 10 * math.sin(x / 37)) for x in range(-10, W + 11, 14)]
            cd.polygon(edge + [(W + 10, H), (-10, H)], fill=0)
            snow = (214, 230, 248) if seed == 11 else (150, 180, 220)
            img.paste(Image.new('RGB', (W, H), snow), (0, 0), cap)
            d = ImageDraw.Draw(img)
    rnd = random.Random(5)
    for _ in range(140):  # snowfall
        x, y, r = rnd.uniform(0, W), rnd.uniform(0, H), rnd.choice([1, 1, 1.5, 2, 2.5])
        a = rnd.randint(90, 230)
        d.ellipse([x - r, y - r, x + r, y + r], fill=lerp((23, 58, 120), (255, 255, 255), a / 255))
    return img


def dshort(s):
    d = date.fromisoformat(s)
    return d.strftime('%b ') + str(d.day)


def drange(a, b):
    da, db = date.fromisoformat(a), date.fromisoformat(b)
    return f"{da.strftime('%b')} {da.day}–{db.day}" if da.month == db.month else f"{dshort(a)}–{dshort(b)}"


def main():
    latest = json.loads((ROOT / 'data' / 'latest.json').read_text())
    resorts = {r['id']: r for r in json.loads((ROOT / 'resorts.json').read_text())}
    picks = []
    for rid, rec in latest.get('resorts', {}).items():
        bw = (rec.get('forecast') or {}).get('bestWindow')
        if rid in resorts and bw:
            picks.append((bw.get('score') or 0, resorts[rid]['name'], bw))
    picks.sort(key=lambda p: -p[0])
    picks = sorted(picks[:3], key=lambda p: -(p[2].get('snow') or 0))

    img = background()
    d = ImageDraw.Draw(img)
    d.text((64, 52), 'POWDER PLANNER', font=font('InterDisplay-Black.otf', 30), fill=(127, 196, 255))
    when = date.fromisoformat(latest.get('laDate')) if latest.get('laDate') else date.today()
    d.text((64, 92), 'Best snow windows', font=font('InterDisplay-Bold.otf', 64), fill=(255, 255, 255))
    d.text((66, 166), f"Next 10 days · forecast {when.strftime('%a %b')} {when.day}", font=font('Inter-Medium.otf', 26), fill=(176, 198, 228))

    # Glassy cards for the top three.
    top = max([p[2].get('snow') or 0 for p in picks] + [1])
    y = 230
    for i, (_, name, bw) in enumerate(picks):
        card = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        cd = ImageDraw.Draw(card)
        cd.rounded_rectangle([56, y, 760, y + 104], radius=20, fill=(8, 20, 44, 170), outline=(127, 196, 255, 70), width=2)
        img.paste(Image.alpha_composite(img.convert('RGBA'), card).convert('RGB'))
        d = ImageDraw.Draw(img)
        d.text((84, y + 14), f"{i + 1}", font=font('InterDisplay-Black.otf', 30), fill=(92, 196, 239))
        d.text((124, y + 12), name, font=font('InterDisplay-Bold.otf', 36), fill=(255, 255, 255))
        sub = drange(bw['start'], bw['end']) + (f" · {bw['quality'].lower()}" if bw.get('quality') else '')
        d.text((126, y + 60), sub, font=font('Inter-Medium.otf', 22), fill=(176, 198, 228))
        snow = bw.get('snow') or 0
        label = f'{round(snow)}"'
        f = font('InterDisplay-Black.otf', 56)
        tw = d.textlength(label, font=f)
        d.text((740 - tw, y + 12), label, font=f, fill=(255, 255, 255))
        bar = 230 * min(1, snow / top)
        d.rounded_rectangle([480, y + 86, 480 + 230, y + 92], radius=4, fill=(30, 60, 110))
        d.rounded_rectangle([480, y + 86, 480 + max(8, bar), y + 92], radius=4, fill=(92, 196, 239))
        y += 120
    if not picks:
        d.text((64, 260), 'No forecasts yet', font=font('InterDisplay-Bold.otf', 44), fill=(255, 255, 255))
    out = ROOT / 'data' / 'og.png'
    img.save(out, optimize=True)
    print('wrote', out, out.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

"""Bake the Start screen's small WebP textures. Requires NumPy and Pillow."""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image


OUT = Path(__file__).resolve().parents[1] / "src" / "assets"
OUT.mkdir(parents=True, exist_ok=True)
RNG = np.random.default_rng(77311)


def axes(width, height):
    return np.meshgrid(np.arange(width) / width, np.arange(height) / height)


def noise(x, y, tiles_x, tiles_y=None, *, rng=RNG):
    if tiles_y is None:
        tiles_y = tiles_x
    lattice = rng.random((tiles_y, tiles_x))
    px, py = x * tiles_x, y * tiles_y
    u, v = np.floor(px).astype(int), np.floor(py).astype(int)
    fx, fy = px % 1, py % 1
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a = lattice[v % tiles_y, u % tiles_x] * (1 - fx) + lattice[v % tiles_y, (u + 1) % tiles_x] * fx
    b = lattice[(v + 1) % tiles_y, u % tiles_x] * (1 - fx) + lattice[(v + 1) % tiles_y, (u + 1) % tiles_x] * fx
    return a * (1 - fy) + b * fy


def color(value):
    return np.array(value, dtype=float)


def save(name, rgb, quality=87, lossless=False):
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(
        OUT / (name + ".webp"), quality=quality, lossless=lossless, method=6)


def sky():
    x, y = axes(1280, 1000)
    cloud = noise(x, y, 6, 6) * .48 + noise(x, y, 16, 16) * .32 + noise(x, y, 38, 39) * .20
    detail = noise(x, y, 72, 65) * .64 + noise(x, y, 148, 136) * .36
    base = color((5, 7, 20)) + (cloud ** 3)[..., None] * color((15, 14, 50))
    for offset, px, multiplier, tint in [
        (.22, .24, .40, (15, 133, 93)), (.10, .67, -.35, (117, 31, 187)),
        (.54, .75, .25, (32, 47, 125)), (.42, .12, -.3, (63, 38, 141)),
    ]:
        distance = y - offset + (x - px) * multiplier + (cloud - .5) * .31
        arc = np.exp(-abs(distance) * 15 - (x - px) ** 2 * 10)
        streak = np.exp(-abs(distance + (detail - .5) * .09) * 92 - (x - px) ** 2 * 13)
        base += ((arc * .52 + streak * .47) * cloud ** 1.75)[..., None] * color(tint)
    for _ in range(760):
        sx, sy = RNG.integers(2, 1278), RNG.integers(2, 998)
        glow = RNG.uniform(.07, .49) ** 1.6
        tint = color((155, 196, 255)) if RNG.random() < .70 else color((161, 101, 255))
        base[sy, sx] += tint * (glow + .08)
        if glow > .26:
            base[sy - 1:sy + 2, sx - 1:sx + 2] += tint * .08
    save("start-sky", base, 86)


def planet():
    rng = np.random.default_rng(61257)
    x, y = axes(1536, 768)
    broad = noise(x, y, 11, 8, rng=rng)
    warp = noise(x, y, 22, 19, rng=rng) - .5
    rock = noise(x + warp * .035, y + (broad - .5) * .045, 49, 36, rng=rng)
    detail = noise(x, y, 122, 88, rng=rng)
    grain = noise(x, y, 310, 155, rng=rng)
    uplands = np.clip((broad + rock * .19 - .44) * 2.2, 0, 1)
    ridges = (1 - abs(2 * rock - 1)) ** 5 * (.33 + .67 * detail) * uplands
    canyon = np.exp(-abs(rock + (detail - .5) * .20 - .34) * 31) * uplands * (.42 + .58 * detail)
    dune_phase = 2 * np.pi * (y * 58 + warp * 2.8 + broad * 3.2)
    dunes = np.sin(dune_phase) * (1 - uplands) * (.26 + .74 * detail)
    elevation = broad * .49 + detail * .09 + ridges * .28 - canyon * .23 + dunes * .034

    # Soft rims and darker basins make craters legible from orbit.
    craters = [(rng.random(), rng.uniform(.07, .93), rng.uniform(.009, .027)) for _ in range(36)]
    craters += [(.27, .23, .031), (.39, .17, .024), (.34, .33, .022)]
    for cx, cy, radius in craters:
        dx = (x - cx + .5) % 1 - .5
        distance = np.hypot(dx * 2 * max(.40, np.sin(np.pi * cy)), y - cy) / radius + (detail - .5) * .16
        elevation += np.exp(-((distance - .83) * 6) ** 2) * .071 - np.clip(1 - distance ** 2, 0, 1) * .12
    relief = np.clip((np.roll(elevation, 1, axis=1) - np.roll(elevation, -1, axis=1) +
                      np.roll(elevation, -1, axis=0) - np.roll(elevation, 1, axis=0)) * 5.8, -.44, .42)
    sand = np.clip((1 - uplands) * .58 + broad * .20 + rock * .21 + dunes * .14, 0, 1)
    base = color((91, 31, 22)) + sand[..., None] * color((134, 64, 43))
    base -= canyon[..., None] * color((42, 26, 19))
    base *= (1 + relief + (grain - .5) * .22 + (detail - .5) * .13)[..., None]
    save("start-planet", base, 88)

    x, y = axes(768, 384)
    front = noise(x, y, 20, 15, rng=rng)
    filaments = noise(x + (front - .5) * .04, y, 89, 42, rng=rng)
    dust = np.zeros_like(x)
    for cx, cy, span, strength in [(.26, .33, .058, .82), (.39, .24, .066, .96),
                                   (.49, .14, .045, .66), (.73, .54, .10, .72), (.96, .73, .085, .78)]:
        dx = ((x - cx + .5) % 1 - .5) / span
        dy = (y - cy) / (span * .63)
        radius = np.hypot(dx, dy)
        angle = np.arctan2(dy, dx)
        arms = .5 + .5 * np.sin(2 * angle - 7.2 * radius + (front - .5) * 1.9)
        wisps = np.clip((front * .48 + filaments * .22 + arms * .44 - .27) * 1.7, 0, 1)
        dust = np.maximum(dust, wisps * np.exp(-1.4 * radius ** 2) * strength)
    save("start-dust", dust * 255, 84)


def map_art():
    x, y = axes(512, 512)
    detail = noise(x, y, 14) * .62 + noise(x, y, 56) * .26 + noise(x, y, 112) * .12 - .5
    land = np.minimum.reduce([
        ((x - .50) * 2.15) ** 2 + ((y - .60) * 5.1 + .55 * np.sin(x * 11)) ** 2,
        ((x - .37) * 4.3) ** 2 + ((y - .43) * 4.5 + .41 * np.sin(x * 21)) ** 2,
        ((x - .68) * 7.4) ** 2 + ((y - .31) * 10.9) ** 2,
    ]) + detail * 1.2
    land -= np.exp(-((x - .5) * 4.8) ** 2) * .44
    sea = np.clip(1.03 - land, 0, 1)
    latitude = (.5 + .5 * np.cos(y * 110 + detail * 9)) ** 24
    relief = np.exp(-abs(land - 1) * 32) * .79 + sea * (.34 + latitude * .15)
    save("start-map", relief[..., None] * color((193, 255, 230)), 87)


def effects():
    x, y = axes(128, 128)
    radius = np.hypot(x - .5, y - .5)
    clouds = noise(x, y, 6) * .56 + noise(x, y, 13) * .29 + noise(x, y, 40) * .15
    edge = np.clip((.49 - radius + (clouds - .5) * .22) * 4, 0, 1)
    fire = np.clip((.43 - radius + (clouds - .5) * .32) * 2.65, 0, .95)
    burst = color((241, 53, 32)) + (fire * (.54 + clouds * .65))[..., None] * color((44, 223, 116))
    smoke = color((48, 41, 74)) + (clouds ** 1.55)[..., None] * color((168, 110, 130))
    flash = np.exp(-radius * radius * 26) * np.clip((.5 - radius) * 7, 0, 1)
    ring = np.exp(-abs(radius - .36) * 71) * np.clip((.49 - radius) * 12, 0, 1)
    atlas = np.zeros((256, 256, 4))
    atlas[:128, :128] = np.dstack((burst, (fire ** .60 + flash * .20) * edge * 255))
    atlas[:128, 128:] = np.dstack((smoke, edge ** 1.9 * (clouds + .2) * 234))
    atlas[128:, :128] = np.dstack((np.full((*radius.shape, 3), (255, 184, 62)), flash * 255))
    atlas[128:, 128:] = np.dstack((np.full((*radius.shape, 3), (253, 124, 52)), ring * 255))
    save("start-effects", atlas, 86)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--planet-only", action="store_true", help="Rebuild only the desert surface and weather map.")
    args = parser.parse_args()
    if args.planet_only:
        planet()
    else:
        sky()
        planet()
        map_art()
        effects()

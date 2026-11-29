from math import isfinite

import numpy as np
from PIL import Image

from layout import W, SCALE, row_groups

GAP = 7
SECOND_ROW = 4030


def ink_mask(image):
    # Include colors as well as gray ink. A split must leave a clear corridor.
    return np.asarray(image.convert("RGB")).min(axis=2) < 185


def split_position(mask, axis, fraction):
    occupied = mask.any(axis=0 if axis == "x" else 1)
    edge = round(fraction * len(occupied))
    margin = max(3, round(len(occupied) * .003))
    if min(edge, len(occupied) - edge) < 32 or occupied[edge-margin:edge+margin].any():
        return None
    return edge


def suggest_split(image):
    axis = "x" if image.width >= image.height else "y"
    if not ink_mask(image).any():
        return None
    mask = np.asarray(image.convert("RGB")).min(axis=2) < 230
    for percent in sorted(range(25, 76), key=lambda value: abs(value - 50)):
        position = split_position(mask, axis, percent / 100)
        if position is None:
            continue
        left, right = np.split(mask, [position], axis=1 if axis == "x" else 0)
        if left.any() and right.any():
            return {"axis": axis, "fraction": percent / 100}
    return None


def split_photo(image, split):
    if split is None:
        return [image]
    axis, fraction = split.get("axis"), split.get("fraction")
    if axis not in ("x", "y") or type(fraction) not in (int, float) or not isfinite(fraction) or not .1 <= fraction <= .9:
        return []
    mask = np.asarray(image.convert("RGB")).min(axis=2) < 230
    position = split_position(mask, axis, fraction)
    if position is None:
        return []
    width, height = image.size
    if axis == "x":
        return [image.crop((0, 0, position, height)), image.crop((position, 0, width, height))]
    return [image.crop((0, 0, width, position)), image.crop((0, position, width, height))]


def typical_ink_height(image):
    mask = ink_mask(image)
    # Look for sustained runs across the image, so a thin grid line or dust does
    # not determine the printed height of a complete line of handwriting.
    occupied = (mask.sum(axis=1) >= max(3, image.width * .008))
    boundaries = np.flatnonzero(np.diff(np.r_[False, occupied, False]))
    lengths = boundaries[1::2] - boundaries[::2]
    bands = lengths[(lengths >= 5) & (lengths <= image.height * .8)]
    return float(np.median(bands)) if bands.size else max(1, min(image.size) * .25)


def page_layout(images, ink_sizes, row_height):
    if not images:
        return [], (float("inf"), 0)
    height = row_height // 15 - 15
    ratios = [image.width / image.height for image in images]

    def score(boxes):
        return (round(min(h * weight for (_, _, _, h), weight in zip(boxes, ink_sizes)), 3),
                sum(w*h for _, _, w, h in boxes))

    boxes = max(row_groups(ratios, W, height, GAP, ink_weights=ink_sizes), key=score)
    return boxes, score(boxes)


def plan_pages(images, list_rows):
    # The established 13-row template gives 900 twips to page-one signatures.
    # Reuse some of the space left by shorter lists, leaving reserve for wraps.
    first_row = min(3600, 900 + max(0, 13 - list_rows) * 475)
    ink_sizes = [typical_ink_height(image) / image.height for image in images]
    candidates = []
    for cut in range(len(images) + 1):
        first, score1 = page_layout(images[:cut], ink_sizes[:cut], first_row)
        second, score2 = page_layout(images[cut:], ink_sizes[cut:], SECOND_ROW)
        candidates.append((min(score1[0], score2[0]), bool(first and second),
                           score1[1] + score2[1], first, second))
    best = max(candidates, key=lambda item: item[:3])
    # Keep signatures on both pages when doing so costs little in readability.
    balanced = max((item for item in candidates if item[1]), key=lambda item: item[:3], default=None)
    if balanced and balanced[0] >= best[0] * .85:
        best = balanced
    return first_row, best[3], best[4], best[0]


def save_page(path, images, boxes, row_height):
    height = row_height // 15 - 15
    canvas = Image.new("RGB", (W * SCALE, height * SCALE), "white")
    for image, (x, y, w, h) in zip(images, boxes, strict=True):
        tile = image.resize((max(1, round(w * SCALE)), max(1, round(h * SCALE))), Image.Resampling.LANCZOS)
        canvas.paste(tile, (round(x * SCALE), round(y * SCALE)))
    canvas.save(path)
    return {"name": path.stem, "width": canvas.width, "height": canvas.height}

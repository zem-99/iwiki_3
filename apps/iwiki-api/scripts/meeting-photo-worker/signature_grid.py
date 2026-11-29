import numpy as np
from PIL import Image, ImageFilter


def groups(indices, gap=1):
    if indices.size == 0:
        return []
    return np.split(indices, np.flatnonzero(np.diff(indices) > gap) + 1)


def rule_family(image):
    """Locate repeated, narrow and similarly colored rules on a single axis."""
    width, height = image.size
    if width < 220 or height < 85:
        return None
    best = None
    for angle in (0, -2, 2, -4, 4, -6, 6, -1, 1, -3, 3, -5, 5):
        turned = image.rotate(angle, Image.Resampling.BILINEAR, fillcolor=255)
        gray = np.asarray(turned)
        margin = round(width * .08)
        inner = gray[:, margin:width-margin]
        # A strong candidate must stretch through most of the writing area.
        # Split the projection so long local marks cannot dominate a row.
        bands = np.array_split((inner >= 144) & (inner <= 226), 6, axis=1)
        continuity = np.stack([part.mean(axis=1) for part in bands])
        support = continuity.mean(axis=0)
        hits = np.flatnonzero((support >= .59) & ((continuity >= .48).sum(axis=0) >= 5))
        candidates = []
        # Resampling can leave two light edges on either side of a thin rule.
        gap = max(2, round(height * .003))
        for rows in groups(hits, gap):
            if rows[-1] - rows[0] + 1 > max(3, round(height * .005)):
                continue
            center = int(rows[support[rows].argmax()])
            values = inner[center]
            light = values[(values >= 144) & (values <= 226)]
            tone = int(np.median(light))
            same_tone = abs(values.astype(np.int16) - tone) <= 14
            if np.count_nonzero(same_tone) < .53 * values.size:
                continue
            candidates.append((center, int(rows[0]), int(rows[-1]), tone))
        if len(candidates) < 3:
            continue
        centers = np.array([item[0] for item in candidates])
        distances = np.diff(centers)
        for spacing in np.unique(distances):
            if spacing < max(15, round(height * .025)):
                continue
            step = abs(distances - spacing) <= max(2, spacing * .1)
            # At least two consecutive gaps must agree on the same spacing.
            members = np.flatnonzero(np.r_[step & np.r_[step[1:], False], False])
            if not members.size:
                continue
            related = set()
            for start in members:
                related.update(range(start, start + 3))
            median = np.median([candidates[i][3] for i in related])
            rules = [candidates[i] for i in sorted(related) if abs(candidates[i][3] - median) <= 18]
            if not any(
                abs(b[0] - a[0] - spacing) <= max(2, spacing * .1) and
                abs(c[0] - b[0] - spacing) <= max(2, spacing * .1)
                for a, b, c in zip(rules, rules[1:], rules[2:])
            ):
                continue
            score = (len(rules), float(np.mean([support[item[0]] for item in rules])), -abs(angle))
            if best is None or score > best[0]:
                best = (score, angle, rules)
    return best


def masks_for_family(image, family):
    _, angle, rules = family
    width, height = image.size
    rotated = np.asarray(image.rotate(angle, Image.Resampling.BILINEAR, fillcolor=255))
    covered = np.zeros((height, width), dtype=np.uint8)
    removable = np.zeros_like(covered)
    # Leave the crop boundary alone, where paper edges and truncated writing can look straight.
    inset = max(3, round(width * .04))
    for _, start, stop, _ in rules:
        top, bottom = max(0, start - 1), min(height, stop + 2)
        y = slice(top, bottom)
        x = slice(inset, width - inset)
        values = rotated[y, x]
        # Use the local row tone inside the confirmed band. A rule's
        # antialiased edge can be lighter than its center.
        tone = np.median(values, axis=1, keepdims=True)
        covered[y, x] = np.where(values >= tone - 13, 255, 0)
        removable[y, x] = np.where((values >= tone - 9) & (values <= tone + 17), 255, 0)
    return tuple(np.asarray(Image.fromarray(mask).rotate(-angle, Image.Resampling.NEAREST)) > 0
                 for mask in (covered, removable))


def clean_confirmed_grid(baseline):
    """Lighten only detected rule pixels that are separated from visible handwriting."""
    image = baseline.convert("L")
    gray = np.asarray(image)
    # A very pale or blank image provides too little distinct ink to safely classify overlaps.
    if np.count_nonzero(gray < 115) < max(24, gray.size // 4000):
        return baseline, 0
    vertical = image.transpose(Image.Transpose.TRANSPOSE)
    horizontal_family, vertical_family = rule_family(image), rule_family(vertical)
    if horizontal_family is None and vertical_family is None:
        return baseline, 0

    covered, removable = [np.zeros(gray.shape, dtype=bool) for _ in range(2)]
    if horizontal_family:
        covered, removable = masks_for_family(image, horizontal_family)
    if vertical_family:
        vertical_band, vertical_rule = masks_for_family(vertical, vertical_family)
        covered |= vertical_band.T
        removable |= vertical_rule.T

    rgb = np.array(baseline.convert("RGB"))
    colored = np.ptp(rgb, axis=2) >= 12
    # All visible off-rule marks, including faint fragments, and every dark
    # or colored pixel protect their immediate surroundings byte for byte.
    ink = ((gray < 246) & ~covered) | (gray < 144) | colored
    protected = np.asarray(Image.fromarray(ink.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(13))) > 0
    change = removable & ~protected & (gray >= 144) & (gray <= 244)
    count = int(np.count_nonzero(change))
    if count < max(32, gray.size // 5000):
        return baseline, 0
    rgb[change] = np.rint(rgb[change] + .93 * (255 - rgb[change])).astype(np.uint8)
    return Image.fromarray(rgb), count

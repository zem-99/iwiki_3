from hashlib import sha256
from io import BytesIO
from math import isfinite
from threading import BoundedSemaphore, Lock
from uuid import uuid4

from PIL import Image, ImageFilter
import numpy as np

from artifacts import ArtifactCache
from meeting import BASE, ClientError, lock, photos, remove_job
from signature_grid import clean_confirmed_grid
from signature_layout import ink_mask, split_photo, suggest_split

MODES = ("auto", "preserve", "grid-review", "red-review")
OUTPUT_MODES = ("auto", "preserve")
WEIGHTS = np.array([.34, .48, .18], dtype=np.float32)
signature_jobs = ArtifactCache(16, remove_job)
processing = Lock()
signature_slots = BoundedSemaphore(5)


def levels(value, low, high):
    return np.clip((value - low) / (high - low), 0, 1)


def paper_field(rgb, step):
    height, width = rgb.shape[:2]
    ny, nx = (height + step - 1) // step, (width + step - 1) // step
    padded = np.pad(rgb, ((0, ny * step - height), (0, nx * step - width), (0, 0)), mode="edge")
    tiles = padded.reshape(ny, step, nx, step, 3).transpose(0, 2, 1, 3, 4).reshape(ny, nx, -1, 3)
    estimate = np.percentile(tiles, 86, axis=2).astype(np.uint8)
    smooth = Image.fromarray(estimate).resize((nx * step, ny * step), Image.Resampling.BILINEAR)
    return np.maximum(np.asarray(smooth, dtype=np.float32)[:height, :width], 1)


def shadow_edges(tone, radius=17):
    h, w = tone.shape
    pad = np.pad(tone, radius, mode="edge")
    offset = 2 * radius
    return np.maximum(
        np.abs(pad[:h, radius:radius+w] - pad[offset:h+offset, radius:radius+w]),
        np.abs(pad[radius:radius+h, :w] - pad[radius:radius+h, offset:w+offset]),
    )


def neighborhood(mask, radius):
    marks = Image.fromarray(mask.astype(np.uint8) * 255)
    return np.asarray(marks.filter(ImageFilter.MaxFilter(radius))) > 0


def ink_alpha(tone):
    support = neighborhood(tone >= .17, 5)
    low = np.where(support, .052, .112)
    return levels(tone, low, .59) ** .63


def preserve_ink(image):
    rgb = np.asarray(image, dtype=np.float32)
    coarse = paper_field(rgb, 44)
    fine = paper_field(rgb, 11)
    weight = levels(shadow_edges(coarse.mean(axis=2)), 8, 32)[..., None]
    tone = 1 - rgb / (coarse * (1 - weight) + fine * weight)
    density = tone @ WEIGHTS
    red, green, blue = np.moveaxis(tone, -1, 0)
    chroma = np.minimum(green - red, blue - red)
    red_present = np.count_nonzero((chroma > .24) & (density > .18)) > max(20, density.size * .001)
    if not red_present:
        return Image.fromarray(np.rint(255 * (1 - ink_alpha(density))).astype(np.uint8)), False

    red_weight = levels(chroma, .13, .27)
    separated = density * (1 - red_weight) + red * red_weight * .48
    tone_image = Image.fromarray(np.rint(255 * np.clip(separated, 0, 1)).astype(np.uint8))
    broad = np.asarray(tone_image.filter(ImageFilter.MinFilter(11)).filter(ImageFilter.MaxFilter(11))) / 255.0
    weak = 1 - levels(separated, .29, .56)
    dark = ink_alpha(np.maximum(separated - .82 * broad * weak, 0))
    red_alpha = levels(chroma, .145, .60) * levels(density, .10, .24)
    color = np.array([155, 25, 26], dtype=np.float32)
    background = 255 - red_alpha[..., None] * (255 - color)
    return Image.fromarray(np.rint(background * (1 - dark[..., None])).astype(np.uint8)), True


def white_background_ok(image):
    """Inspect broad paper tones after closing narrow handwritten strokes."""
    sample = image.convert("RGB")
    sample.thumbnail((640, 640), Image.Resampling.LANCZOS)
    rgb = np.asarray(sample, dtype=np.int16)
    gray = np.asarray(sample.convert("L")).copy()
    red_ink = (rgb[..., 0] - rgb[..., 1] >= 55) & (rgb[..., 0] - rgb[..., 2] >= 55) & (gray < 200)
    gray[red_ink] = 255
    paper = Image.fromarray(gray).filter(ImageFilter.MaxFilter(11)).filter(ImageFilter.MinFilter(11))
    return np.count_nonzero(np.asarray(paper) >= 250) >= gray.size * .995


def long_rule_mask(image, angles, window, fraction):
    found = np.zeros((image.height, image.width), dtype=bool)
    for angle in angles:
        turned = image.rotate(angle, Image.Resampling.BICUBIC, fillcolor=255)
        widened = np.asarray(turned.filter(ImageFilter.MinFilter(3))) < 215
        padded = np.pad(widened, ((0, 0), (window // 2, window // 2)), mode="constant")
        prefix = np.pad(np.cumsum(padded, axis=1, dtype=np.int32), ((0, 0), (1, 0)))
        strong_line = (prefix[:, window:] - prefix[:, :-window]) >= fraction * window
        band = Image.fromarray(strong_line.astype(np.uint8) * 255)
        found |= np.asarray(band.rotate(-angle, Image.Resampling.NEAREST, fillcolor=0)) > 0
    edge = window // 4
    found[:edge] = found[-edge:] = False
    found[:, :edge] = found[:, -edge:] = False
    return found


def soften_grid(baseline):
    gray_image = baseline.convert("L")
    gray = np.asarray(gray_image)
    horizontal = long_rule_mask(gray_image, (-5, -4, -3, -2, -1, 0, 2, 4), 125, .74)
    vertical = long_rule_mask(gray_image.transpose(Image.Transpose.TRANSPOSE), (-4, -2, 0, 2, 4), 47, .80).T
    protected = neighborhood(gray < 115, 11)
    output = np.asarray(baseline.convert("RGB")).copy()
    # Color-bearing marks are kept even when they intersect a grid candidate.
    neutral = np.ptp(output, axis=2) < 12
    mask = (horizontal | vertical) & ~protected & neutral & (gray >= 130) & (gray < 252)
    output[mask] = np.rint(output[mask] + .93 * (255 - output[mask])).astype(np.uint8)
    return Image.fromarray(output), int(np.count_nonzero(mask))


def soften_red(baseline):
    rgb = np.asarray(baseline.convert("RGB"), dtype=np.float32)
    red, green, blue = np.moveaxis(rgb, -1, 0)
    warm = red - np.maximum(green, blue)
    amount = .67 * levels(warm, 14, 74) * levels(red, 78, 125)
    amount[rgb.max(axis=2) <= 105] = 0
    output = np.rint(rgb + amount[..., None] * (255 - rgb)).astype(np.uint8)
    return Image.fromarray(output), int(np.count_nonzero(np.any(rgb != output, axis=-1)))


def source_photo(token):
    with lock:
        photo = photos.get(token)
    if photo is None:
        raise ClientError("签字照已过期，请重新上传。", 404)
    return photo[1]


def source_preview(token):
    image = source_photo(token)
    buffer = BytesIO()
    image.save(buffer, "JPEG", quality=91)
    return buffer.getvalue()


def crop_image(image, crop):
    if crop is None:
        return image.copy()
    if (not isinstance(crop, list) or len(crop) != 4 or
            any(type(value) not in (float, int) or not isfinite(value) or not 0 <= value <= 1
                for value in crop)):
        raise ClientError("裁切范围无效，请重新框选。")
    left, top, right, bottom = (round(value * size) for value, size in zip(crop, (*image.size, *image.size)))
    if right - left < 32 or bottom - top < 32:
        raise ClientError("裁切区域太小，请框选完整的签字区域。")
    return image.crop((left, top, right, bottom))


def output_bytes(token):
    with lock:
        job = signature_jobs.get(token)
        if job is None:
            raise ClientError("白底签字照已过期，请回到签字照片重新处理。", 404)
        if (job / "quality").is_file():
            raise ClientError((job / "quality").read_text(encoding="utf-8"), 422)
        if not (job / "output").is_file():
            raise ClientError("请使用白底成品，或选用白底保笔版。", 422)
        return (job / "processed.png").read_bytes(), (job / "output").read_text(encoding="ascii")


def output_image(token):
    data, fingerprint = output_bytes(token)
    with Image.open(BytesIO(data)) as image:
        return image.convert("RGB"), fingerprint


def saved_signature(token):
    image, _ = output_image(token)
    if not ink_mask(image).any():
        raise ClientError("签名区域未检测到笔迹，请重新框选。", 422)
    image.thumbnail((820, 300), Image.Resampling.LANCZOS)
    buffer = BytesIO()
    image.save(buffer, "PNG")
    return buffer.getvalue()


def meeting_signature_images(data, secretary=None):
    if (not isinstance(data, dict) or not isinstance(data.get("attendance"), list) or
            not 1 <= len(data["attendance"]) <= 4 or
            (secretary is None and not isinstance(data.get("secretary"), str))):
        raise ClientError("请选择出席签字和团支书确认签名。")
    ids = [data.get("secretary")]
    seen_images = set()
    attendance = []
    for index, entry in enumerate(data["attendance"], 1):
        if (not isinstance(entry, dict) or not isinstance(entry.get("id"), str) or
                entry.get("id") in ids or
                not isinstance(entry.get("split"), (dict, type(None)))):
            raise ClientError("签字照必须按顺序使用，每张照片只能选用一次。")
        ids.append(entry["id"])
        image, source_hash = output_image(entry["id"])
        fingerprint = (image.size, source_hash)
        if fingerprint in seen_images:
            raise ClientError(f"第 {index} 张出席签字照与前面的照片相同，请移除重复图片。", 422)
        seen_images.add(fingerprint)
        parts = split_photo(image, entry.get("split"))
        if not parts or any(not ink_mask(part).any() for part in parts):
            raise ClientError(f"第 {index} 张出席签字照的分段位置经过笔迹或没有签字，请调整分段或重新拍照。", 422)
        attendance.extend(parts)
    if secretary is None:
        secretary, _ = output_image(ids[0])
    if not ink_mask(secretary).any():
        raise ClientError("团支书确认图中未检测到签字，请重新框选或上传。", 422)
    return attendance, secretary


def render_signature(photo_id, crop, mode):
    if not isinstance(photo_id, str) or mode not in MODES:
        raise ClientError("签字照处理参数无效。")
    if not signature_slots.acquire(blocking=False):
        raise ClientError("签字照处理队列已满，请稍后重试。", 429)
    if not processing.acquire(timeout=12):
        signature_slots.release()
        raise ClientError("签字照等待超时，请稍后重试。", 429)
    token = uuid4().hex
    job = BASE / token
    try:
        original = crop_image(source_photo(photo_id), crop)
        if min(original.size) < 32:
            raise ClientError("签字照尺寸太小，请上传清晰原图。")
        clean, red_present = preserve_ink(original)
        changed = 0
        if mode == "auto":
            clean, changed = clean_confirmed_grid(clean)
        elif mode == "grid-review":
            clean, changed = soften_grid(clean)
        elif mode == "red-review":
            clean, changed = soften_red(clean)
        job.mkdir()
        original.save(job / "original.png")
        clean.save(job / "processed.png")
        suggestion = None
        issue = None
        if mode in OUTPUT_MODES:
            if white_background_ok(clean):
                (job / "output").write_text(sha256(original.tobytes()).hexdigest(), encoding="ascii")
                suggestion = suggest_split(clean)
            else:
                issue = "签字区域仍有明显阴影或底纹。请重新框选签字区域，或在均匀光线下重拍。"
                (job / "quality").write_text(issue, encoding="utf-8")
        with lock:
            signature_jobs.put(token, job)
        return {"id": token, "mode": mode, "width": original.width,
                "height": original.height, "redPresent": red_present, "changedPixels": changed,
                "suggestedSplit": suggestion, "qualityIssue": issue}
    except Exception:
        remove_job(job)
        raise
    finally:
        processing.release()
        signature_slots.release()

from io import BytesIO
from pathlib import Path
from threading import Lock
from unicodedata import east_asian_width
from uuid import uuid4
import json, os, re, shutil, subprocess, tempfile

from PIL import Image, ImageOps
from pypdf import PdfReader
from artifacts import ArtifactCache, PhotoCache
from layout import W, H, SCALE, choose

ROOT = Path(__file__).resolve().parent
FIXTURE = json.loads((ROOT / "fixture.json").read_text(encoding="utf-8"))
LIMIT = 20 * 1024 * 1024
EXAMPLE_NAMES = ("全景示例.jpg", "竖版示例.jpg", "低清示例.jpg")
MAX_PIXELS = 40_000_000
TMP = tempfile.TemporaryDirectory(prefix="iwiki-photo-")
BASE = Path(TMP.name)
lock, rendering = Lock(), Lock()


def remove_job(path):
    shutil.rmtree(path, ignore_errors=True)


photos = PhotoCache(24, 192 * 1024 * 1024, 128 * 1024 * 1024, 10)
jobs = ArtifactCache(8, remove_job)

class ClientError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status

def read_photo(name, content):
    if not content:
        raise ClientError(f"{name} 是空文件。")
    try:
        brands = content[8:min(128, int.from_bytes(content[:4], "big"))]
        heic = content[4:8] == b"ftyp" and any(
            brands[i:i+4] in {b"heic", b"heix", b"hevc", b"hevx"} for i in range(0, len(brands), 4))
        if heic:
            from heic import read_primary
            image = read_primary(content)
        else:
            with Image.open(BytesIO(content)) as source:
                if source.format not in {"JPEG", "PNG"} or getattr(source,"n_frames",1) != 1:
                    raise ClientError(f"{name} 的格式不受支持。请选择 JPG、PNG 或 HEIC。")
                if source.width * source.height > MAX_PIXELS:
                    raise ClientError(f"{name} 超过 4000 万像素。")
                image = ImageOps.exif_transpose(source)
        if "A" in image.getbands() or "transparency" in image.info:
            rgba = image.convert("RGBA")
            image = Image.alpha_composite(Image.new("RGBA", rgba.size, "white"), rgba)
        width, height = image.size
        image = image.convert("RGB")
        image.thumbnail((2400, 2400), Image.Resampling.LANCZOS)
    except (OSError, ValueError, RuntimeError, Image.DecompressionBombError) as exc:
        raise ClientError(f"无法读取 {name}。请检查照片是否损坏，并选择原文件重试。") from exc
    thumb = image.copy()
    thumb.thumbnail((240,180), Image.Resampling.LANCZOS)
    buffer = BytesIO()
    thumb.save(buffer, "JPEG", quality=82)
    return name, image, (width, height), buffer.getvalue()


def upload(name, content, owner="local-fixture"):
    photo = read_photo(name, content)
    width, height = photo[2]
    token = uuid4().hex
    with lock:
        image = photo[1]
        weight = image.width * image.height * 4 + len(photo[3])
        if not photos.put(token, photo, owner, weight):
            raise ClientError("照片缓存使用量较高，请稍后重试，或换用较小的原图。", 429)
    return {"id":token, "name":name, "width":width, "height":height, "thumb":f"/api/thumb/{token}"}

def run(command, timeout):
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(command, capture_output=True, timeout=timeout, creationflags=flags)
    if proc.returncode:
        raise RuntimeError((proc.stderr or proc.stdout).decode("utf-8",errors="replace")[-1600:])


def export_pdf(word, pdf, needs_word=False):
    if os.name == "nt":
        engine = "Word" if needs_word else "Wps"
        try:
            run([os.environ.get("IWIKI_POWERSHELL", "powershell.exe"), "-NoLogo", "-NoProfile", "-File",
                 str(ROOT / "export_pdf.ps1"), str(word), str(pdf), "-Engine", engine], 90)
        except (OSError, RuntimeError, subprocess.TimeoutExpired) as exc:
            if needs_word:
                raise ClientError("材料含生僻字，请检查 Microsoft Word 和本机字体。", 503) from exc
            raise
    else:
        profile = (word.parent / "office-profile").as_uri()
        office = os.environ.get("LIBREOFFICE_PATH", "soffice")
        run([office, "-env:UserInstallation=" + profile, "--headless", "--convert-to", "pdf:writer_pdf_Export",
             "--outdir", str(pdf.parent), str(word)], 90)
    if not pdf.is_file() or not pdf.stat().st_size:
        raise ClientError("文档转换服务没有生成 PDF，请稍后重试。", 503)

SIGNATURE = "出席团员签字"
CONFIRMATION = "团支部书记签字确认信息无误"
PAGE_FIELDS = (
    ("团支部名称", "推优时间", "推优地点", "团员总数", "出席团员大会人数",
     "参加推优团员情况", SIGNATURE, CONFIRMATION),
    (SIGNATURE, CONFIRMATION, "会议新闻稿", "会议照片"),
)
PAGE_SECTIONS = ("推优名单和签字栏", "签字栏、会议新闻稿和会议照片")
PORTRAIT_CONTENT = 16838 - 2 * 900
PORTABLE_FRONT_BUDGET = 14 * 570 + 900


def text_lines(text, width):
    """Conservatively estimate wrapped lines using the template's 10.5pt font."""
    count = 0
    for paragraph in text.split("\n"):
        line_width = 0
        count += 1
        for char in paragraph:
            char_width = 210 if east_asian_width(char) in "FWA" else 120
            if line_width + char_width > width:
                count += 1
                line_width = 0
            line_width += char_width
    return count


def validate_portable_layout(case):
    # LibreOffice can accept drafts that place the confirmation row on a third
    # page in Word or WPS. Reserve the measured cross-engine envelope before
    # conversion. PDF validation still checks the actual pages and contents.
    members = case.get("members", [])
    row_count = max(case["listRows"], len(members))
    signatures = case.get("confirmedSignatures", {})
    front = row_count * 570 + signatures.get("firstRow", 900)
    for member in members:
        columns = zip(("name", "id", "date", "votes", "result"), (1970, 1930, 2090, 1970, 2146), strict=True)
        front += 250 * (max(text_lines(member[key], width - 170) for key, width in columns) - 1)
    front += 250 * (text_lines(case.get("branch", ""), 7966) - 1)
    front += 250 * max(0, text_lines(case.get("meetingTime", ""), 1760) - 2,
                       text_lines(case.get("location", ""), 3946) - 1)
    if front > PORTABLE_FRONT_BUDGET:
        raise ClientError("第 1 页的推优名单和签字区超出 Word/WPS 双面打印容量，请核对名单和长字段。", 422)
    if "news" in case:
        fixed = 485 + signatures.get("secondRow", 4030) + 1000 + 480 + 3290
        news = 470 + text_lines(case["news"], 9836) * 310
        if fixed + news + 800 > PORTRAIT_CONTENT:
            raise ClientError("第 2 页的会议新闻稿超出 Word/WPS 双面打印容量，请核对段落和换行。", 422)


def normalized(text):
    return re.sub(r"\s+", "", text)


def missing_fields(page_number, text):
    return [field for field in PAGE_FIELDS[page_number] if field not in text]


def validate_pdf(path, case):
    pages = PdfReader(path).pages
    if len(pages) != 2:
        issue = "请核对会议表的分页。"
        for index in range(2):
            if index >= len(pages):
                issue = f"第 {index + 1} 页缺失。"
                break
            missing = missing_fields(index, normalized(pages[index].extract_text() or ""))
            if missing:
                issue = f"「{missing[0]}」未出现在第 {index + 1} 页，请核对{PAGE_SECTIONS[index]}。"
                break
        raise ClientError(f"会议登记表必须为 A4 两页，本次排成了 {len(pages)} 页。{issue}", 422)

    page_texts = []
    for index, page in enumerate(pages):
        if (page.rotation % 360 or any(abs(float(box.width) - 595.28) > 1 or
                abs(float(box.height) - 841.89) > 1 for box in (page.mediabox, page.cropbox))):
            raise ClientError(f"会议登记表第 {index + 1} 页不是纵向 A4，请核对页面设置。", 422)
        text = normalized(page.extract_text() or "")
        missing = missing_fields(index, text)
        if missing:
            raise ClientError(f"第 {index + 1} 页缺少「{missing[0]}」，请核对{PAGE_SECTIONS[index]}。", 422)
        confirmed = case.get("confirmedSignatures")
        has_attendance = confirmed is None or bool(confirmed["pages"][index])
        if len(page.images) < 1 + int(has_attendance) + int(index == 1):
            section = "签字图片" if index == 0 else "签字图片或会议照片"
            raise ClientError(f"第 {index + 1} 页的{section}不完整，请核对后重新生成。", 422)
        page_texts.append(text)

    roster = page_texts[0].split("参加推优团员情况", 1)[1].split(SIGNATURE, 1)[0]
    if case.get("frozen"):
        header = page_texts[0].split("参加推优团员情况", 1)[0]
        if any(normalized(case[key]) not in header for key in ("branch", "meetingTime", "location")):
            raise ClientError("第 1 页会议基本信息不完整，请检查会议名称、时间和地点。", 422)
    position = 0
    for index, member in enumerate(case["members"], 1):
        row = normalized("".join(member[key] for key in ("name", "id", "date", "votes", "result")))
        start = roster.find(row, position)
        if start == -1:
            raise ClientError(f"第 1 页推优名单第 {index} 条记录不完整，请核对姓名、学号和投票信息。", 422)
        position = start + len(row)
    news = page_texts[1].split("会议新闻稿", 1)[1]
    if normalized(case["news"]) not in news:
        raise ClientError("第 2 页会议新闻稿不完整，请核对后重新生成。", 422)


def select_photos(tokens):
    if (not isinstance(tokens,list) or not 1 <= len(tokens) <= 4 or
        not all(isinstance(t,str) and re.fullmatch(r"[0-9a-f]{32}",t) for t in tokens) or len(set(tokens))!=len(tokens)):
        raise ClientError("请选择 1 到 4 张照片后生成。")
    with lock:
        selected = [photos.get(t) for t in tokens]
    if any(photo is None for photo in selected):
        raise ClientError("有照片已过期，请重新选择。",409)
    return selected


def photo_placement(selected, tokens=()):
    _, boxes = choose([item[1] for item in selected])
    placements = []
    for index, (photo, box) in enumerate(zip(selected, boxes, strict=True)):
        name, _, (source_width, source_height), _ = photo
        x, y, width, height = box
        if min(width, height) < 4:
            raise ClientError(f"{name} 比例过于极端，请替换或减少同栏照片。", 422)
        ppi = min(source_width * 96 / width, source_height * 96 / height)
        placements.append({"id": tokens[index] if tokens else None, "x": x, "y": y,
                           "width": width, "height": height, "ppi": round(ppi),
                           "level": "low" if ppi < 100 else "review" if ppi < 200 else "normal"})
    return placements


def layout_photos(tokens):
    return {"width": W, "height": H, "photos": photo_placement(select_photos(tokens), tokens)}


def render(tokens, signatures=None, *, meeting_data=None, secretary=None):
    selected = select_photos(tokens)
    return render_selected(selected, tokens, signatures=signatures, meeting_data=meeting_data, secretary=secretary)


def render_materials(members):
    selected = [read_photo(name, (ROOT / "samples" / name).read_bytes()) for name in EXAMPLE_NAMES]
    return render_selected(selected, members=members)


def place_signatures(assets, list_rows, signatures, secretary=None):
    from signatures import meeting_signature_images
    from signature_layout import plan_pages, save_page, SECOND_ROW

    images, secretary = meeting_signature_images(signatures, secretary)
    first_row, first, second, ink_height = plan_pages(images, list_rows)
    if ink_height < 3:
        raise ClientError("出席签字排入两页后过小，请重新框选纸面或分段补拍。", 422)
    secretary.save(assets / "secretary-confirmed.png")
    pages = [
        save_page(assets / "attendance-first.png", images[:len(first)], first, first_row) if first else None,
        save_page(assets / "attendance-second.png", images[len(first):], second, SECOND_ROW) if second else None,
    ]
    return {
        "firstRow": first_row, "secondRow": SECOND_ROW, "pages": pages,
        "secretary": {"name": "secretary-confirmed", "width": secretary.width, "height": secretary.height},
        "counts": [len(first), len(second)], "estimatedInkMm": round(ink_height * 25.4 / 96, 2),
    }


def render_selected(selected, tokens=(), members=None, signatures=None, *, meeting_data=None, secretary=None):
    if not rendering.acquire(blocking=False):
        raise ClientError("已有一份会议表正在生成，请稍后再试。",409)
    token = uuid4().hex
    job = BASE/token
    try:
        assets=job/"assets"
        shutil.copytree(ROOT/"fixtures",assets)
        canvas=Image.new("RGB",(W*SCALE,H*SCALE),"white")
        placements = photo_placement(selected, tokens)
        info, refs = [], []
        for i, (photo, placement) in enumerate(zip(selected, placements, strict=True)):
            _, image, (sw, sh), _ = photo
            x, y, w, h = (placement[key] for key in ("x", "y", "width", "height"))
            tile=image.resize((round(w*SCALE),round(h*SCALE)),Image.Resampling.LANCZOS)
            canvas.paste(tile,(round(x*SCALE),round(y*SCALE)))
            if tokens:
                info.append({key: placement[key] for key in ("id", "ppi", "level")})
            refs.append({"name":f"source-{i}","width":sw,"height":sh})
        canvas.save(assets/"meeting-photos.png")
        shutil.copyfile(assets/"meeting-photos.png",job/"photo-layout.png")
        case=dict(FIXTURE["cases"][0],photos=refs,
            photoCanvas={"name":"meeting-photos","width":canvas.width,"height":canvas.height})
        if members is not None:
            case.update(members=members, candidateCount=len(members))
        if meeting_data is not None:
            case.update(meeting_data)
            case["frozen"] = True
            case["candidateCount"] = len(case["members"])
        signature_layout = None
        if signatures is not None:
            case["listRows"] = case["candidateCount"]
            signature_layout = place_signatures(assets, case["listRows"], signatures, secretary)
            case["confirmedSignatures"] = signature_layout
        if os.name != "nt":
            validate_portable_layout(case)
        manifest=job/"input.json"
        manifest.write_text(json.dumps({"assets":str(assets),"secretary":FIXTURE["secretary"],"cases":[case]},ensure_ascii=False),
                            encoding="utf-8")
        docx,pdf=job/"meeting.docx",job/"meeting.pdf"
        run([os.environ.get("IWIKI_NODE", "node"),str(ROOT/"generate.cjs"),str(job),str(manifest)],35)
        case = json.loads((job / "cases.json").read_text(encoding="utf-8"))[0]
        # Existing WPS exports render supplementary characters but can omit them from PDF text.
        values = [value for member in case["members"] for value in member.values()]
        values.extend(case[key] for key in ("branch", "meetingTime", "location", "news"))
        export_pdf(docx, pdf, any(ord(char) > 0xFFFF for value in values for char in value))
        validate_pdf(pdf, case)
        if members is not None:
            return docx.read_bytes()
        if meeting_data is None:
            run([shutil.which("pdftoppm"),"-r","125","-png",str(pdf),str(job/"page")],30)
        with lock:
            jobs.put(token, job)
        endpoint=f"/api/result/{token}"
        return {"id":token,"pages":[endpoint+"/page-1.png",endpoint+"/page-2.png"],
                "word":endpoint+"/meeting.docx","pdf":endpoint+"/meeting.pdf","photos":info,
                "signatures": ({"counts": signature_layout["counts"], "estimatedInkMm": signature_layout["estimatedInkMm"]}
                               if signature_layout else None)}
    except Exception:
        shutil.rmtree(job,ignore_errors=True)
        raise
    finally:
        if members is not None:
            shutil.rmtree(job, ignore_errors=True)
        rendering.release()

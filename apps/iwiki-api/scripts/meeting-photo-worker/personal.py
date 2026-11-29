from io import BytesIO
from uuid import uuid4
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile
import re
import shutil

from pypdf import PdfReader

from artifacts import ArtifactCache
from meeting import BASE, ClientError, export_pdf, lock, remove_job, rendering, run


PERSONAL_LIMIT = 1024 * 1024
REQUIRED_TEXT = (
    "软件工程学院团组织入党积极分子推优登记表",
    "团支部书记签字", "群团组织负责人签字", "备注",
)
personal_jobs = ArtifactCache(12, remove_job)


def supplementary_runs(content):
    try:
        with ZipFile(BytesIO(content)) as docx:
            document = ElementTree.fromstring(docx.read("word/document.xml"))
    except (BadZipFile, KeyError, ElementTree.ParseError) as exc:
        raise ClientError("个人表 Word 文件无效。") from exc
    tag = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t"
    return {
        re.sub(r"\s+", "", node.text)
        for node in document.iter(tag)
        if node.text and any(ord(character) > 0xFFFF for character in node.text)
    }


def validate_personal_pdf(path, unicode_runs):
    pages = PdfReader(path).pages
    if len(pages) != 1:
        raise ClientError(f"个人表当前排成了 {len(pages)} 页，请核对资料长度。")
    page = pages[0]
    text = re.sub(r"\s+", "", page.extract_text() or "")
    if abs(float(page.mediabox.width) - 595.28) > 1 or abs(float(page.mediabox.height) - 841.89) > 1:
        raise ClientError("个人表未能生成 A4 版式，请重试。")
    if any(field not in text for field in REQUIRED_TEXT):
        raise ClientError("个人表预览缺少必要内容，请重试。")
    if any(field not in text for field in unicode_runs):
        raise ClientError("个人表预览无法完整回读生僻字，请检查转换服务和字体。", 422)


def preview_personal(content, *, materials_only=False, pdf_only=False, page_image=True):
    if not content.startswith(b"PK\x03\x04"):
        raise ClientError("个人表 Word 文件无效。")
    unicode_runs = supplementary_runs(content)
    if not rendering.acquire(blocking=False):
        raise ClientError("本机正在生成材料，请稍后重试。", 409)
    token = uuid4().hex
    job = BASE / token
    try:
        job.mkdir()
        word, pdf = job / "personal.docx", job / "personal.pdf"
        word.write_bytes(content)
        export_pdf(word, pdf, bool(unicode_runs))
        validate_personal_pdf(pdf, unicode_runs)
        if materials_only:
            return content
        if pdf_only:
            return pdf.read_bytes()
        if page_image:
            run([shutil.which("pdftoppm"), "-r", "125", "-singlefile", "-png", str(pdf), str(job / "page-1")], 30)
        with lock:
            personal_jobs.put(token, job)
        return {"id": token}
    except Exception:
        shutil.rmtree(job, ignore_errors=True)
        raise
    finally:
        if materials_only or pdf_only:
            shutil.rmtree(job, ignore_errors=True)
        rendering.release()

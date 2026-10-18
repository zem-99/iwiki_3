#!/usr/bin/env python3
"""档案策划案提取：把组织导入时的原始策划案转成「策划案文稿」批量导入包。

输入：organization-import 的 input/ 目录（manifest.json + sources/）。
输出：OUTDIR/batch.json（POST /api/heritage/admin/archive-documents 的请求体）
     OUTDIR/originals/<sha256>（随后逐个 POST 到 /admin/archive-documents/:id/original）。

原件不进代码仓库，提取产物同样只存在于维护目录。提取为纯文本近似：
docx 走 OOXML 正文，pdf 走 pdftotext，旧版 .doc 仅尽力提取并注明缺漏，
正文均可回溯到可下载的原件。
"""
import argparse
import hashlib
import html
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

# 源目录 → 传承库组织/部门。与组织导入（heritage_archived_people）保持同一映射。
DEPT_BY_SOURCE_DIR = {
    "学生会主席团": ("student-union", "union-presidium"),
    "学生会青年媒体中心": ("student-union", "union-1"),
    "学生会实践部": ("student-union", "union-2"),
    "学生会文体部": ("student-union", "union-3"),
    "学生会学业发展指导中心": ("student-union", "union-5"),
    "图灵科竞协会": ("turing", None),
}
KIND_BY_SUFFIX = {".docx": "docx", ".doc": "doc", ".pdf": "pdf", ".txt": "txt", ".md": "md"}
MAX_CONTENT = 300000  # 与服务端 importDocuments 的 content 上限一致
W_TAG = re.compile(r"<[^>]+>")
# TOC/交叉引用等域指令不是正文；<w:instrText> 里存的是域代码。
W_INSTR = re.compile(r"<w:instrText[^>]*>.*?</w:instrText>", re.S)
# 旧版 .doc 二进制里的 OLE 结构名与构建痕迹，按行剔除。
DOC_JUNK = re.compile(
    r"^(root entry|.*summaryinformation|worddocument|\d*table|normal\.dot\w*|wpscustomdata"
    r"|kso\w*|wps office.*|microsoft.*|batchdata.*|custom\s*\w*)$",
    re.I,
)
DOC_GUID = re.compile(r"^[0-9A-Fa-f_\-{}.]{8,}$")
CJK = re.compile(r"[一-鿿]")


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def docx_text(path: Path) -> str:
    with zipfile.ZipFile(path) as archive:
        xml = archive.read("word/document.xml").decode("utf-8", "replace")
    xml = W_INSTR.sub("", xml)
    paragraphs = []
    for raw in xml.split("</w:p>"):
        text = html.unescape(W_TAG.sub("", raw))
        text = re.sub(r"[ \t　]+", " ", text).strip()
        if text:
            paragraphs.append(text)
    return "\n\n".join(paragraphs)


def pdf_text(path: Path) -> str:
    result = subprocess.run(
        ["pdftotext", "-enc", "UTF-8", str(path), "-"],
        capture_output=True, check=True,
    )
    return result.stdout.decode("utf-8", "replace").replace("\x0c", "\n\n").strip()


def doc_text(path: Path) -> str:
    """旧版 .doc 无现成解析器：扫描二进制里的 UTF-16LE 连续可读片段，尽力提取。"""
    data = path.read_bytes()
    runs, current = [], []
    for index in range(0, len(data) - 1, 2):
        code = data[index] | (data[index + 1] << 8)
        ch = chr(code)
        if ("一" <= ch <= "鿿") or ("　" <= ch <= "〿") or ("＀" <= ch <= "￯") \
                or ch.isascii() and (ch.isalnum() or ch in " \t.,;:!?'\"()[]{}<>-_/\\\n\r%&+*=@#$^~|"):
            current.append(ch)
        else:
            if len(current) >= 6:
                runs.append("".join(current))
            current = []
    if len(current) >= 6:
        runs.append("".join(current))
    paragraphs = []
    for run in runs:
        for line in re.split(r"[\r\n]+", run):
            line = line.strip()
            if len(line) < 2 or DOC_JUNK.match(line) or DOC_GUID.match(line):
                continue
            if not CJK.search(line) and len(line) < 40:
                continue  # OLE 目录与 GUID 碎片多为无中文短行
            paragraphs.append(line)
    return "\n\n".join(paragraphs)


def plain_text(path: Path) -> str:
    return path.read_bytes().decode("utf-8", "replace").strip()


def extract(path: Path, kind: str) -> tuple[str, str]:
    """返回 (正文, 提取说明)；说明并入文稿备注。"""
    try:
        if kind == "docx":
            return docx_text(path), ""
        if kind == "pdf":
            return pdf_text(path), ""
        if kind == "doc":
            return doc_text(path), "原件为旧版 .doc 格式，正文为程序尽力提取，可能有缺漏，请下载原件核对。"
        if kind in ("txt", "md"):
            return plain_text(path), ""
        return "", "该格式暂不支持在线转写，请下载原件查看。"
    except Exception as error:  # 单个文件失败不阻断整批
        return "", f"自动提取失败（{error}），请下载原件查看。"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", required=True, type=Path, help="organization-import 的 input/sources 目录")
    parser.add_argument("--manifest", required=True, type=Path, help="organization-import 的 input/manifest.json")
    parser.add_argument("--out", required=True, type=Path, help="输出目录（batch.json 与 originals/）")
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    unique = [item for item in manifest["entries"] if not item.get("duplicateOf")]
    originals = args.out / "originals"
    originals.mkdir(parents=True, exist_ok=True)

    documents, failures = [], []
    for item in unique:
        relative = item["source"]
        path = args.sources / relative
        top_dir = relative.split("/", 1)[0]
        if top_dir not in DEPT_BY_SOURCE_DIR:
            failures.append(f"{relative}: 未知源目录 {top_dir}")
            continue
        organization_id, department_id = DEPT_BY_SOURCE_DIR[top_dir]
        digest = sha256_of(path)
        size = path.stat().st_size
        if digest != item["sha256"] or size != item["size"]:
            failures.append(f"{relative}: 校验值或大小与 manifest 不符")
            continue
        kind = KIND_BY_SUFFIX.get(path.suffix.lower(), "other")
        content, note = extract(path, kind)
        if len(content) > MAX_CONTENT:
            content = content[:MAX_CONTENT] + "\n\n……（正文过长，已截断，请下载原件查看全文）"
        proposed = item.get("proposed", {})
        notes = [part for part in (note, item.get("notes") or "") if part]
        documents.append({
            "organizationId": organization_id,
            "departmentId": department_id,
            "title": proposed.get("title") or path.stem,
            "content": content,
            "fileKind": kind,
            "fileName": relative,
            "sha256": digest,
            "sizeBytes": size,
            "note": " ".join(notes),
        })
        (originals / digest).write_bytes(path.read_bytes())

    batch_id = "archive-documents-" + args.manifest.resolve().parent.parent.name
    (args.out / "batch.json").write_text(
        json.dumps({"batchId": batch_id, "documents": documents}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    by_kind: dict[str, int] = {}
    for document in documents:
        by_kind[document["fileKind"]] = by_kind.get(document["fileKind"], 0) + 1
    empty = sum(1 for document in documents if not document["content"])
    print(f"共 {len(documents)} 份文稿（{by_kind}），正文为空 {empty} 份")
    for failure in failures:
        print("跳过:", failure, file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

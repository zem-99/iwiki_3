from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from base64 import b64decode
from io import BytesIO
import json
import os
import re
import secrets
import shutil
import socket
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import BoundedSemaphore
from time import monotonic
from urllib.parse import quote,unquote,urlsplit
from PIL import Image
from meeting import EXAMPLE_NAMES, ROOT, LIMIT, photos, jobs, lock, upload, layout_photos, render, render_materials, ClientError
from personal import PERSONAL_LIMIT, personal_jobs, preview_personal
from signatures import render_signature, saved_signature, signature_jobs, source_preview, output_bytes

PORT = int(os.environ.get("IWIKI_MEETING_WORKER_PORT", "18766"))
UPLOAD_SLOTS = BoundedSemaphore(2)
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
FILES = {
    "meeting.docx": (DOCX, "会议登记表.docx"),
    "meeting.pdf": ("application/pdf", "会议登记表.pdf"),
    "page-1.png": ("image/png", None), "page-2.png": ("image/png", None),
    "photo-layout.png": ("image/png", None),
}
SIGNATURE_FILES = {"original.png": ("image/png", None), "processed.png": ("image/png", None)}
PERSONAL_FILES = {
    "personal.docx": (DOCX, None), "personal.pdf": ("application/pdf", None),
    "page-1.png": ("image/png", None),
}


class LocalWorkerServer(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def issue_token(self):
        token_path = Path(os.environ.get("IWIKI_MEETING_WORKER_TOKEN_PATH") or
                          Path(os.environ.get("LOCALAPPDATA") or Path.home()) / ".iwiki-local" / "meeting-worker-token")
        folder = token_path.parent
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.token = secrets.token_hex(32).encode("ascii")
        with NamedTemporaryFile(dir=folder, delete=False) as temporary:
            temporary.write(self.token)
            temporary_path = Path(temporary.name)
        try:
            temporary_path.replace(token_path)
        finally:
            temporary_path.unlink(missing_ok=True)
        self.next_cleanup = 0

    def service_actions(self):
        now = monotonic()
        if now < self.next_cleanup:
            return
        self.next_cleanup = now + 30
        with lock:
            for cache in (photos, jobs, personal_jobs, signature_jobs):
                cache.expire()


def example_photos(owner):
    return [upload(name, (ROOT / "samples" / name).read_bytes(), owner) for name in EXAMPLE_NAMES]


class Handler(BaseHTTPRequestHandler):
    def send_bytes(self,body,mime,status=200,download=None):
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        if download:
            self.send_header("Content-Disposition","attachment; filename*=UTF-8''"+quote(download))
        self.end_headers()
        self.wfile.write(body)

    def send_json(self,obj,status=200):
        self.send_bytes(json.dumps(obj,ensure_ascii=False).encode(),"application/json; charset=utf-8",status)

    def photo_owner(self):
        owner = self.headers.get("X-Photo-Owner", "local-fixture")
        if owner != "local-fixture" and (len(owner) != 64 or any(ch not in "0123456789abcdef" for ch in owner)):
            raise ClientError("照片缓存范围无效。")
        return owner

    def good_host(self):
        return self.headers.get("Host")==f"127.0.0.1:{PORT}"

    def trusted_request(self):
        origin = self.headers.get("Origin")
        supplied = self.headers.get("X-IWiki-Local", "").encode("latin-1")
        return (self.good_host() and (origin is None or origin == f"http://127.0.0.1:{PORT}")
                and secrets.compare_digest(supplied, self.server.token))

    def reply_file(self, match, cache, formats):
        if not match or match[2] not in formats:
            return False
        with lock:
            job = cache.get(match[1])
            if job is None:
                return False
            try:
                content = (job / match[2]).read_bytes()
            except FileNotFoundError:
                return False
        mime, download = formats[match[2]]
        self.send_bytes(content, mime, download=download)
        return True

    def do_GET(self):
        if not self.good_host():
            return self.send_error(403)
        path = urlsplit(self.path).path
        if path == "/api/health":
            tools = [os.environ.get("IWIKI_NODE", "node"), "pdftoppm"]
            if os.name != "nt":
                tools.append(os.environ.get("LIBREOFFICE_PATH", "soffice"))
            ready = all(shutil.which(tool) for tool in tools)
            return self.send_json({"service": "iwiki-meeting-photos", "ready": ready}, 200 if ready else 503)
        if not self.trusted_request():
            return self.send_error(403)
        match = re.fullmatch(r"/api/thumb/([0-9a-f]{32})", path)
        if match:
            with lock:
                photo = photos.get(match[1])
            if photo is not None:
                return self.send_bytes(photo[3], "image/jpeg")
        match = re.fullmatch(r"/api/result/([0-9a-f]{32})/([^/]+)", path)
        if self.reply_file(match, jobs, FILES):
            return
        match = re.fullmatch(r"/api/personal-result/([0-9a-f]{32})/([^/]+)", path)
        if self.reply_file(match, personal_jobs, PERSONAL_FILES):
            return
        match = re.fullmatch(r"/api/signature-source/([0-9a-f]{32})", path)
        if match:
            try:
                return self.send_bytes(source_preview(match[1]), "image/jpeg")
            except ClientError as error:
                return self.send_json({"error": str(error)}, error.status)
        match = re.fullmatch(r"/api/signature-result/([0-9a-f]{32})/([^/]+)", path)
        if self.reply_file(match, signature_jobs, SIGNATURE_FILES):
            return
        match = re.fullmatch(r"/api/signature-export/([0-9a-f]{32})", path)
        if match:
            try:
                content, _ = output_bytes(match[1])
                return self.send_bytes(content, "image/png", download="processed.png")
            except ClientError as error:
                return self.send_json({"error": str(error)}, error.status)
        match = re.fullmatch(r"/api/saved-signature/([0-9a-f]{32})", path)
        if match:
            try:
                return self.send_bytes(saved_signature(match[1]), "image/png")
            except ClientError as error:
                return self.send_json({"error": str(error)}, error.status)
        return self.send_error(404)

    def body(self,limit):
        try:
            length=int(self.headers.get("Content-Length","0"))
        except ValueError:
            raise ClientError("请求大小无效。") from None
        if not 0<=length<=limit:
            raise ClientError("文件或请求超过大小限制。",413)
        self.connection.settimeout(35)
        content = self.rfile.read(length)
        if len(content) != length:
            raise ClientError("文件上传不完整。")
        return content

    def do_POST(self):
        if not self.trusted_request():
            return self.send_error(403)
        path=urlsplit(self.path).path
        try:
            if path=="/api/photos":
                name=unquote(self.headers.get("X-Photo-Name","photo")).replace(chr(92),"/").rsplit("/",1)[-1][:200]
                if not UPLOAD_SLOTS.acquire(blocking=False):
                    raise ClientError("照片上传较多，请稍后重试。", 429)
                try:
                    result = upload(name, self.body(LIMIT), self.photo_owner())
                finally:
                    UPLOAD_SLOTS.release()
            elif path=="/api/examples":
                self.body(1024)
                result = example_photos(self.photo_owner())
            elif path=="/api/render":
                payload=json.loads(self.body(16000))
                if not isinstance(payload,dict):
                    raise ClientError("生成参数无效。")
                result=render(payload.get("photos"), payload.get("signatures"))
            elif path == "/api/layout":
                result = layout_photos(json.loads(self.body(4096)))
            elif path=="/api/frozen-meeting":
                payload=json.loads(self.body(1024*1024))
                try:
                    with Image.open(BytesIO(b64decode(payload["secretary"], validate=True))) as source:
                        if source.format != "PNG" or source.width > 820 or source.height > 300:
                            raise ValueError("signature")
                        secretary = source.convert("RGB")
                except (TypeError, ValueError, KeyError, OSError):
                    raise ClientError("团支书签名无法用于生成。", 422) from None
                result=render(payload["photos"], {"attendance": payload["attendance"]},
                              meeting_data=payload["meeting"], secretary=secretary)
            elif path == "/api/signatures":
                payload = json.loads(self.body(4096))
                if not isinstance(payload, dict):
                    raise ClientError("签字照处理参数无效。")
                result = render_signature(payload.get("photoId"), payload.get("crop"), payload.get("mode"))
            elif path == "/api/materials-meeting":
                members = json.loads(self.body(16000))
                required = {"name", "id", "date", "votes", "result"}
                if (not isinstance(members, list) or not members or
                        any(not isinstance(member, dict) or member.keys() != required or
                            any(not isinstance(value, str) or not value.strip() for value in member.values())
                            for member in members)):
                    raise ClientError("会议名单格式无效，请核对后重试。")
                return self.send_bytes(render_materials(members), DOCX)
            elif path == "/api/materials-personal":
                content = preview_personal(self.body(PERSONAL_LIMIT), materials_only=True)
                return self.send_bytes(content, DOCX)
            elif path == "/api/materials-personal-pdf":
                content = preview_personal(self.body(PERSONAL_LIMIT), pdf_only=True)
                return self.send_bytes(content, "application/pdf")
            elif path == "/api/personal-preview":
                result = preview_personal(self.body(PERSONAL_LIMIT))
            elif path == "/api/frozen-personal-preview":
                result = preview_personal(self.body(PERSONAL_LIMIT), page_image=False)
            else:
                return self.send_error(404)
            self.send_json(result)
        except ClientError as exc:
            self.send_json({"error":str(exc)},exc.status)
        except (json.JSONDecodeError,UnicodeDecodeError):
            self.send_json({"error":"请求内容无效。"},400)
        except (BrokenPipeError,ConnectionResetError):
            return
        except Exception as exc:
            self.log_error("Material processing failed: %s", type(exc).__name__)
            self.send_json({"error": "材料生成未完成，请检查转换服务或稍后重试。"}, 503)

if __name__=="__main__":
    with LocalWorkerServer(("127.0.0.1",PORT),Handler) as server:
        server.issue_token()
        print(f"Meeting photo worker listening on 127.0.0.1:{PORT}",flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

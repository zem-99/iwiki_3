#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
=============================================================================
iWiki 发布流水线：拉代码 → 部署测试 → 部署正式
-----------------------------------------------------------------------------
用法：
  iwiki pull                  拉取 Gitee master 最新代码并构建产物（生成 release 快照）
  iwiki test                  把最新 release 部署到测试站 test.iwiki.ssemarket.cn
  iwiki prod                  把最新 release 部署到正式站 iwiki.ssemarket.cn

分支模式：
  iwiki pull -b <分支>        构建指定分支（如 iwiki pull -b feat/ui-feishu-redesign）
  iwiki test -b <分支>        一步到位：构建该分支并直接部署到测试站
  说明：分支必须先推送到 origin；分支构建使用独立临时 worktree，不改变源码目录。

附加：
  iwiki status                查看测试/正式当前部署的 release 与健康状态
  iwiki releases              列出所有 release 快照
  iwiki test <release>        部署指定 release（如 iwiki test 20260908-1730-a4ffcd4）
  iwiki prod <release>        同上，正式站
  iwiki rollback prod         回滚正式站到上一个 release
  iwiki logs test|prod        跟随查看容器日志

设计要点：
  - 构建只在 pull 阶段做一次，test 与 prod 提升的是同一份产物，保证「测试过什么就上什么」
  - 测试/正式完全隔离：独立容器、端口、SQLite 库、上传目录、OAuth 密钥、域名证书
  - .env / docker-compose.yml / data / upload 属于环境私有，永不被覆盖
  - 正式部署前自动备份 SQLite（VACUUM INTO 一致性快照）；前端产物以 release 快照为准，不重复备份
  - 部署前备份只保留最近 2 份，更早版本自动清理
  - 证书缺失时自动签发（统一邮箱 ssemarket@163.com）
  - prod 前校验该 release 已在测试站验过，防止未经测试直接上线
=============================================================================
"""

from __future__ import annotations

import argparse
from contextlib import contextmanager, nullcontext
import fcntl
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

# ---------------------------------------------------------------------------
# 路径与常量
# ---------------------------------------------------------------------------
ROOT = Path(os.environ.get("IWIKI_ROOT", "/root/SSE_Market/iWiki"))
REPO = ROOT / "code" / "iwiki"
RELEASES = ROOT / "releases"
BACKUPS = ROOT / "backups"
KEEP_RELEASES = 5
# 部署前备份只保留最近 N 份（当前 + 上一版本）；更早的整目录删除。
KEEP_PROD_BACKUPS = 2

TEST_DIR = Path("/root/SSE_Market/iWiki-test")
TEST_API = TEST_DIR / "api"
TEST_WEB = TEST_DIR / "web"

PROD_API = ROOT / "api"
PROD_WEB = ROOT / "web"

NGINX_PROJECT = Path("/root/SSE_Market/SSE_market_server")
NGINX_COMPOSE = NGINX_PROJECT / "compose.yml"
NGINX_CONF = Path("/root/SSE_Market/nginx_proxy/nginx.conf")
CERTS_DIR = Path("/root/SSE_Market/Nginx")
CERTBOT_WWW = Path("/root/SSE_Market/certbot/www")
CERT_EMAIL = "ssemarket@163.com"

TEST_DOMAIN = "test.iwiki.ssemarket.cn"
PROD_DOMAIN = "iwiki.ssemarket.cn"
TEST_PORT = 3011
PROD_PORT = 3001
TEST_CONTAINER = "iwiki-api-test"
PROD_CONTAINER = "iwiki-api-api-1"

# 构建/依赖安装产生的噪音文件（仓库误跟踪或 npm 版本差异），不视为业务改动。
# pdf.worker.min.js 由新构建脚本生成，可能留在工作区。
NOISE_PATHS = (
    "apps/iwiki-web/tsconfig.tsbuildinfo",
    "apps/iwiki-web/public/pdf.worker.min.js",
)

GREEN, YELLOW, RED, CYAN, DIM, NC = (
    "\033[0;32m", "\033[1;33m", "\033[0;31m", "\033[0;36m", "\033[2m", "\033[0m"
)


class IWikiError(Exception):
    """业务错误：直接打印红字并退出 1。"""


def log(msg: str) -> None:
    print(f"{GREEN}[iWiki]{NC} {msg}")


def info(msg: str) -> None:
    print(f"{CYAN}      →{NC} {msg}")


def warn(msg: str) -> None:
    print(f"{YELLOW}[警告]{NC} {msg}", file=sys.stderr)


def step(msg: str) -> None:
    print(f"\n{GREEN}▶ {msg}{NC}")


def die(msg: str) -> None:
    raise IWikiError(msg)


@contextmanager
def release_lock():
    with (ROOT / ".release.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            die("另一项构建或发布正在执行，请等待其结束后再操作")
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


# ---------------------------------------------------------------------------
# 命令执行
# ---------------------------------------------------------------------------
def run(
    cmd,
    *,
    cwd: Path | None = None,
    check: bool = True,
    capture: bool = False,
    quiet: bool = False,
) -> subprocess.CompletedProcess:
    """执行外部命令。

    capture=True  -> 捕获输出并以 str 返回（适合探测）
    quiet=True    -> 捕获并丢弃输出（适合只关心成败的探测）
    默认          -> 直接继承终端输出（适合构建等长任务）
    """
    argv = [str(c) for c in cmd]
    kwargs = {"cwd": str(cwd) if cwd else None, "text": True}
    if capture or quiet:
        kwargs["capture_output"] = True
    try:
        proc = subprocess.run(argv, **kwargs)
    except FileNotFoundError:
        die(f"命令不存在：{argv[0]}")
    if check and proc.returncode != 0:
        die(f"命令执行失败（exit={proc.returncode}）：{' '.join(argv)}")
    return proc


def run_ok(cmd, *, cwd: Path | None = None) -> bool:
    """只关心成败的探测。"""
    try:
        return subprocess.run(
            [str(c) for c in cmd],
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
        ).returncode == 0
    except FileNotFoundError:
        return False


def run_out(cmd, *, cwd: Path | None = None) -> str:
    """取 stdout（失败返回空串）。"""
    try:
        proc = subprocess.run(
            [str(c) for c in cmd],
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
        )
        return proc.stdout or ""
    except FileNotFoundError:
        return ""


def human_size(num: int) -> str:
    value = float(num)
    for unit in ("B", "K", "M", "G", "T"):
        if value < 1024 or unit == "T":
            return f"{value:.0f}{unit}" if unit == "B" else f"{value:.1f}{unit}"
        value /= 1024
    return f"{value:.1f}T"


def dir_size(path: Path) -> int:
    total = 0
    for p in path.rglob("*"):
        try:
            if p.is_file():
                total += p.stat().st_size
        except OSError:
            pass
    return total


# ---------------------------------------------------------------------------
# 前置检查
# ---------------------------------------------------------------------------
def check_deps() -> None:
    for tool in ("git", "rsync", "docker", "curl", "openssl"):
        if shutil.which(tool) is None:
            die(f"缺少命令：{tool}")
    if not REPO.is_dir():
        die(f"源码目录不存在：{REPO}")
    if not TEST_API.is_dir():
        die(f"测试后端目录不存在：{TEST_API}")
    if not PROD_API.is_dir():
        die(f"正式后端目录不存在：{PROD_API}")


# ---------------------------------------------------------------------------
# release 工具
# ---------------------------------------------------------------------------
def list_releases() -> list[str]:
    """列出 release 名称，最新的在前。"""
    if not RELEASES.is_dir():
        return []
    return sorted((p.name for p in RELEASES.iterdir() if p.is_dir()), reverse=True)


def resolve_release(want: str | None) -> str:
    if want:
        if not (RELEASES / want).is_dir():
            die(f"release 不存在：{want}（用 iwiki releases 查看）")
        return want
    all_rel = list_releases()
    if not all_rel:
        die("还没有任何 release，请先执行：iwiki pull")
    return all_rel[0]


def release_path(rel: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", rel):
        die(f"无效 release 名称：{rel}")
    path = RELEASES / rel
    if path.is_symlink():
        die(f"release 不能是符号链接：{rel}")
    return path


def artifact_hashes(rel: str) -> dict[str, str]:
    root = release_path(rel)
    result = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            die(f"发布包包含符号链接：{path.relative_to(root)}")
        if not (stat.S_ISREG(path.stat().st_mode) or path.is_dir()):
            die(f"发布包包含特殊文件：{path.relative_to(root)}")
        if path.is_file() and path != root / "SHA256SUMS.json":
            result[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return result


def seal_release(rel: str) -> None:
    path = release_path(rel) / "SHA256SUMS.json"
    hashes = artifact_hashes(rel)
    # Exclusive creation prevents silently blessing a modified release again.
    with path.open("x", encoding="utf-8") as output:
        json.dump(hashes, output, ensure_ascii=False, indent=2)
        output.write("\n")


def verify_release(rel: str, *, require_manifest: bool = False) -> None:
    d = release_path(rel)
    required = {
        "后端产物": d / "api" / "dist" / "index.js",
        "后端 package.json": d / "api" / "package.json",
        "后端 Dockerfile": d / "api" / "Dockerfile",
        "前端产物": d / "web" / "html" / "index.html",
    }
    for label, path in required.items():
        if not path.is_file():
            die(f"release {rel} 的{label}缺失：{path}")
    actual = artifact_hashes(rel)
    if not re.fullmatch(r"[0-9a-f]{40}", meta_field(rel, "commit")):
        die(f"release {rel} 缺少有效的源码 commit（META）")
    if meta_field(rel, "release") != rel:
        die(f"release {rel} 的 META 名称不一致")
    manifest = d / "SHA256SUMS.json"
    if not manifest.is_file():
        if require_manifest:
            die(f"release {rel} 缺少校验清单，请重新构建完整发布包")
        return  # Legacy packages remain available for explicit recovery.
    try:
        expected = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        die(f"release {rel} 的校验清单无效")
    if not expected or expected != actual:
        die(f"release {rel} 的文件校验失败，禁止部署被修改的发布包")


def release_meta(rel: str) -> str:
    meta = RELEASES / rel / "META"
    if meta.is_file():
        return meta.read_text(encoding="utf-8")
    return "(无 META)"


def meta_field(rel: str, key: str) -> str:
    meta = RELEASES / rel / "META"
    if not meta.is_file():
        return ""
    for line in meta.read_text(encoding="utf-8").splitlines():
        if line.startswith(f"{key}="):
            return line.split("=", 1)[1]
    return ""


def prune_releases() -> None:
    all_rel = list_releases()
    keep = set(all_rel[:KEEP_RELEASES])
    for marker in (ROOT / ".deployed-release", TEST_DIR / ".deployed-release"):
        active = read_marker(marker)
        if active:
            keep.add(active)
            previous = select_rollback_release(active)
            if previous:
                keep.add(previous)
    for old in all_rel:
        if old in keep:
            continue
        info(f"清理旧 release：{old}")
        shutil.rmtree(RELEASES / old, ignore_errors=True)


# ---------------------------------------------------------------------------
# 证书
# ---------------------------------------------------------------------------
def cert_matches(domain: str, pem: Path) -> bool:
    """判断某证书是否匹配域名。

    注意：OpenSSL 3.0.x 的 -checkhost 退出码不可靠（不匹配也返回 0），
    必须匹配输出文本「does match certificate」（"does NOT match" 不包含它）。
    """
    if not pem.is_file():
        return False
    proc = subprocess.run(
        ["openssl", "x509", "-in", str(pem), "-noout", "-checkhost", domain],
        capture_output=True,
        text=True,
    )
    return "does match certificate" in (proc.stdout or "") + (proc.stderr or "")


def cert_path_for(domain: str) -> Path | None:
    """返回覆盖该域名的证书路径。

    certbot 目录名不一定等于域名（通配证书存在 live/ssemarket.cn 下却覆盖
    *.ssemarket.cn），因此优先同名目录，再遍历所有 live/*/fullchain.pem。
    """
    same_name = CERTS_DIR / "live" / domain / "fullchain.pem"
    if cert_matches(domain, same_name):
        return same_name
    live = CERTS_DIR / "live"
    if live.is_dir():
        for pem in sorted(live.glob("*/fullchain.pem")):
            if cert_matches(domain, pem):
                return pem
    return None


def cert_covers(domain: str) -> bool:
    return cert_path_for(domain) is not None


def nginx_reload() -> None:
    proc = run(
        ["docker", "compose", "-f", NGINX_COMPOSE, "ps", "-q", "nginx_proxy"],
        capture=True,
        check=False,
    )
    cid = (proc.stdout or "").strip()
    if not cid:
        warn("未找到 nginx_proxy 容器，跳过 reload")
        return
    if not run_ok(["docker", "exec", cid, "nginx", "-t", "-c", "/etc/nginx/custom.conf"]):
        die("nginx 配置校验失败，未 reload（请检查 nginx.conf）")
    run(["docker", "exec", cid, "nginx", "-s", "reload"], quiet=True)
    info("nginx 已 reload")


def ensure_cert(domain: str) -> None:
    if cert_covers(domain):
        info(f"证书 OK：{domain}")
        return

    warn(f"证书缺失或不覆盖 {domain}，开始签发（邮箱 {CERT_EMAIL}）...")
    CERTBOT_WWW.mkdir(parents=True, exist_ok=True)

    # webroot 校验依赖该域名的 HTTP server 块存在 acme-challenge location
    if NGINX_CONF.is_file():
        conf = NGINX_CONF.read_text(encoding="utf-8", errors="ignore")
        if not re.search(rf"server_name\s+{re.escape(domain)}", conf):
            warn(
                f"nginx.conf 中未找到 {domain} 的 server 块，签发可能失败。"
                "请先补齐 80 端口 server 块（含 /.well-known/acme-challenge/）"
            )

    proc = run(
        [
            "docker", "run", "--rm",
            "-v", f"{CERTBOT_WWW}:/var/www/certbot",
            "-v", f"{CERTS_DIR}:/etc/letsencrypt",
            "certbot/certbot", "certonly", "--webroot", "-w", "/var/www/certbot",
            "-d", domain, "--email", CERT_EMAIL, "--agree-tos", "--non-interactive",
        ],
        check=False,
    )
    if proc.returncode != 0:
        die(f"证书签发失败：{domain}（请检查 DNS 解析与 nginx 80 端口 acme-challenge 路径）")

    if not cert_covers(domain):
        die(f"证书已签发但校验不通过：{domain}")
    log(f"证书签发成功：{domain}")
    nginx_reload()


# ---------------------------------------------------------------------------
# 健康检查
# ---------------------------------------------------------------------------
def wait_health(name: str, url: str, tries: int = 20) -> bool:
    for _ in range(tries):
        if run_ok(["curl", "-fsS", "--max-time", "5", url]):
            log(f"{name} 健康检查通过：{url}")
            return True
        time.sleep(2)
    return False


def http_code(url: str) -> str:
    try:
        proc = subprocess.run(
            ["curl", "-sk", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "15", url],
            capture_output=True,
            text=True,
        )
        return (proc.stdout or "000").strip() or "000"
    except FileNotFoundError:
        return "000"


# ---------------------------------------------------------------------------
# 备份（正式站）
# ---------------------------------------------------------------------------
def backup_prod(stamp: str) -> Path:
    """备份正式站 SQLite（一致性快照），返回备份目录。

    前端产物不在备份里重复拷贝：每次部署都来自不可变的 release 快照，
    需要恢复前端时直接从对应 release 的 web/html 同步即可。此前每次
    prod 都 copytree 一份 web，导致备份目录随部署次数线性膨胀。
    """
    bk = BACKUPS / f"{stamp}-prod-predeploy"
    bk.mkdir(parents=True, exist_ok=True)
    log(f"备份正式站数据 → {bk}")

    proc = run(
        ["docker", "compose", "-f", PROD_API / "docker-compose.yml", "ps", "-q", "api"],
        capture=True,
        check=False,
    )
    cid = (proc.stdout or "").strip()
    if cid:
        run(["docker", "exec", cid, "rm", "-f", "/app/data/_predeploy_backup.db"], quiet=True)
        js = (
            "import Database from 'better-sqlite3';"
            "const db=new Database('/app/data/iwiki.db',{readonly:true});"
            "db.prepare(\"VACUUM INTO '/app/data/_predeploy_backup.db'\").run();"
        )
        ok = run_ok(["docker", "exec", cid, "node", "--input-type=module", "-e", js])
        tmp = PROD_API / "data" / "_predeploy_backup.db"
        if ok and tmp.is_file():
            shutil.move(str(tmp), str(bk / "iwiki.db"))
            info(f"SQLite 已备份：{human_size((bk / 'iwiki.db').stat().st_size)}")
        else:
            tmp.unlink(missing_ok=True)
            warn("SQLite 备份失败（容器内 VACUUM INTO 报错），继续部署但请人工确认")
    else:
        warn("正式 API 容器未运行，跳过 SQLite 备份")
    return bk


def list_prod_backups() -> list[str]:
    """部署前 SQLite 备份目录名，最新的在前（目录名以时间戳开头，字典序即时间序）。"""
    if not BACKUPS.is_dir():
        return []
    return sorted(
        (p.name for p in BACKUPS.iterdir()
         if p.is_dir() and p.name.endswith("-prod-predeploy")),
        reverse=True,
    )


def prune_backups(keep: int = KEEP_PROD_BACKUPS) -> None:
    """只保留最近 keep 份部署前备份，更早的整目录删除。

    只清理 *-prod-predeploy，不碰人工保留的其他备份（如迁移前快照）。
    """
    for old in list_prod_backups()[keep:]:
        info(f"清理旧备份：{old}")
        shutil.rmtree(BACKUPS / old, ignore_errors=True)


# ---------------------------------------------------------------------------
# 部署通用
# ---------------------------------------------------------------------------
def sync_api(src: Path, dst: Path) -> None:
    """同步后端产物，保留环境私有文件。"""
    dst.mkdir(parents=True, exist_ok=True)
    run([
        "rsync", "-a", "--delete",
        "--exclude", "data", "--exclude", "upload",
        "--exclude", ".env", "--exclude", "docker-compose.yml",
        f"{src}/", f"{dst}/",
    ])


def sync_web(src: Path, dst: Path) -> None:
    dst.mkdir(parents=True, exist_ok=True)
    run(["rsync", "-a", "--delete", f"{src}/", f"{dst}/"])


def guard_port_binding(compose_file: Path, port: int) -> None:
    """确保容器端口绑定在 0.0.0.0，否则 nginx 经 host.docker.internal 连不上。"""
    if not compose_file.is_file():
        return
    text = compose_file.read_text(encoding="utf-8")
    pattern = re.compile(
        rf'^(\s*-\s*)"?127\.0\.0\.1:\$\{{API_PORT:-{port}\}}:3001"?\s*$', re.MULTILINE
    )
    new_text, n = pattern.subn(rf'\1"${{API_PORT:-{port}}}:3001"', text)
    if n:
        compose_file.write_text(new_text, encoding="utf-8")
        warn(f"已修正 {compose_file} 端口绑定为 0.0.0.0（原 127.0.0.1 会导致 nginx 502）")


def env_keys(text: str) -> set[str]:
    return set(re.findall(r"^([A-Z0-9_]+)=", text, re.MULTILINE))


def check_env_keys(env_file: Path, rel: str) -> None:
    """比对 release 的 .env.example 与环境 .env，提示缺失的新配置项。

    compose 的 environment 段里已定义的键不算缺失（如 IWIKI_DATA_DIR）。
    """
    example = RELEASES / rel / "api" / ".env.example"
    compose_file = env_file.parent / "docker-compose.yml"
    if not (env_file.is_file() and example.is_file()):
        return

    defined = env_keys(env_file.read_text(encoding="utf-8"))
    if compose_file.is_file():
        compose_text = compose_file.read_text(encoding="utf-8")
        defined |= set(re.findall(r"^\s+([A-Z0-9_]+):", compose_text, re.MULTILINE))

    missing = sorted(env_keys(example.read_text(encoding="utf-8")) - defined)
    if missing:
        warn(f"{env_file.parent.name}/.env 缺少以下新配置项（模板有但未配置），请确认是否需要补：")
        for key in missing:
            print(f"        {key}", file=sys.stderr)
        warn("本次部署将继续，新功能可能走默认值（如 IMAGE_UPLOAD_PROVIDER 默认 local）")


def compose_up(api_dir: Path) -> None:
    run(["docker", "compose", "build"], cwd=api_dir)
    run(["docker", "compose", "up", "-d"], cwd=api_dir)


def read_marker(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def write_marker(path: Path, value: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# 命令：pull —— 拉代码并构建 release 快照
# ---------------------------------------------------------------------------
def dirty_paths(repo: Path | None = None) -> list[str]:
    """工作区未提交改动（排除构建/依赖噪音）。"""
    repo = repo or REPO
    return [
        line for line in run_out(["git", "status", "--porcelain"], cwd=repo).splitlines()
        if line.strip() and not any(n in line for n in NOISE_PATHS)
    ]


def clean_noise() -> None:
    """清理构建/依赖噪音（仓库误跟踪），避免干扰改动检查。"""
    for rel_path in NOISE_PATHS:
        path = REPO / rel_path
        if path.exists() and not run_ok(["git", "diff", "--quiet", "--", rel_path], cwd=REPO):
            run(["git", "checkout", "--", rel_path], cwd=REPO, quiet=True)


def stash_if_dirty(allow_dirty: bool) -> bool:
    """工作区有未提交改动时按需 stash。返回是否 stash 过。"""
    dirty = dirty_paths()
    if not dirty:
        return False
    warn("仓库存在未提交改动：")
    for line in dirty:
        print(f"        {line}", file=sys.stderr)
    if not allow_dirty:
        die(
            "已中止。请先 commit/push 或 stash，再重新执行\n"
            "       （如确认要用当前改动构建，可加 -f / --allow-dirty）"
        )
    stash_msg = f"iwiki-pull-autostash-{datetime.now():%Y%m%d-%H%M%S}"
    if run_ok(["git", "stash", "push", "-u", "-m", stash_msg], cwd=REPO):
        warn(f"已自动 stash 本地改动（{stash_msg}），构建后尝试恢复")
        return True
    die("自动 stash 失败，请手动处理本地改动")


def restore_stash() -> None:
    """恢复 stash；冲突时给出可操作提示。"""
    if run_ok(["git", "stash", "pop"], cwd=REPO):
        warn("本地改动已恢复（注意：这些改动未进入本次 release 快照）")
        return
    conflicts = run_out(
        ["git", "diff", "--name-only", "--diff-filter=U"], cwd=REPO
    ).splitlines()
    if conflicts:
        warn("stash 恢复时与远程改动冲突，以下文件存在冲突标记：")
        for c in conflicts:
            print(f"        {c}", file=sys.stderr)
        die(
            "请解决冲突后重试：\n"
            "      1) 编辑上述文件，删除 <<<<<<< / ======= / >>>>>>> 标记，保留正确内容\n"
            "      2) git add <文件>\n"
            "      3) 若远程已包含等价改动，可直接：git checkout --theirs <文件> && git add <文件>\n"
            "      4) 然后重新执行 iwiki pull\n"
            "      （本地改动未丢失，仍在 stash@{0}）"
        )
    warn("stash 恢复失败，改动仍保留在 stash 中：git stash list")


def make_release(branch_label: str, repo: Path | None = None) -> str:
    """在已检出的工作区上安装依赖 + 构建 + 生成 release 快照，返回 release 名。

    调用方需确保构建工作区干净；分支模式由独立 worktree 提供隔离。
    """
    repo = repo or REPO
    if dirty_paths(repo):
        die("构建前工作区必须干净，请先提交并推送改动")
    commit = run_out(["git", "rev-parse", "HEAD"], cwd=repo).strip()
    require_pushed_commit(commit, repo=repo)
    sha = commit[:7]

    step("安装依赖")
    run(["npm", "ci"], cwd=repo)

    step("构建前后端（npm run pack:prod）")
    run(["npm", "run", "pack:prod"], cwd=repo)
    if run_out(["git", "rev-parse", "HEAD"], cwd=repo).strip() != commit:
        die("构建期间源码检出发生变化，已停止生成 release；请保持构建工作区独占")
    if dirty_paths(repo):
        die("构建改变了已跟踪源码或依赖锁文件，已停止生成 release；请检查并提交")

    step("生成 release 快照")
    stamp = f"{datetime.now():%Y%m%d-%H%M%S}-{sha}"
    out_dir = RELEASES / stamp
    if out_dir.exists():
        die(f"release 目录已存在：{out_dir}")
    out_dir.mkdir(parents=True)

    split_out = repo / "deploy" / "split-out"
    shutil.copytree(split_out / "api", out_dir / "api", symlinks=True)
    shutil.copytree(split_out / "web", out_dir / "web", symlinks=True)

    # 快照内的 data/upload 只保留空目录，真实数据由各环境自己维护
    for sub in ("data", "upload"):
        shutil.rmtree(out_dir / "api" / sub, ignore_errors=True)
        (out_dir / "api" / sub).mkdir(parents=True, exist_ok=True)

    (out_dir / "META").write_text(
        f"release={stamp}\n"
        f"commit={commit}\n"
        f"short_sha={sha}\n"
        f"branch={branch_label}\n"
        f"built_at={datetime.now().astimezone().isoformat(timespec='seconds')}\n"
        f"built_by={os.environ.get('USER', 'root')}@{os.uname().nodename}\n",
        encoding="utf-8",
    )

    seal_release(stamp)
    verify_release(stamp, require_manifest=True)
    log(f"release 已生成：{stamp}")
    print()
    for line in release_meta(stamp).strip().splitlines():
        print(f"        {line}")
    print()
    return stamp


def require_pushed_commit(commit: str, repo: Path | None = None) -> None:
    repo = repo or REPO
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        die("源码 commit 无效")
    run(["git", "fetch", "--prune", "origin"], cwd=repo, quiet=True)
    refs = run_out(["git", "for-each-ref", f"--contains={commit}",
                    "--format=%(refname)", "refs/remotes/origin/"], cwd=repo).splitlines()
    if not any(ref != "refs/remotes/origin/HEAD" for ref in refs):
        die(f"提交 {commit[:7]} 尚未推送到 origin 分支，禁止发布仅存本机的代码")


def require_descendant(candidate: str, current: str) -> None:
    if not re.fullmatch(r"[0-9a-f]{40}", candidate) or not re.fullmatch(r"[0-9a-f]{40}", current):
        die("无法确认当前正式站与候选版本的源码来源，禁止普通发布")
    if not run_ok(["git", "merge-base", "--is-ancestor", current, candidate], cwd=REPO):
        die("候选版本没有包含当前正式站提交，请先整合；故障恢复使用 rollback")


def cmd_pull(allow_dirty: bool = False) -> None:
    check_deps()
    step("1/4 拉取 Gitee 最新代码")

    branch = run_out(["git", "branch", "--show-current"], cwd=REPO).strip()
    if branch != "master":
        die("默认 pull 只允许在 master 执行；测试分支请显式使用 pull -b <分支>")
    stashed = stash_if_dirty(allow_dirty)
    try:
        run(["git", "fetch", "--prune", "origin"], cwd=REPO)
        run(["git", "merge", "--ff-only", "origin/master"], cwd=REPO)
        if run_out(["git", "rev-parse", "HEAD"], cwd=REPO) != run_out(["git", "rev-parse", "origin/master"], cwd=REPO):
            die("本地 master 存在未进入远端主干的提交，请先通过 PR 整合")
        make_release(branch)
    finally:
        if stashed:
            restore_stash()

    log(f"下一步：iwiki test        （部署到测试站 {TEST_DOMAIN}）")


def cmd_pull_branch(branch: str, allow_dirty: bool = False) -> str:
    """在独立临时 worktree 构建指定分支，不改动源码目录的检出和未提交文件。"""
    check_deps()
    step(f"1/4 定位分支 {branch}")

    run(["git", "fetch", "--prune", "origin"], cwd=REPO)
    remote_ref = f"origin/{branch}"
    if not run_ok(["git", "rev-parse", "--verify", "--quiet", remote_ref], cwd=REPO):
        die(f"origin 上没有分支 {branch}，请先提交并推送该分支")

    target_sha = run_out(["git", "rev-parse", "--short", remote_ref], cwd=REPO).strip()
    info(f"目标：{remote_ref} @ {target_sha}")

    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", branch).strip(".-")[:60] or "branch"
    worktree_root = ROOT / "worktrees"
    worktree = worktree_root / f"{slug}-{datetime.now():%Y%m%d-%H%M%S}-{os.getpid()}"
    worktree_root.mkdir(parents=True, exist_ok=True)
    stamp = ""
    step(f"2/4 创建独立 worktree：{worktree}")
    try:
        run(["git", "worktree", "add", "--detach", str(worktree), remote_ref], cwd=REPO)
        stamp = make_release(branch, repo=worktree)
    finally:
        if run_ok(["git", "worktree", "remove", "--force", str(worktree)], cwd=REPO):
            info(f"已清理临时 worktree：{worktree}")
        else:
            warn(f"临时 worktree 清理失败，请手动执行：git worktree remove --force {worktree}")
        run(["git", "worktree", "prune"], cwd=REPO, quiet=True)

    log(f"分支 {branch} 构建完成：{stamp}")
    return stamp


# ---------------------------------------------------------------------------
# 命令：test —— 部署到测试站
# ---------------------------------------------------------------------------
def cmd_test(release: str | None = None, branch: str | None = None) -> None:
    check_deps()
    if branch:
        release = cmd_pull_branch(branch)
    rel = resolve_release(release)
    verify_release(rel, require_manifest=True)
    require_pushed_commit(meta_field(rel, "commit"))
    log(f"部署到测试站：{rel} → {TEST_DOMAIN}")

    step("1/4 同步产物到测试目录")
    sync_api(RELEASES / rel / "api", TEST_API)
    sync_web(RELEASES / rel / "web" / "html", TEST_WEB)
    guard_port_binding(TEST_API / "docker-compose.yml", TEST_PORT)
    check_env_keys(TEST_API / ".env", rel)
    info(f"后端 → {TEST_API}")
    info(f"前端 → {TEST_WEB}")

    step("2/4 确保证书")
    ensure_cert(TEST_DOMAIN)

    step("3/4 重建并启动 iwiki-api-test 容器")
    compose_up(TEST_API)

    step("4/4 健康检查")
    if not wait_health("测试 API", f"http://127.0.0.1:{TEST_PORT}/api/health"):
        print(run_out(["docker", "logs", "--tail", "40", TEST_CONTAINER]), file=sys.stderr)
        die("测试 API 健康检查失败")
    log(f"测试站入口 https://{TEST_DOMAIN}/ → HTTP {http_code(f'https://{TEST_DOMAIN}/')}")

    write_marker(TEST_DIR / ".deployed-release", rel)
    log(f"测试站部署完成：{rel}")
    log(f"下一步：在 https://{TEST_DOMAIN}/ 验收，通过后执行：iwiki prod")


# ---------------------------------------------------------------------------
# 命令：prod —— 部署到正式站
# ---------------------------------------------------------------------------
def cmd_prod(release: str | None = None, skip_guard: bool = False, *, rollback: bool = False) -> None:
    check_deps()
    rel = resolve_release(release)
    verify_release(rel, require_manifest=not rollback)
    commit = meta_field(rel, "commit")
    if not rollback:
        require_pushed_commit(commit)
    elif not run_ok(["git", "cat-file", "-e", f"{commit}^{{commit}}"], cwd=REPO):
        die("恢复包记录的源码提交在本地仓库不存在，请先从备份恢复源码记录")
    current = read_marker(ROOT / ".deployed-release")
    if not rollback:
        if not run_ok(["git", "merge-base", "--is-ancestor", commit, "origin/master"], cwd=REPO):
            die("正式发布的提交必须已通过 PR 进入 origin/master；分支版本请先部署测试站")
        if current:
            require_descendant(commit, meta_field(current, "commit"))

    # 默认要求该 release 已在测试站验过，避免直接上未经测试的产物
    if not skip_guard:
        tested = read_marker(TEST_DIR / ".deployed-release")
        if tested != rel:
            warn(f"当前测试站部署的是「{tested or '无'}」，与即将发布的「{rel}」不一致！")
            warn("强烈建议先执行 iwiki test 验收。")
            die(f"未经测试验证，已中止（请先 iwiki test {rel}）")
    else:
        warn("已跳过测试站校验（--skip-test-guard）")

    log(f"部署到正式站：{rel} → {PROD_DOMAIN}")
    stamp = f"{datetime.now():%Y%m%d-%H%M%S}"

    step("1/5 备份正式站数据")
    backup_path = backup_prod(stamp)

    step("2/5 同步产物到正式目录")
    sync_api(RELEASES / rel / "api", PROD_API)
    sync_web(RELEASES / rel / "web" / "html", PROD_WEB)
    guard_port_binding(PROD_API / "docker-compose.yml", PROD_PORT)
    check_env_keys(PROD_API / ".env", rel)
    info(f"后端 → {PROD_API}")
    info(f"前端 → {PROD_WEB}")

    step("3/5 确保证书")
    ensure_cert(PROD_DOMAIN)

    step("4/5 重建并启动 iwiki-api 容器")
    compose_up(PROD_API)

    step("5/5 健康检查")
    if not wait_health("正式 API", f"http://127.0.0.1:{PROD_PORT}/api/health"):
        warn("正式 API 健康检查失败，请立即用以下命令排查/回滚：")
        warn(f"  docker logs --tail 100 {PROD_CONTAINER}")
        warn("  iwiki rollback prod")
        die("正式部署失败")

    code_wiki = http_code("https://ssemarket.cn/iwiki/")
    code_sub = http_code(f"https://{PROD_DOMAIN}/")
    log(f"正式站入口 https://ssemarket.cn/iwiki/ → HTTP {code_wiki}")
    log(f"正式站入口 https://{PROD_DOMAIN}/ → HTTP {code_sub}")
    if code_wiki != "200" or code_sub != "200":
        warn("入口返回非 200，请人工确认（可 iwiki rollback prod 回滚）")

    # 部署成功后才清理：失败时保留旧备份用于回滚/排查。
    prune_backups()

    write_marker(ROOT / ".deployed-release", rel)
    (ROOT / ".last-prod-deploy").write_text(
        f"release={rel}\n"
        f"deployed_at={datetime.now().astimezone().isoformat(timespec='seconds')}\n"
        f"backup={backup_path}\n",
        encoding="utf-8",
    )
    if current != rel:
        with (ROOT / "deployment-history.jsonl").open("a", encoding="utf-8") as history:
            history.write(json.dumps({"release":rel,"previous":current,"commit":commit,
                                      "deployed_at":datetime.now().astimezone().isoformat(timespec="seconds"),
                                      "backup":str(backup_path),"rollback":rollback},ensure_ascii=False)+"\n")
    log(f"正式站部署完成：{rel}")


# ---------------------------------------------------------------------------
# 命令：rollback —— 回滚正式站到上一个 release
# ---------------------------------------------------------------------------
def select_rollback_release(current: str) -> str | None:
    journal = ROOT / "deployment-history.jsonl"
    if journal.is_file():
        try:
            records = [json.loads(line) for line in journal.read_text(encoding="utf-8").splitlines() if line]
        except (OSError, ValueError):
            die("发布历史损坏，请核对记录后选择明确的恢复版本")
        for record in reversed(records):
            if record.get("release") == current and record.get("previous") and record["previous"] != current:
                previous = record["previous"]
                try:
                    verify_release(previous)
                    return previous
                except IWikiError:
                    continue
    for previous in list_releases():
        if previous >= current:
            continue
        try:
            verify_release(previous)
            return previous
        except IWikiError:
            continue
    return None


def cmd_rollback(env: str = "prod") -> None:
    check_deps()
    if env != "prod":
        die("目前仅支持：iwiki rollback prod")

    current = read_marker(ROOT / ".deployed-release")
    previous = select_rollback_release(current)
    if not previous:
        die("没有可回滚的上一个 release")

    warn(f"将正式站从「{current or '未知'}」回滚到「{previous}」")
    if sys.stdin.isatty():
        answer = input("确认回滚？输入 yes 继续：").strip()
        if answer != "yes":
            die("已取消")
    # 回滚是故障恢复操作，跳过测试站校验
    cmd_prod(previous, skip_guard=True, rollback=True)


# ---------------------------------------------------------------------------
# 命令：status / releases / logs
# ---------------------------------------------------------------------------
def cmd_status() -> None:
    check_deps()
    print()
    print(f"{CYAN}== 当前部署 =={NC}")
    print(f"  测试站 {TEST_DOMAIN}   release={read_marker(TEST_DIR / '.deployed-release') or '(未知)'}")
    print(f"  正式站 {PROD_DOMAIN}   release={read_marker(ROOT / '.deployed-release') or '(未知)'}")

    print()
    print(f"{CYAN}== 容器 =={NC}")
    out = run_out([
        "docker", "ps", "--filter", "name=iwiki-api",
        "--format", "  {{.Names}}  {{.Status}}  {{.Ports}}",
    ])
    print(out.rstrip() or "  (无运行中的容器)")

    print()
    print(f"{CYAN}== 健康 =={NC}")
    test_api = run_out(["curl", "-fsS", "--max-time", "5", f"http://127.0.0.1:{TEST_PORT}/api/health"]).strip()
    prod_api = run_out(["curl", "-fsS", "--max-time", "5", f"http://127.0.0.1:{PROD_PORT}/api/health"]).strip()
    print(f"  test API  : {test_api or 'DOWN'}")
    print(f"  prod API  : {prod_api or 'DOWN'}")
    print(f"  test 入口 : HTTP {http_code(f'https://{TEST_DOMAIN}/')}")
    print(f"  prod 入口 : HTTP {http_code(f'https://{PROD_DOMAIN}/')}")

    print()
    print(f"{CYAN}== 证书 =={NC}")
    for domain in (TEST_DOMAIN, PROD_DOMAIN):
        pem = cert_path_for(domain)
        if pem:
            enddate = run_out(["openssl", "x509", "-in", pem, "-noout", "-enddate"]).strip()
            expiry = enddate.split("=", 1)[1] if "=" in enddate else "?"
            print(f"  {domain}  有效至 {expiry}   ({pem.parent.name})")
        else:
            print(f"  {domain}  {RED}缺失或不匹配{NC}")

    print()
    print(f"{CYAN}== 磁盘 =={NC}")
    usage = shutil.disk_usage("/root")
    print(f"  /root  {human_size(usage.total)} 总 / {human_size(usage.used)} 已用 / "
          f"{human_size(usage.free)} 可用 ({usage.used / usage.total * 100:.0f}%)")
    print()


def cmd_releases() -> None:
    all_rel = list_releases()
    if not all_rel:
        print("还没有任何 release，请执行：iwiki pull")
        return
    tested = read_marker(TEST_DIR / ".deployed-release")
    deployed = read_marker(ROOT / ".deployed-release")
    print()
    print(f"  {'RELEASE':<32} {'标记':<10} 构建时间")
    for rel in all_rel:
        marks = ""
        if rel == tested:
            marks += "test "
        if rel == deployed:
            marks += "prod "
        built = meta_field(rel, "built_at") or "–"
        print(f"  {rel:<32} {marks or '–':<10} {built}")
    print()


def cmd_logs(env: str = "test") -> None:
    if env == "test":
        run(["docker", "logs", "-f", "--tail", "100", TEST_CONTAINER], check=False)
    elif env == "prod":
        run(["docker", "compose", "logs", "-f", "--tail", "100", "api"], cwd=PROD_API, check=False)
    else:
        die("用法：iwiki logs test|prod")


# ---------------------------------------------------------------------------
# 入口
# ---------------------------------------------------------------------------
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="iwiki",
        description="iWiki 发布流水线：拉代码 → 部署测试 → 部署正式",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "示例：\n"
            "  iwiki pull                 拉代码 + 构建\n"
            "  iwiki pull -b feat/x       构建指定分支（使用独立临时 worktree）\n"
            "  iwiki test                 部署测试站\n"
            "  iwiki test -b feat/x       构建该分支并直接部署到测试站\n"
            "  iwiki prod                 部署正式站\n"
            "  iwiki test 20260908-1730-a4ffcd4   部署指定 release\n"
            "  iwiki rollback prod        回滚正式站\n"
            "  iwiki status               查看部署状态\n"
            "  iwiki releases             列出所有 release\n"
        ),
    )
    sub = parser.add_subparsers(dest="command")

    p_pull = sub.add_parser("pull", help="拉取代码并构建 release")
    p_pull.add_argument("-f", "--allow-dirty", action="store_true",
                        help="默认 pull 时临时 stash 并恢复改动；分支构建使用独立 worktree")
    p_pull.add_argument("-b", "--branch", metavar="分支",
                        help="构建指定分支（使用独立临时 worktree）")

    p_test = sub.add_parser("test", help="部署到测试站")
    p_test.add_argument("release", nargs="?", help="release 名称（默认最新）")
    p_test.add_argument("-b", "--branch", metavar="分支",
                        help="先构建该分支再部署到测试站（一步到位）")

    p_prod = sub.add_parser("prod", help="部署到正式站")
    p_prod.add_argument("release", nargs="?", help="release 名称（默认最新）")
    p_prod.add_argument("--skip-test-guard", action="store_true",
                        help="跳过「必须先在测试站验过」的校验（紧急场景用）")

    p_rb = sub.add_parser("rollback", help="回滚正式站到上一个 release")
    p_rb.add_argument("env", nargs="?", default="prod", help="目前仅支持 prod")

    sub.add_parser("status", help="查看部署状态")
    sub.add_parser("releases", help="列出所有 release")
    p_verify = sub.add_parser("verify", help="只读核对发布包来源和文件校验，不部署")
    p_verify.add_argument("release", help="明确的 release 名称")
    p_verify.add_argument("--legacy", action="store_true", help="允许检查没有哈希清单的历史恢复包")

    p_logs = sub.add_parser("logs", help="跟随查看容器日志")
    p_logs.add_argument("env", nargs="?", default="test", help="test 或 prod")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not args.command:
        parser.print_help()
        return 0

    RELEASES.mkdir(parents=True, exist_ok=True)
    BACKUPS.mkdir(parents=True, exist_ok=True)

    mutating = args.command in {"pull", "test", "prod", "rollback"}
    try:
        with release_lock() if mutating else nullcontext():
            if args.command == "pull":
                if args.branch:
                    cmd_pull_branch(args.branch, allow_dirty=args.allow_dirty)
                else:
                    cmd_pull(allow_dirty=args.allow_dirty)
                prune_releases()
            elif args.command == "test":
                cmd_test(args.release, branch=args.branch)
            elif args.command == "prod":
                cmd_prod(args.release, skip_guard=args.skip_test_guard)
            elif args.command == "rollback":
                cmd_rollback(args.env)
            elif args.command == "status":
                cmd_status()
            elif args.command == "releases":
                cmd_releases()
            elif args.command == "verify":
                verify_release(args.release, require_manifest=not args.legacy)
                log(f"发布包完整性检查通过：{args.release} @ {meta_field(args.release, 'commit')}")
            elif args.command == "logs":
                cmd_logs(args.env)
            else:
                parser.print_help()
                return 1
    except IWikiError as exc:
        print(f"{RED}[错误]{NC} {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print(f"\n{YELLOW}[中断]{NC} 已取消", file=sys.stderr)
        return 130
    return 0


if __name__ == "__main__":
    sys.exit(main())

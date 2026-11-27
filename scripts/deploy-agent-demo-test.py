"""Publish this frontend demo to the test site's existing bind-mounted directory."""
import hashlib
import json
import shutil
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

repo = Path('/root/SSE_Market/worktrees/iwiki-agent-workspace-20261104')
source = repo / 'apps/iwiki-web/dist'
target = Path('/root/SSE_Market/iWiki-test/web')
prod = Path('/root/SSE_Market/iWiki/web/index.html')
stamp = datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y%m%d-%H%M%S')
release = f'{stamp}-agent-workspace-web'
backup = Path('/root/SSE_Market/iWiki-test/backups') / release
snapshot = Path('/root/SSE_Market/iWiki/releases') / release
assert source.is_dir() and (source / 'index.html').is_file()
assert target.resolve() == Path('/root/SSE_Market/iWiki-test/web')
assert source != target and 'test' in str(target)
prod_hash = hashlib.sha256(prod.read_bytes()).hexdigest()
shutil.copytree(target, backup)
shutil.copytree(source, snapshot / 'web')
# Copy hashed assets before index; retain old chunks for already-open browser tabs.
for path in source.iterdir():
    if path.name == 'index.html':
        continue
    dest = target / path.name
    if path.is_dir():
        shutil.copytree(path, dest, dirs_exist_ok=True)
    else:
        shutil.copy2(path, dest)
shutil.copy2(source / 'index.html', target / 'index.html.next')
(target / 'index.html.next').replace(target / 'index.html')
assert prod_hash == hashlib.sha256(prod.read_bytes()).hexdigest()
manifest = { 'release': release, 'type': 'frontend-only', 'test_url': 'https://test.iwiki.ssemarket.cn/login?demo=agents', 'source': str(repo), 'backup': str(backup), 'production_index_unchanged': True, 'mock_only': True }
(snapshot / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
(target.parent / '.agent-demo-web-release').write_text(release + '\n')
print(json.dumps(manifest, ensure_ascii=False))

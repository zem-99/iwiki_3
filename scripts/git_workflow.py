#!/usr/bin/env python3
"""Opt-in, repository-local Git checks; never edits a developer's identity."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys


class WorkflowError(Exception):pass


def git(repo: Path, *args: str) -> str:
    result=subprocess.run(['git',*args],cwd=repo,text=True,capture_output=True)
    if result.returncode:
        raise WorkflowError(f'Git 检查失败：git {" ".join(args)}')
    return result.stdout.strip()


def identity(repo: Path) -> tuple[str,str]:
    try:
        name=git(repo,'config','--get','user.name')
        email=git(repo,'config','--get','user.email')
    except WorkflowError:
        raise WorkflowError('请先在本机配置自己的 user.name 和 user.email；不代填其他开发者身份') from None
    if not name or not email:
        raise WorkflowError('提交昵称和邮箱不能为空')
    return name,email


def configure(repo: Path) -> None:
    identity(repo)
    common=Path(git(repo,'rev-parse','--git-common-dir'))
    if not common.is_absolute():common=(repo/common).resolve()
    hooks=common/'iwiki-hooks'
    existing=subprocess.run(['git','config','--get','core.hooksPath'],cwd=repo,text=True,capture_output=True)
    if existing.stdout.strip() not in ('',str(hooks)):
        raise WorkflowError('已有自定义 hooksPath，请人工整合钩子后再安装，避免覆盖现有检查')
    defaults=common/'hooks'
    if not existing.stdout.strip() and defaults.is_dir() and any(path.is_file() and not path.name.endswith('.sample') for path in defaults.iterdir()):
        raise WorkflowError('Git 默认钩子目录已有自定义检查，请先人工整合，避免静默停用')
    marker=hooks/'MANAGED_BY_IWIKI'
    if hooks.exists() and not marker.is_file():
        raise WorkflowError('钩子安装目录已存在且不属于本工具，请先人工核对')
    hooks.mkdir(exist_ok=True)
    settings={'core.hooksPath':str(hooks),'pull.ff':'only','fetch.prune':'true',
              'push.default':'simple','user.useConfigOnly':'true'}
    backup=hooks/'config-before.json'
    if not backup.exists():
        previous={key:subprocess.run(['git','config','--local','--get',key],cwd=repo,text=True,capture_output=True).stdout.strip() or None for key in settings}
        backup.write_text(json.dumps(previous,ensure_ascii=False,indent=2)+'\n')
    source=Path(__file__).resolve()
    shutil.copyfile(source,hooks/'git_workflow.py')
    shutil.copyfile(source.parent.parent/'.githooks/pre-push',hooks/'pre-push')
    (hooks/'pre-push').chmod(0o755)
    marker.write_text('Installed from scripts/git_workflow.py; rerun setup after updates.\n')
    for key,value in settings.items():
        git(repo,'config','--local',key,value)


def check_push(repo: Path, updates: str) -> None:
    zero='0'*40
    for line in updates.splitlines():
        if not line.strip():continue
        fields=line.split()
        if len(fields)!=4:raise WorkflowError('无效的 pre-push 输入，已停止推送')
        local_ref,new,remote_ref,old=fields
        if remote_ref=='refs/heads/master':
            raise WorkflowError('禁止直接推送或删除主干 master。请推送功能分支，通过 Gitee PR 合并。')
        if remote_ref.startswith('refs/tags/iwiki/') and old!=zero:
            raise WorkflowError('发布标签不可移动或删除，请为新的发布创建新标签')
        if remote_ref.startswith('refs/heads/') and old!=zero and new!=zero:
            if subprocess.run(['git','cat-file','-e',old+'^{commit}'],cwd=repo,capture_output=True).returncode:
                raise WorkflowError('本地缺少远端历史，请先 git fetch 后再推送')
            if subprocess.run(['git','merge-base','--is-ancestor',old,new],cwd=repo,capture_output=True).returncode:
                raise WorkflowError('禁止强推覆盖分支历史；请先同步远端并保留已有提交')


def main() -> int:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command',choices=('setup','check','pre-push'))
    args=parser.parse_args()
    try:
        repo=Path(git(Path.cwd(),'rev-parse','--show-toplevel'))
        if args.command=='pre-push':check_push(repo,sys.stdin.read())
        else:
            if args.command=='setup':configure(repo)
            name,email=identity(repo)
            print(f'提交身份：{name} <{email}>')
            print(git(repo,'status','--short','--branch'))
            if args.command=='setup':print('已启用本仓库推送检查、仅快进拉取和显式身份配置')
        return 0
    except WorkflowError as error:
        print(str(error),file=sys.stderr);return 1


if __name__=='__main__':sys.exit(main())

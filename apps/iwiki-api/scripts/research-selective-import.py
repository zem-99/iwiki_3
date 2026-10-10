#!/usr/bin/env python3
"""Audited INSERT-only research import. No schema, roles, users or configuration writes."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile
from urllib.parse import quote

SOURCE_COMMIT = '39e9ea0c9965a63a4ca57b4d9076e81ebc4e003b'
SNAPSHOT_FILE_HASH = '1584ca5fc6e75a55d5fac25da55386e2f20b0f2ec31aaaa3eab988e51b1e5a75'
SNAPSHOT_LOGICAL_HASH = '8f8d2b73c8e11bf20aeb4d8313b5595a4e746a9cfe193e325279b30df96f46cf'
DOCX_NAME = 'smart-bed-huang-han-source.docx'
DOCX_HASH = '5d1186fe0920228bc1bac367702bcfea9a31daa0122125b2031d7f41d9ef1865'
TABLE_COUNTS = {'pages':132,'research_professors':10,'research_directions':32,
    'research_groups':1,'research_activities':4,'research_projects':1,
    'research_professor_directions':45,'research_group_professors':1,
    'research_meeting_schedules':2,'research_project_professors':1,
    'research_professor_document_bindings':10,'research_knowledge_refs':117,
    'research_competition_catalog':120}
DISCLAIMERS = ('编辑提供的教学例子，不是论文实验或导师承诺。',
               '教学例子只能帮助理解，不能替代实验。','教学示例不是论文实验数值。')
UPLOAD = re.compile(r'/api/uploads/files/([A-Za-z0-9._-]+)')
EMBED = re.compile(r'\{\{embed:[^|}]+\|([^|}]+)\|.*?\}\}')
COURSE = re.compile(r'\[([^\]]+)\]\(/space/[^/]+/page/page-course-[^)]+\)')
PAGE_LINK = re.compile(r'/space/([^/\s"\\)]+?)/page/([A-Za-z0-9_-]+)')


def digest_file(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''): h.update(chunk)
    return h.hexdigest()


def canonical(value):
    return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))


def load_package(package):
    package=Path(package)
    if digest_file(package/'snapshot.json') != SNAPSHOT_FILE_HASH:
        raise RuntimeError('source snapshot checksum mismatch')
    snapshot=json.loads((package/'snapshot.json').read_text())
    fingerprint={k:snapshot[k] for k in ('tables','assets','sourceSpaceIds')}
    if snapshot['sha256'] != SNAPSHOT_LOGICAL_HASH or hashlib.sha256(canonical(fingerprint).encode()).hexdigest()!=SNAPSHOT_LOGICAL_HASH:
        raise RuntimeError('source logical checksum mismatch')
    provenance=json.loads((package/'provenance.json').read_text())
    expected=snapshot['assets']+[dict(name=DOCX_NAME,bytes=601448,sha256=DOCX_HASH)]
    if (provenance.get('sourceCommit')!=SOURCE_COMMIT
        or provenance.get('snapshotSHA256')!=SNAPSHOT_FILE_HASH
        or provenance.get('logicalSHA256')!=SNAPSHOT_LOGICAL_HASH
        or sorted(provenance['assets'],key=lambda a:a['name'])!=sorted(expected,key=lambda a:a['name'])):
        raise RuntimeError('source provenance manifest mismatch')
    for asset in expected:
        f=package/'assets'/asset['name']
        if f.is_symlink() or not f.is_file() or f.stat().st_size!=asset['bytes'] or digest_file(f)!=asset['sha256']:
            raise RuntimeError(f"source asset hash mismatch: {asset['name']}")
    if snapshot['schemaVersion']!=1 or any(len(snapshot['tables'][t])!=n for t,n in TABLE_COUNTS.items()):
        raise RuntimeError('source audited closure/count mismatch')
    return snapshot,expected


def transform_value(value,source_spaces,space_id):
    if isinstance(value,list): return [transform_value(v,source_spaces,space_id) for v in value]
    if isinstance(value,dict):
        result={k:transform_value(v,source_spaces,space_id) for k,v in value.items() if k!='researchManagedSections'}
        if isinstance(result.get('marks'),list):
            result['marks']=[mark for mark in result['marks'] if not (mark.get('type')=='link' and 'page-course-' in mark.get('attrs',{}).get('href',''))]
        return result
    if not isinstance(value,str): return value
    for sentence in DISCLAIMERS: value=value.replace(sentence,'')
    value=COURSE.sub(lambda match:match.group(1),value)
    value=re.sub(r'https?://(?:localhost|127\.0\.0\.1):\d+(?=/api/uploads/files/)', '',value)
    for sid in source_spaces: value=value.replace('/space/'+sid+'/page/','/space/'+space_id+'/page/')
    return value


def selected_rows(snapshot,space_id,owner_id,actor_id):
    tables={t:json.loads(json.dumps(snapshot['tables'][t])) for t in TABLE_COUNTS}
    for table,rows in tables.items():
        for row in rows:
            for key,value in list(row.items()):
                if value=='__SYNC_ACTOR__': row[key]=actor_id if table=='pages' else owner_id
                elif value=='__TARGET_SPACE__': row[key]=space_id
                else: row[key]=transform_value(value,snapshot['sourceSpaceIds'],space_id)
            if table=='pages':
                row.update(space_id=space_id,editor_id=actor_id,visibility='public',published=1,
                           allow_all_edit=0,permission_mode='custom',latest_rev_no=0,view_count=0,
                           deleted_at=None,deletion_batch_id=None)
                config=transform_value(json.loads(row['page_config']),snapshot['sourceSpaceIds'],space_id)
                if row['id']=='page-rZHL2UYB':
                    row['content']=re.sub(r'^## 开放项目\n.*?(?=^## |\Z)','',row['content'],flags=re.M|re.S)
                    doc=config.get('doc',{})
                    nodes=doc.get('content',[]);kept=[];dropping=False
                    for node in nodes:
                        is_h2=node.get('type')=='heading' and node.get('attrs',{}).get('level')==2
                        text=''.join(n.get('text','') for n in node.get('content',[]))
                        if is_h2: dropping=(text=='开放项目')
                        if not dropping: kept.append(node)
                    if nodes: doc['content']=kept
                if row['id']=='page-BIm46I4e':
                    row['content']=re.sub(r'\{\{embed:pdf\|muvsgifp-cec22c276391\.pdf\|.*?\}\}',
                        '[下载原始智能病床项目材料（DOCX）](/api/uploads/files/'+DOCX_NAME+')',row['content'])
                row['page_config']=json.dumps(config,ensure_ascii=False)
            elif table=='research_meeting_schedules' and row['id']=='meeting-tJzdiQSb':
                row.update(status='inactive',valid_until='2026-09-17')
            elif table=='research_projects' and row['id']=='project-22JH-OSK':
                row.update(status='completed',details=row['details'].replace('项目状态：正在招聘','项目状态：历史项目（2026年6月—9月周期已结束）'))
    return tables


def connect(path,readonly=True):
    path=Path(path).resolve()
    if not path.is_file(): raise RuntimeError(f'database must already exist: {path}')
    c=sqlite3.connect('file:'+quote(str(path),safe='/')+('?mode=ro' if readonly else '?mode=rw'),uri=True,timeout=30)
    c.row_factory=sqlite3.Row
    c.execute('PRAGMA foreign_keys=ON')
    return c


def quoted(name):
    return '"'+name.replace('"','""')+'"'


def table_info(c,table):
    return list(c.execute('PRAGMA table_info('+quoted(table)+')'))


def exact_row(c,table,row):
    info=table_info(c,table)
    if not info: raise RuntimeError(f'initialize target schema separately first: {table}')
    columns={r['name'] for r in info}
    if set(row)-columns: raise RuntimeError(f'unsupported target schema columns: {table}')
    keys=[r['name'] for r in sorted(info,key=lambda r:r['pk']) if r['pk']]
    if not keys: raise RuntimeError(f'no primary key: {table}')
    found=c.execute('SELECT * FROM '+quoted(table)+' WHERE '+' AND '.join(quoted(k)+'=?' for k in keys),tuple(row[k] for k in keys)).fetchone()
    if found:
        if any(found[k]!=v for k,v in row.items()): raise RuntimeError(f'row collision: {table} {tuple(row[k] for k in keys)}')
        return True
    return False


def validate_target(c,space_id,owner_id,actor_id,team_id,space_name):
    for uid in (owner_id,actor_id):
        if not c.execute('SELECT 1 FROM users WHERE id=?',(uid,)).fetchone(): raise RuntimeError(f'target user missing: {uid}')
    if not c.execute('SELECT 1 FROM users u JOIN platform_admins a ON a.oauth_id=u.oauth_id WHERE u.id=?',(actor_id,)).fetchone():
        raise RuntimeError('sync actor must be an existing platform admin')
    if not c.execute('SELECT 1 FROM teams WHERE id=?',(team_id,)).fetchone(): raise RuntimeError('target team missing')
    policy=dict(id=space_id,team_id=team_id,name=space_name,visibility='public',owner_id=owner_id,
                is_personal=0,parent_id=None,is_root=1,member_access='viewer')
    found=c.execute('SELECT * FROM spaces WHERE id=?',(space_id,)).fetchone()
    if found and any(found[k]!=v for k,v in policy.items()): raise RuntimeError('Space collision: target identity/public/viewer policy differs')
    if c.execute('SELECT 1 FROM spaces WHERE name=? AND id<>?',(space_name,space_id)).fetchone(): raise RuntimeError('Space collision: name already used')
    return policy,found is not None


def validate_closure(c,tables,assets,space_id):
    page_ids={r['id'] for r in tables['pages']}
    asset_names={r['name'] for r in assets}
    for table,rows in tables.items():
        for row in rows:
            for fk in c.execute('PRAGMA foreign_key_list('+quoted(table)+')'):
                value=row.get(fk['from'])
                if value is None: continue
                dest=fk['table'];column=fk['to']
                if dest=='spaces' and value==space_id: continue
                if dest in tables and any(r.get(column)==value for r in tables[dest]): continue
                if not c.execute('SELECT 1 FROM '+quoted(dest)+' WHERE '+quoted(column)+'=?',(value,)).fetchone():
                    raise RuntimeError(f'foreign key closure missing: {table}.{fk["from"]}')
            for value in row.values():
                if not isinstance(value,str): continue
                if 'page-course-' in value or '__SYNC_ACTOR__' in value or '__TARGET_SPACE__' in value:
                    raise RuntimeError('unresolved source placeholder')
                for sid,pid in PAGE_LINK.findall(value):
                    if sid!=space_id or pid not in page_ids: raise RuntimeError(f'internal page closure missing: {sid}/{pid}')
                for name in set(UPLOAD.findall(value)+EMBED.findall(value)):
                    if name not in asset_names: raise RuntimeError(f'asset reference closure missing: {name}')


def snapshot_rows(c):
    """Hash all physical rows; vec0 logical data is proven via its physical shadow tables."""
    schema=list(c.execute("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name"))
    schema_hash=hashlib.sha256(canonical([tuple(r) for r in schema]).encode()).hexdigest()
    state={}
    for r in schema:
        if r['type']!='table' or str(r['sql']).upper().startswith('CREATE VIRTUAL TABLE'): continue
        counts=Counter()
        for row in c.execute('SELECT * FROM '+quoted(r['name'])):
            values=[{'blob':v.hex()} if isinstance(v,bytes) else v for v in row]
            counts[hashlib.sha256(canonical(values).encode()).hexdigest()]+=1
        state[r['name']]=counts
    return schema_hash,state


def preservation(before,after):
    before_schema,old=before;after_schema,new=after
    if before_schema!=after_schema: raise RuntimeError('preservation failure: schema changed')
    proof={}
    for table,counts in old.items():
        if counts-new.get(table,Counter()): raise RuntimeError(f'preservation failure: existing row changed or removed: {table}')
        if table not in TABLE_COUNTS and table!='spaces' and counts!=new[table]:
            raise RuntimeError(f'preservation failure: unrelated table changed: {table}')
        old_hash=hashlib.sha256(canonical(sorted(counts.items())).encode()).hexdigest()
        proof[table]=dict(existing_rows=sum(counts.values()),before_sha256=old_hash,
                          preserved_sha256=old_hash,after_rows=sum(new[table].values()))
    return dict(unchanged=True,schema_sha256=before_schema,tables=proof)


def check_assets(upload,assets,require_all=False):
    for asset in assets:
        f=Path(upload)/asset['name']
        if f.exists() or f.is_symlink():
            if f.is_symlink() or not f.is_file() or digest_file(f)!=asset['sha256'] or f.stat().st_size!=asset['bytes']:
                raise RuntimeError(f"asset collision: {asset['name']}")
        elif require_all: raise RuntimeError(f"verify missing asset: {asset['name']}")


def insert_rows(c,tables,policy,space_exists,mode):
    inserted=skipped=0;counts={}
    if not space_exists:
        if mode=='verify': raise RuntimeError('verify missing target Space')
        row=policy|dict(description='来源可追溯的科研与项目资料',updated_at=datetime.now(timezone.utc).isoformat())
        c.execute('INSERT INTO spaces ('+','.join(quoted(k) for k in row)+') VALUES ('+','.join('?' for _ in row)+')',tuple(row.values()))
    for table,rows in tables.items():
        counts[table]=dict(inserted=0,skipped=0)
        for row in rows:
            if exact_row(c,table,row):
                skipped+=1;counts[table]['skipped']+=1;continue
            if table=='pages' and c.execute('SELECT 1 FROM pages WHERE title=? AND id<>? AND deleted_at IS NULL',(row['title'],row['id'])).fetchone():
                raise RuntimeError(f'page title collision: {row["title"]}')
            if mode=='verify': raise RuntimeError(f'verify missing row: {table}')
            try:
                c.execute('INSERT INTO '+quoted(table)+' ('+','.join(quoted(k) for k in row)+') VALUES ('+','.join('?' for _ in row)+')',tuple(row.values()))
            except sqlite3.IntegrityError as e: raise RuntimeError(f'natural key/constraint collision: {table}: {e}') from e
            inserted+=1;counts[table]['inserted']+=1
    return inserted,skipped,counts


def run_import(*,database,upload,package,space_id,owner_id,actor_id,team_id,space_name,
               backup=None,mode='dry-run'):
    if mode not in ('apply','dry-run','verify'): raise RuntimeError('unknown import mode')
    for value in (space_id,owner_id,actor_id,team_id,space_name):
        if not value or not str(value).strip(): raise RuntimeError('explicit target identifiers/name required')
    if not re.fullmatch(r'[A-Za-z0-9_-]+',space_id): raise RuntimeError('invalid Space identifier')
    database=Path(database).resolve();upload=Path(upload).resolve();package=Path(package).resolve()
    if not upload.is_dir(): raise RuntimeError('upload directory must already exist')
    snapshot,assets=load_package(package)
    tables=selected_rows(snapshot,space_id,owner_id,actor_id)
    installed=[]
    with tempfile.TemporaryDirectory(prefix='research-import-') as scratch:
        source=connect(database,readonly=True)
        try:
            # A readonly connection never initializes schema. Dry-run mutates only this disposable copy.
            if mode=='dry-run':
                temp_db=Path(scratch)/'dry-run.db';out=sqlite3.connect(temp_db)
                source.backup(out);out.close();source.close();c=connect(temp_db,readonly=False)
            elif mode=='verify': c=source
            else: source.close();c=connect(database,readonly=False)
            try:
                check_assets(upload,assets,require_all=mode=='verify')
                if mode=='apply':
                    # Stage every asset before BEGIN or target SQL mutation. Exclusive hard links install them later.
                    stage=Path(tempfile.mkdtemp(prefix='.research-import-stage-',dir=upload))
                    try:
                        for asset in assets:
                            f=stage/asset['name'];shutil.copyfile(package/'assets'/asset['name'],f)
                            if digest_file(f)!=asset['sha256']: raise RuntimeError('staged asset hash mismatch')
                    except BaseException:
                        shutil.rmtree(stage);raise
                else: stage=None
                try:
                    c.execute('BEGIN' if mode=='verify' else 'BEGIN IMMEDIATE')
                    if mode!='verify': c.execute('PRAGMA defer_foreign_keys=ON')
                    policy,exists=validate_target(c,space_id,owner_id,actor_id,team_id,space_name)
                    for table in tables:
                        if not table_info(c,table): raise RuntimeError(f'initialize target schema separately first: {table}')
                    validate_closure(c,tables,assets,space_id)
                    before=snapshot_rows(c)
                    baseline_fk={tuple(r) for r in c.execute('PRAGMA foreign_key_check')}
                    if mode=='apply':
                        if backup is None: raise RuntimeError('--backup required before apply')
                        backup=Path(backup).resolve()
                        if backup==database or backup.exists(): raise RuntimeError('backup path must be new and differ from target')
                        backup.parent.mkdir(parents=True,exist_ok=True)
                        # BEGIN IMMEDIATE blocks other writers; a second readonly connection backs up the same stable committed state.
                        fd=os.open(backup,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600);os.close(fd)
                        reader=connect(database,readonly=True);writer=sqlite3.connect(backup)
                        try: reader.backup(writer)
                        finally: reader.close();writer.close()
                    inserted,skipped,counts=insert_rows(c,tables,policy,exists,mode)
                    if {tuple(r) for r in c.execute('PRAGMA foreign_key_check')}-baseline_fk:
                        raise RuntimeError('foreign key closure check failed')
                    proof=preservation(before,snapshot_rows(c))
                    if mode=='apply':
                        for asset in assets:
                            target=upload/asset['name']
                            try: os.link(stage/asset['name'],target);installed.append((target,asset['sha256']))
                            except FileExistsError: check_assets(upload,[asset],require_all=True)
                        check_assets(upload,assets,require_all=True)
                    report=dict(mode=mode,source_commit=SOURCE_COMMIT,source_sha256=SNAPSHOT_LOGICAL_HASH,
                        selected_rows=476,inserted_rows=inserted,skipped_rows=skipped,
                        pages=132,asset_count=len(assets),tables=counts,preservation=proof,
                        existing_foreign_key_violations=len(baseline_fk),new_foreign_key_violations=0,
                        target_space=space_id,backup=str(backup) if mode=='apply' else None,
                        corrections=['September 17 meeting archived with source-only validity',
                            'smart-bed completed; stale faculty open-project projection removed',
                            'five unresolved course links retain plain course names',
                            'exact unwanted disclaimers removed; source citations retained',
                            'missing PDF replaced by authentic hash-verified DOCX'])
                    c.commit() if mode=='apply' else c.rollback()
                    return report
                except BaseException:
                    c.rollback()
                    for path,_ in installed:
                        # Only remove this invocation's inode; do not remove a concurrently replaced upload.
                        if path.exists() and stage is not None and path.stat().st_ino==(stage/path.name).stat().st_ino:
                            path.unlink()
                    raise
                finally:
                    if stage is not None: shutil.rmtree(stage)
            finally: c.close()
        finally: source.close()


def remove_owned_report(path, fd, identity):
    try: os.close(fd)
    except OSError: pass  # fdopen may already have closed the descriptor.
    try: current=path.lstat()
    except FileNotFoundError: return
    if (current.st_dev,current.st_ino)==identity: path.unlink()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode',choices=('dry-run','apply','verify'))
    parser.add_argument('--database',required=True,type=Path)
    parser.add_argument('--upload',required=True,type=Path)
    parser.add_argument('--package',type=Path,default=Path(__file__).resolve().parents[3]/'docs/research-space/selective-import')
    for flag,env in (('space-id','RESEARCH_IMPORT_SPACE_ID'),('owner-id','RESEARCH_IMPORT_OWNER_ID'),
                     ('actor-id','RESEARCH_IMPORT_ACTOR_ID'),('team-id','RESEARCH_IMPORT_TEAM_ID'),('space-name','RESEARCH_IMPORT_SPACE_NAME')):
        parser.add_argument('--'+flag,default=os.environ.get(env),required=not os.environ.get(env))
    parser.add_argument('--backup',type=Path)
    parser.add_argument('--report',type=Path,help='New private JSON report path outside source package/upload/database')
    args=vars(parser.parse_args());report_path=args.pop('report')
    args['database']=args['database'].resolve()
    if args['backup'] is not None: args['backup']=args['backup'].resolve()
    report_fd=None;report_identity=None
    if report_path is not None:
        report_path=report_path.resolve()
        if report_path==args['database'] or report_path==args['backup']:
            parser.error('--report must be a new independent file')
        try:
            report_path.parent.mkdir(parents=True,exist_ok=True)
            # Reserve this exact output before any database or asset mutation; retain the fd.
            report_fd=os.open(report_path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            owned=os.fstat(report_fd);report_identity=(owned.st_dev,owned.st_ino)
        except FileExistsError:
            parser.error('--report must be a new independent file')
        except OSError as e:
            parser.exit(1,f'import aborted before mutation: cannot reserve report: {e}\n')
    try: report=run_import(**args)
    except BaseException as e:
        if report_fd is not None:
            remove_owned_report(report_path,report_fd,report_identity)
        if isinstance(e,(RuntimeError,OSError,sqlite3.Error,ValueError)):
            parser.exit(1,f'import aborted: {e}\n')
        raise
    output=json.dumps(report,ensure_ascii=False,indent=2)+'\n'
    if report_fd is not None:
        try:
            with os.fdopen(report_fd,'w',encoding='utf-8') as f: f.write(output)
        except OSError as e:
            remove_owned_report(report_path,report_fd,report_identity)
            print(output,end='')
            parser.exit(1,f'import committed; report write failed: {e}. Run verify against the target; full JSON report was printed to stdout.\n')
    print(output,end='')


if __name__=='__main__': main()

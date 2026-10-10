#!/usr/bin/env python3
"""Verify import on a disposable initialized copy; never initialize the source DB."""
import argparse
import importlib.util
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
from urllib.parse import quote

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--offline-source',required=True,type=Path)
parser.add_argument('--owner-id',required=True)
parser.add_argument('--actor-id',required=True)
parser.add_argument('--team-id',required=True)
args=parser.parse_args()
root=Path(__file__).resolve().parents[3]
output=Path(tempfile.mkdtemp(prefix='research-selective-offline-'))
database=output/'offline-target.db'
(output/'upload').mkdir()
source=args.offline_source.resolve()
reader=sqlite3.connect('file:'+quote(str(source),safe='/')+'?mode=ro',uri=True)
writer=sqlite3.connect(database)
try: reader.backup(writer)
finally: reader.close();writer.close()
# Only the new tempfile copy is passed to the release initializer. No runtime configuration/role bootstrap imports.
code='''import Database from "better-sqlite3";
import {ensureResearchSpaceSchema} from "./apps/iwiki-api/dist/db/research-space-schema.js";
const db=new Database(process.argv[1]);
db.pragma("foreign_keys=ON");ensureResearchSpaceSchema(db);db.close();'''
subprocess.run(['node','--input-type=module','-e',code,str(database)],cwd=root,check=True)
spec=importlib.util.spec_from_file_location('selective',Path(__file__).with_name('research-selective-import.py'))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
options=dict(database=database,upload=output/'upload',package=root/'docs/research-space/selective-import',
             space_id='space-research-offline-verification',owner_id=args.owner_id,actor_id=args.actor_id,
             team_id=args.team_id,space_name='Research offline verification')
summary=[]
for name,mode in [('dry-run','dry-run'),('apply','apply'),('verify','verify'),('rerun','apply')]:
    before=module.digest_file(database)
    report=module.run_import(**options,mode=mode,backup=output/(name+'-backup.db'))
    if mode!='apply' and before!=module.digest_file(database): raise RuntimeError('readonly mode modified offline target')
    (output/(name+'.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    expected_inserted=356 if name in ('dry-run','apply') else 0
    if report['inserted_rows']!=expected_inserted or not report['preservation']['unchanged']:
        raise RuntimeError('unexpected selected import/preservation result')
    summary.append(dict(name=name,inserted=report['inserted_rows'],skipped=report['skipped_rows'],
                        preserved_tables=len(report['preservation']['tables']),
                        existing_fk_violations=report['existing_foreign_key_violations']))
print(json.dumps(dict(output=str(output),source=str(source),results=summary),indent=2))

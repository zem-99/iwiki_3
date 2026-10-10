import importlib.util
import io
import subprocess
import sys
from contextlib import redirect_stderr, redirect_stdout
import json
import re
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = Path(__file__).with_name('research-selective-import.py')
spec = importlib.util.spec_from_file_location('selective', SCRIPT)
m = importlib.util.module_from_spec(spec)
if SCRIPT.exists(): spec.loader.exec_module(m)
PACKAGE = ROOT / 'docs/research-space/selective-import'


class SelectiveImportTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.db = self.base / 'offline.db'
        self.upload = self.base / 'upload'
        self.upload.mkdir()
        c = sqlite3.connect(self.db)
        c.executescript('''
        PRAGMA foreign_keys=ON;
        CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, oauth_id TEXT);
        CREATE TABLE platform_admins(oauth_id TEXT PRIMARY KEY);
        CREATE TABLE teams(id TEXT PRIMARY KEY);
        CREATE TABLE spaces(id TEXT PRIMARY KEY,team_id TEXT NOT NULL REFERENCES teams(id),name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',visibility TEXT NOT NULL DEFAULT 'public',updated_at TEXT NOT NULL,
          owner_id TEXT REFERENCES users(id),is_personal INTEGER DEFAULT 0,parent_id TEXT,is_root INTEGER DEFAULT 0,member_access TEXT DEFAULT 'editor');
        CREATE TABLE pages(id TEXT PRIMARY KEY,space_id TEXT REFERENCES spaces(id),parent_id TEXT REFERENCES pages(id),title TEXT,
          content TEXT,visibility TEXT,editor_id TEXT REFERENCES users(id),view_count INTEGER,updated_at TEXT,latest_rev_no INTEGER,
          editor_mode TEXT,published INTEGER,collab_mode TEXT,page_type TEXT,page_config TEXT,deleted_at TEXT,deletion_batch_id TEXT,
          allow_all_edit INTEGER,permission_mode TEXT);
        CREATE TABLE page_revisions(id TEXT PRIMARY KEY,page_id TEXT,content TEXT);
        CREATE TABLE page_allowed_users(page_id TEXT,user_id TEXT);
        CREATE TABLE military_fixture(id TEXT PRIMARY KEY,body TEXT);
        INSERT INTO users VALUES('owner','reader','reader-oauth'),('actor','admin','admin-oauth');
        INSERT INTO platform_admins VALUES('admin-oauth');
        INSERT INTO teams VALUES('team');
        INSERT INTO spaces VALUES('old','team','old','','public','old','owner',0,NULL,1,'viewer');
        INSERT INTO pages VALUES('old-page','old',NULL,'Old body','human text','public','owner',9,'old',4,'markdown',1,'normal','md','{}',NULL,NULL,0,'custom');
        INSERT INTO page_revisions VALUES('old-rev','old-page','old revision');
        INSERT INTO page_allowed_users VALUES('old-page','owner');
        INSERT INTO military_fixture VALUES('military','untouched');
        ''')
        source = (ROOT / 'apps/iwiki-api/src/db/research-space-schema.ts').read_text()
        ddl = re.search(r'export function ensureResearchSpaceSchema.*?database.exec\(`(.*?)`\);', source, re.S).group(1)
        c.executescript(ddl)
        c.commit()
        c.close()
        self.options = dict(database=self.db, upload=self.upload, package=PACKAGE, space_id='new',
                            owner_id='owner', actor_id='actor', team_id='team', space_name='Research',
                            backup=self.base / 'backup.db')

    def run_import(self, **kw):
        self.assertTrue(hasattr(m, 'run_import'), 'selective importer not implemented')
        return m.run_import(**(self.options | kw))

    def test_apply_preserves_existing_rows_and_exact_rerun(self):
        report = self.run_import(mode='apply')
        self.assertEqual(report['selected_rows'], 476)
        self.assertEqual(report['inserted_rows'], 476)
        self.assertEqual(report['asset_count'], 15)
        self.assertTrue(report['preservation']['unchanged'])
        self.assertTrue(self.options['backup'].is_file())
        again = self.run_import(mode='apply', backup=self.base / 'rerun.db')
        self.assertEqual(again['inserted_rows'], 0)
        self.assertEqual(again['skipped_rows'], 476)
        c = sqlite3.connect(self.db)
        self.assertEqual(c.execute('SELECT content,latest_rev_no,view_count FROM pages WHERE id="old-page"').fetchone(), ('human text',4,9))
        self.assertEqual(c.execute('SELECT count(*) FROM research_team_posts').fetchone()[0],0)
        self.assertEqual(c.execute('SELECT count(*) FROM research_space_role_memberships').fetchone()[0],0)
        self.assertEqual(c.execute('SELECT count(*) FROM research_managed_sections').fetchone()[0],0)
        self.assertEqual(c.execute('PRAGMA foreign_key_check').fetchall(), [])
        c.close()

    def test_dryrun_is_readonly_and_verify_proves_complete(self):
        before = self.db.read_bytes()
        report = self.run_import(mode='dry-run')
        self.assertEqual(report['inserted_rows'],476)
        self.assertEqual(self.db.read_bytes(),before)
        self.assertEqual(list(self.upload.iterdir()),[])
        self.assertFalse(self.options['backup'].exists())
        self.run_import(mode='apply')
        before = self.db.read_bytes()
        verified = self.run_import(mode='verify')
        self.assertEqual(verified['skipped_rows'],476)
        self.assertEqual(self.db.read_bytes(),before)

    def test_conflicting_primary_key_aborts_without_assets(self):
        self.run_import(mode='apply')
        c = sqlite3.connect(self.db)
        c.execute('UPDATE pages SET content="operator edit" WHERE id="page-BIm46I4e"')
        c.commit(); c.close()
        before = self.db.read_bytes()
        with self.assertRaisesRegex(RuntimeError,'collision'):
            self.run_import(mode='apply',backup=self.base/'again.db')
        self.assertEqual(self.db.read_bytes(),before)

    def test_title_and_natural_key_collisions_abort(self):
        c=sqlite3.connect(self.db)
        c.execute('UPDATE pages SET title="吴嘉婧" WHERE id="old-page"');c.commit();c.close()
        with self.assertRaisesRegex(RuntimeError,'collision'):
            self.run_import(mode='dry-run')
        c=sqlite3.connect(self.db)
        c.execute('UPDATE pages SET title="Old body" WHERE id="old-page"')
        c.execute("INSERT INTO research_directions(id,name,created_at,updated_at) VALUES('other-id','区块链安全与智能反欺诈','x','x')")
        c.commit();c.close()
        with self.assertRaisesRegex(RuntimeError,'collision'):
            self.run_import(mode='apply')
        self.assertEqual(list(self.upload.iterdir()),[])

    def test_asset_collision_and_install_failure_roll_back(self):
        (self.upload/'muvi6838-4c38ce837339.jpg').write_bytes(b'operator upload')
        with self.assertRaisesRegex(RuntimeError,'asset collision'):
            self.run_import(mode='apply')
        (self.upload/'muvi6838-4c38ce837339.jpg').unlink()
        before=self.db.read_bytes()
        original=m.os.link
        calls=0
        def fail_second(*args,**kw):
            nonlocal calls
            calls+=1
            if calls==2: raise OSError('disk failure')
            return original(*args,**kw)
        with patch.object(m.os,'link',side_effect=fail_second):
            with self.assertRaisesRegex(OSError,'disk failure'):
                self.run_import(mode='apply')
        self.assertEqual(self.db.read_bytes(),before)
        self.assertEqual(list(self.upload.iterdir()),[])

    def test_invalid_actor_and_space_authority_abort(self):
        with self.assertRaisesRegex(RuntimeError,'platform admin'):
            self.run_import(mode='dry-run',actor_id='owner')
        c=sqlite3.connect(self.db)
        c.execute("INSERT INTO spaces VALUES('new','team','Research','','private','x','owner',1,NULL,1,'editor')");c.commit();c.close()
        with self.assertRaisesRegex(RuntimeError,'Space collision'):
            self.run_import(mode='apply')

    def test_historical_corrections_and_both_document_representations(self):
        self.run_import(mode='apply')
        c=sqlite3.connect(self.db)
        self.assertEqual(c.execute('SELECT status,valid_until FROM research_meeting_schedules WHERE id="meeting-tJzdiQSb"').fetchone(),('inactive','2026-09-17'))
        self.assertEqual(c.execute('SELECT status,valid_from,valid_until FROM research_meeting_schedules WHERE id="meeting-oXCtkSo-"').fetchone(),('active','2026-10-12','2026-10-12'))
        status,details=c.execute('SELECT status,details FROM research_projects').fetchone()
        self.assertEqual(status,'completed');self.assertNotIn('正在招聘',details)
        pages=c.execute('SELECT title,content,page_config,latest_rev_no FROM pages WHERE space_id="new"').fetchall()
        for title,content,config,revision in pages:
            self.assertEqual(revision,0)
            self.assertNotIn('page-course-',content+config)
            self.assertNotIn('http://localhost:',content+config)
            for sentence in ('教学例子只能帮助理解，不能替代实验。','教学示例不是论文实验数值。','编辑提供的教学例子，不是论文实验或导师承诺。'):
                self.assertNotIn(sentence,content+config)
            self.assertNotIn('researchManagedSections',config)
            if title=='黄翰': self.assertNotIn('开放项目',content+config)
            if title=='语音交互式智能病床':
                self.assertNotIn('muvsgifp-cec22c276391.pdf',content+config)
                self.assertIn('smart-bed-huang-han-source.docx',content)
                self.assertIn('不再显示为正在招募',content)
        c.close()

    def test_seed_catalog_identical_skip_and_collision(self):
        s=json.loads((PACKAGE/'snapshot.json').read_text())
        c=sqlite3.connect(self.db)
        for row in s['tables']['research_competition_catalog']:
            c.execute('INSERT INTO research_competition_catalog ('+','.join(row)+') VALUES ('+','.join('?' for _ in row)+')',tuple(row.values()))
        c.commit();c.close()
        report=self.run_import(mode='dry-run')
        self.assertEqual(report['skipped_rows'],120)
        self.assertEqual(report['inserted_rows'],356)
        c=sqlite3.connect(self.db);c.execute('UPDATE research_competition_catalog SET note="operator edit" WHERE id=1');c.commit();c.close()
        with self.assertRaisesRegex(RuntimeError,'collision'):
            self.run_import(mode='apply')

    def test_source_checksum_and_asset_hash_fail_closed(self):
        import shutil
        package=self.base/'package';shutil.copytree(PACKAGE,package)
        p=package/'snapshot.json';s=json.loads(p.read_text());s['tables']['pages'][0]['content']='tampered';p.write_text(json.dumps(s))
        with self.assertRaisesRegex(RuntimeError,'checksum'):
            self.run_import(mode='dry-run',package=package)
        shutil.copyfile(PACKAGE/'snapshot.json',p)
        (package/'assets'/'muvi6838-4c38ce837339.jpg').write_bytes(b'tampered')
        with self.assertRaisesRegex(RuntimeError,'asset.*hash'):
            self.run_import(mode='apply',package=package)
        self.assertEqual(list(self.upload.iterdir()),[])

    def test_asset_name_race_never_overwrites_competing_file(self):
        before=self.db.read_bytes()
        original=m.os.link
        raced=self.upload/'muvhr20m-16a1e890944e.png'
        def race(source,target,*args,**kw):
            if target==raced: raced.write_bytes(b'concurrent upload')
            return original(source,target,*args,**kw)
        with patch.object(m.os,'link',side_effect=race):
            with self.assertRaisesRegex(RuntimeError,'asset collision'):
                self.run_import(mode='apply')
        self.assertEqual(self.db.read_bytes(),before)
        self.assertEqual(raced.read_bytes(),b'concurrent upload')
        self.assertEqual(list(self.upload.iterdir()),[raced])

    def test_existing_row_trigger_mutation_is_detected_and_rolled_back(self):
        c=sqlite3.connect(self.db)
        c.executescript("CREATE TRIGGER alter_old AFTER INSERT ON research_professors BEGIN UPDATE military_fixture SET body='changed'; END;")
        c.close();before=self.db.read_bytes()
        with self.assertRaisesRegex(RuntimeError,'preservation failure'):
            self.run_import(mode='apply')
        self.assertEqual(self.db.read_bytes(),before)
        self.assertEqual(list(self.upload.iterdir()),[])

    def test_verify_missing_assets_and_rows_aborts_readonly(self):
        with self.assertRaisesRegex(RuntimeError,'verify missing asset'):
            self.run_import(mode='verify')
        self.run_import(mode='apply')
        c=sqlite3.connect(self.db);c.execute('DELETE FROM research_meeting_schedules WHERE id="meeting-oXCtkSo-"');c.commit();c.close()
        before=self.db.read_bytes()
        with self.assertRaisesRegex(RuntimeError,'verify missing row'):
            self.run_import(mode='verify')
        self.assertEqual(self.db.read_bytes(),before)

    def test_cli_rejects_relative_backup_absolute_report_alias_before_mutation(self):
        before = self.db.read_bytes()
        report_path = self.base / 'same-file.db'
        command = [sys.executable, str(SCRIPT), 'apply',
                   '--database', str(self.db), '--upload', str(self.upload),
                   '--package', str(PACKAGE), '--space-id', 'new',
                   '--owner-id', 'owner', '--actor-id', 'actor',
                   '--team-id', 'team', '--space-name', 'Research',
                   '--backup', report_path.name, '--report', str(report_path)]
        result = subprocess.run(command, cwd=self.base, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('--report must be a new independent file', result.stderr)
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(list(self.upload.iterdir()), [])
        self.assertFalse(report_path.exists())
        c = sqlite3.connect(self.db)
        self.assertEqual(c.execute("SELECT count(*) FROM pages WHERE space_id='new'").fetchone()[0], 0)
        c.close()

    def test_cli_report_io_failure_says_import_committed_and_prints_recovery_report(self):
        report_path = self.base / 'apply-report.json'
        argv = [str(SCRIPT), 'apply', '--database', str(self.db),
                '--upload', str(self.upload), '--package', str(PACKAGE),
                '--space-id', 'new', '--owner-id', 'owner', '--actor-id', 'actor',
                '--team-id', 'team', '--space-name', 'Research',
                '--backup', str(self.options['backup']), '--report', str(report_path)]
        output, error = io.StringIO(), io.StringIO()
        with patch.object(sys, 'argv', argv), patch.object(m.os, 'fdopen', side_effect=OSError('simulated report I/O failure')):
            with redirect_stdout(output), redirect_stderr(error):
                with self.assertRaises(SystemExit) as exit_status:
                    m.main()
        self.assertEqual(exit_status.exception.code, 1)
        self.assertIn('import committed', error.getvalue())
        self.assertIn('report write failed', error.getvalue())
        self.assertIn('verify', error.getvalue())
        self.assertEqual(json.loads(output.getvalue())['inserted_rows'], 476)
        self.assertEqual(self.run_import(mode='verify')['skipped_rows'], 476)
        self.assertTrue(self.options['backup'].is_file())

    def test_misleading_provenance_checksum_is_rejected(self):
        import shutil
        package=self.base/'package';shutil.copytree(PACKAGE,package)
        path=package/'provenance.json';provenance=json.loads(path.read_text())
        provenance['snapshotSHA256']='0'*64;path.write_text(json.dumps(provenance))
        with self.assertRaisesRegex(RuntimeError,'provenance'):
            self.run_import(mode='dry-run',package=package)


if __name__=='__main__': unittest.main()

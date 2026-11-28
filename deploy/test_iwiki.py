import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('pipeline', Path(__file__).with_name('iwiki.py'))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.root = root
        self.releases = root / 'releases'
        self.releases.mkdir()
        for key, value in {'ROOT':root, 'RELEASES':self.releases, 'TEST_DIR':root/'test'}.items():
            mock = patch.object(p, key, value)
            mock.start()
            self.addCleanup(mock.stop)

    def release(self, name, commit='a'*40):
        target = self.releases/name
        for name in ('api/dist/index.js','api/package.json','api/Dockerfile','web/html/index.html'):
            path = target/name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('artifact')
        (target/'META').write_text(f'release={target.name}\ncommit={commit}\n')
        return target

    def test_release_requires_provenance_not_just_four_files(self):
        target = self.release('20260101-a')
        (target/'META').unlink()
        with self.assertRaises(p.IWikiError): p.verify_release(target.name)

    def test_second_release_process_cannot_take_the_lock(self):
        with p.release_lock():
            with self.assertRaisesRegex(p.IWikiError,'正在执行'):
                with p.release_lock():self.fail('second publisher entered')
        with p.release_lock():pass

    def test_manifest_detects_changed_and_extra_artifacts(self):
        target = self.release('20260101-a')
        p.seal_release(target.name)
        p.verify_release(target.name)
        original = (target/'web/html/index.html').read_text()
        (target/'web/html/index.html').write_text('changed')
        with self.assertRaises(p.IWikiError): p.verify_release(target.name)
        (target/'web/html/index.html').write_text(original)
        (target/'api/dist/extra.js').write_text('unrecorded')
        with self.assertRaises(p.IWikiError): p.verify_release(target.name)

    def test_missing_artifact_is_rejected_before_deployment(self):
        target=self.release('20260101-a')
        (target/'api/dist/index.js').unlink()
        with self.assertRaises(p.IWikiError): p.verify_release(target.name)

    def test_manifest_cannot_hide_an_extra_file(self):
        target=self.release('20260101-a')
        p.seal_release(target.name)
        (target/'web/html/untracked.js').write_text('new')
        with self.assertRaises(p.IWikiError): p.verify_release(target.name)

    def test_manifest_refuses_symlinked_artifacts(self):
        target=self.release('20260101-a')
        outside=self.root/'outside'; outside.write_text('private')
        (target/'api/secret').symlink_to(outside)
        with self.assertRaises(p.IWikiError): p.seal_release(target.name)

    def test_legacy_package_also_rejects_external_symlinks(self):
        target=self.release('20260101-a')
        outside=self.root/'outside';outside.write_text('external')
        artifact=target/'api/dist/index.js';artifact.unlink();artifact.symlink_to(outside)
        with self.assertRaises(p.IWikiError):p.verify_release(target.name)

    def test_special_files_are_not_ignored_by_manifest(self):
        import os
        target=self.release('20260101-a')
        os.mkfifo(target/'api/fifo')
        with self.assertRaises(p.IWikiError):p.seal_release(target.name)

    def test_release_name_cannot_escape_release_directory(self):
        with self.assertRaises(p.IWikiError): p.verify_release('../outside')

    def test_preflight_error_preserves_live_files_and_skips_backup(self):
        target = self.release('20260101-a')
        p.seal_release(target.name)
        self.root.joinpath('test').mkdir()
        self.root.joinpath('test/.deployed-release').write_text(target.name)

        for deploy in (p.cmd_test, p.cmd_prod):
            for check in ('guard_port_binding', 'ensure_cert'):
                with self.subTest(deploy=deploy.__name__, check=check):
                    with (
                        patch.object(p, 'check_deps'),
                        patch.object(p, 'require_pushed_commit'),
                        patch.object(p, 'run_ok', return_value=True),
                        patch.object(p, 'guard_port_binding'),
                        patch.object(p, 'ensure_cert'),
                        patch.object(p, check, side_effect=p.IWikiError('preflight failed')),
                        patch.object(p, 'sync_api') as sync_api,
                        patch.object(p, 'sync_web') as sync_web,
                        patch.object(p, 'backup_prod', return_value=self.root) as backup_prod,
                    ):
                        with self.assertRaisesRegex(p.IWikiError, 'preflight failed'):
                            deploy(target.name)
                    sync_api.assert_not_called()
                    sync_web.assert_not_called()
                    backup_prod.assert_not_called()

    def test_effective_compose_binding_accepts_normalized_loopback(self):
        compose = self.root / 'docker-compose.yml'
        compose.write_text('services:\n  api:\n    ports: [127.0.0.1:3011:3001]\n')
        port = {'host_ip': '127.0.0.1', 'published': '3011', 'target': 3001, 'protocol': 'tcp'}
        response = subprocess.CompletedProcess(
            [], 0, json.dumps({'services': {'api': {'ports': [port]}}}), ''
        )
        with patch.object(p, 'run', return_value=response) as run:
            p.guard_port_binding(compose, 3011)
            p.compose_up(compose.parent)

        compose_command = ['docker', 'compose', '-f', compose.name]
        self.assertEqual(
            [(entry.args[0], entry.kwargs['cwd']) for entry in run.call_args_list],
            [
                (compose_command + ['config', '--format', 'json'], compose.parent),
                (compose_command + ['build'], compose.parent),
                (compose_command + ['up', '-d'], compose.parent),
            ],
        )

    def test_effective_compose_binding_rejects_public_ports(self):
        compose = self.root / 'docker-compose.yml'
        compose.write_text('    # Previous mapping: "127.0.0.1:3011:3001"\n')
        local = {'host_ip': '127.0.0.1', 'published': '3011', 'target': 3001, 'protocol': 'tcp'}
        public = {'published': '3011', 'target': 3001, 'protocol': 'tcp'}
        for ports in ([public], [local, public], []):
            with self.subTest(ports=ports):
                response = subprocess.CompletedProcess(
                    [], 0, json.dumps({'services': {'api': {'ports': ports}}}), ''
                )
                with patch.object(p, 'run', return_value=response):
                    with self.assertRaises(p.IWikiError):
                        p.guard_port_binding(compose, 3011)

    def test_normal_deployment_rejects_unsealed_legacy_package(self):
        target=self.release('20260101-a')
        with patch.object(p,'check_deps'),patch.object(p,'sync_api') as sync:
            with self.assertRaises(p.IWikiError):p.cmd_test(target.name)
            with self.assertRaises(p.IWikiError):p.cmd_prod(target.name)
        sync.assert_not_called()

    def test_production_rejects_unmerged_branch_before_backup(self):
        target=self.release('20260101-a');p.seal_release(target.name)
        with patch.object(p,'check_deps'),patch.object(p,'require_pushed_commit'),patch.object(p,'run_ok',return_value=False),patch.object(p,'backup_prod') as backup:
            with self.assertRaisesRegex(p.IWikiError,'PR'):p.cmd_prod(target.name)
        backup.assert_not_called()

    def test_skip_test_guard_still_preserves_production_history(self):
        current=self.release('20260102-b','b'*40)
        target=self.release('20260103-c');p.seal_release(target.name)
        (self.root/'.deployed-release').write_text(current.name)
        with patch.object(p,'check_deps'),patch.object(p,'require_pushed_commit'),patch.object(p,'run_ok',side_effect=[True,False]),patch.object(p,'backup_prod') as backup:
            with self.assertRaisesRegex(p.IWikiError,'整合'):p.cmd_prod(target.name,skip_guard=True)
        backup.assert_not_called()

    def test_rollback_uses_real_previous_production_not_intermediate_test_build(self):
        older=self.release('20260101-a').name
        self.release('20260102-b')
        current=self.release('20260103-c').name
        (self.root/'deployment-history.jsonl').write_text(json.dumps({'release':current,'previous':older})+'\n')
        self.assertEqual(p.select_rollback_release(current),older)

    def test_redeploying_current_release_keeps_the_real_rollback_target(self):
        older=self.release('20260101-a').name
        current=self.release('20260103-c').name
        journal=[{'release':current,'previous':older},{'release':current,'previous':current}]
        (self.root/'deployment-history.jsonl').write_text(''.join(json.dumps(x)+'\n' for x in journal))
        self.assertEqual(p.select_rollback_release(current),older)

    def test_emergency_rollback_does_not_require_network(self):
        target=self.release('20260101-a')
        class Completed(Exception):pass
        with (
            patch.object(p, 'check_deps'),
            patch.object(p, 'run_ok', return_value=True),
            patch.object(p, 'require_pushed_commit', side_effect=p.IWikiError('offline')) as remote,
            patch.object(p, 'guard_port_binding'),
            patch.object(p, 'ensure_cert'),
            patch.object(p, 'backup_prod', side_effect=Completed),
        ):
            with self.assertRaises(Completed):
                p.cmd_prod(target.name, skip_guard=True, rollback=True)
        remote.assert_not_called()

    def test_rollback_skips_newer_and_incomplete_releases(self):
        older=self.release('20260101-a').name
        current=self.release('20260103-c').name
        self.release('20260104-d')
        (self.releases/'20260102-b').mkdir()
        (self.root/'.deployed-release').write_text(current)
        with patch.object(p,'check_deps'),patch.object(p,'cmd_prod') as deploy,patch.object(p.sys.stdin,'isatty',return_value=False):
            p.cmd_rollback()
        self.assertEqual(deploy.call_args.args[0],older)

    def test_pruning_keeps_active_releases_and_a_valid_rollback(self):
        older=self.release('20260101-a').name
        current=self.release('20260102-b').name
        test=self.release('20260103-c').name
        for i in range(4,12):self.release(f'202601{i:02}-d')
        (self.root/'.deployed-release').write_text(current)
        (self.root/'test').mkdir()
        (self.root/'test/.deployed-release').write_text(test)
        p.prune_releases()
        for name in (older,current,test):self.assertTrue((self.releases/name).is_dir(),name)

    def test_prod_backups_keep_only_the_latest_two_versions(self):
        backups=self.root/'backups';backups.mkdir()
        for name in ('20260101-010000-prod-predeploy','20260102-010000-prod-predeploy','20260103-010000-prod-predeploy'):
            target=backups/name;target.mkdir();(target/'iwiki.db').write_text('snapshot')
        # 人工保留的其他快照不能被自动清理误删
        (backups/'manual-migration-snapshot').mkdir()
        with patch.object(p,'BACKUPS',backups):
            p.prune_backups()
        self.assertFalse((backups/'20260101-010000-prod-predeploy').exists())
        self.assertTrue((backups/'20260102-010000-prod-predeploy').is_dir())
        self.assertTrue((backups/'20260103-010000-prod-predeploy').is_dir())
        self.assertTrue((backups/'manual-migration-snapshot').is_dir())


class GitTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name); self.origin=self.root/'origin.git'; self.repo=self.root/'repo'
        self.git('init','--bare',self.origin,cwd=self.root)
        self.git('clone',self.origin,self.repo,cwd=self.root)
        self.git('config','user.name','Test Developer'); self.git('config','user.email','test@example.invalid')
        self.git('checkout','-b','master')
        (self.repo/'package-lock.json').write_text('{}')
        self.git('add','.'); self.git('commit','-m','baseline'); self.git('push','-u','origin','master')
        mock=patch.object(p,'REPO',self.repo); mock.start(); self.addCleanup(mock.stop)

    def git(self,*args,cwd=None):
        return subprocess.check_output(['git',*map(str,args)],cwd=cwd or self.repo,stderr=subprocess.DEVNULL,text=True).strip()

    def commit(self):
        (self.repo/'new').write_text('new');self.git('add','.');self.git('commit','-m','unpublished')

    def test_lockfile_changes_are_not_discarded_as_build_noise(self):
        (self.repo/'package-lock.json').write_text('{"changed":true}')
        p.clean_noise()
        self.assertTrue(p.dirty_paths())
        self.assertIn('changed',(self.repo/'package-lock.json').read_text())

    def test_default_pull_rejects_local_ahead_even_if_remote_has_no_new_commits(self):
        self.commit()
        with patch.object(p,'check_deps'),patch.object(p,'make_release') as build:
            with self.assertRaises(p.IWikiError):p.cmd_pull()
        build.assert_not_called()

    def test_branch_build_rejects_unpublished_local_branch(self):
        self.git('checkout','-b','private-feature'); self.commit()
        with patch.object(p,'check_deps'),patch.object(p,'make_release') as build:
            with self.assertRaises(p.IWikiError):p.cmd_pull_branch('private-feature')
        build.assert_not_called()

    def test_default_pull_rejects_non_master_checkout(self):
        self.git('checkout','-b','other')
        with patch.object(p,'check_deps'),patch.object(p,'make_release') as build:
            with self.assertRaises(p.IWikiError):p.cmd_pull()
        build.assert_not_called()

    def test_source_commit_must_exist_in_fresh_remote_refs(self):
        base=self.git('rev-parse','HEAD');p.require_pushed_commit(base)
        self.commit();new=self.git('rev-parse','HEAD')
        with self.assertRaises(p.IWikiError):p.require_pushed_commit(new)
        self.git('push','origin','HEAD:refs/heads/feature')
        p.require_pushed_commit(new)

    def test_release_cannot_drop_current_production_history(self):
        base=self.git('rev-parse','HEAD');self.commit();current=self.git('rev-parse','HEAD')
        with self.assertRaises(p.IWikiError):p.require_descendant(base,current)
        p.require_descendant(current,base)

    def test_branch_build_uses_worktree_and_preserves_dirty_checkout(self):
        self.git('checkout','-b','feature')
        (self.repo/'feature.txt').write_text('feature')
        self.git('add','.');self.git('commit','-m','feature');self.git('push','-u','origin','feature')
        self.git('checkout','master')
        original_head=self.git('rev-parse','HEAD')
        (self.repo/'dirty.txt').write_text('keep me')
        with patch.object(p,'ROOT',self.root),patch.object(p,'check_deps'),patch.object(p,'make_release',return_value='release') as build:
            self.assertEqual(p.cmd_pull_branch('feature'),'release')
        build_repo=build.call_args.kwargs['repo']
        self.assertNotEqual(build_repo,self.repo)
        self.assertFalse(build_repo.exists())
        self.assertEqual(self.git('rev-parse','HEAD'),original_head)
        self.assertEqual((self.repo/'dirty.txt').read_text(),'keep me')
        self.assertNotIn(str(build_repo),self.git('worktree','list','--porcelain'))

    def test_build_stops_if_checkout_changes_during_pack(self):
        def command(args, **kwargs):
            if args[:3]==['npm','run','pack:prod']:self.commit()
            return subprocess.CompletedProcess(args,0)
        with patch.object(p,'ROOT',self.root),patch.object(p,'RELEASES',self.root/'releases'),patch.object(p,'require_pushed_commit'),patch.object(p,'dirty_paths',return_value=[]),patch.object(p,'run',side_effect=command):
            with self.assertRaisesRegex(p.IWikiError,'构建期间'):
                p.make_release('master')


if __name__=='__main__':unittest.main()

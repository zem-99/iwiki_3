import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest

spec=importlib.util.spec_from_file_location('workflow',Path(__file__).with_name('git_workflow.py'))
w=importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.repo=Path(self.temp.name)
        self.git('init');self.git('config','user.name','Local Developer');self.git('config','user.email','local@example.invalid')
        (self.repo/'data').write_text('baseline')
        self.git('add','.');self.git('commit','-m','baseline')
        self.base=self.git('rev-parse','HEAD')
        (self.repo/'data').write_text('next')
        self.git('add','.');self.git('commit','-m','next')
        self.head=self.git('rev-parse','HEAD')

    def git(self,*args):
        return subprocess.check_output(['git',*args],cwd=self.repo,text=True,stderr=subprocess.DEVNULL).strip()

    def update(self,ref='refs/heads/feature',old=None,new=None):
        return f'{ref} {new or self.head} {ref} {old or self.base}\n'

    def test_setup_preserves_developers_own_identity(self):
        w.configure(self.repo)
        self.assertEqual(self.git('config','user.name'),'Local Developer')
        self.assertEqual(self.git('config','user.email'),'local@example.invalid')
        self.assertEqual(self.git('config','pull.ff'),'only')
        self.assertEqual(self.git('config','user.useConfigOnly'),'true')
        self.assertEqual(self.git('config','core.hooksPath'),'.githooks')

    def test_direct_master_push_is_rejected(self):
        with self.assertRaisesRegex(w.WorkflowError,'PR'):w.check_push(self.repo,self.update('refs/heads/master'))

    def test_master_delete_is_rejected(self):
        with self.assertRaises(w.WorkflowError):w.check_push(self.repo,self.update('refs/heads/master',new='0'*40))

    def test_force_push_is_rejected(self):
        with self.assertRaisesRegex(w.WorkflowError,'强推'):w.check_push(self.repo,self.update(old=self.head,new=self.base))

    def test_fast_forward_feature_push_is_allowed(self):
        w.check_push(self.repo,self.update())

    def test_new_feature_branch_is_allowed(self):
        w.check_push(self.repo,self.update(old='0'*40))

    def test_release_tag_cannot_be_moved_or_deleted(self):
        for value in (self.head,'0'*40):
            with self.subTest(value=value),self.assertRaises(w.WorkflowError):
                w.check_push(self.repo,self.update('refs/tags/iwiki/prod/20260101',new=value))

    def test_new_release_tag_is_allowed(self):
        w.check_push(self.repo,self.update('refs/tags/iwiki/prod/20260101',old='0'*40))

    def test_unknown_remote_history_fails_closed(self):
        with self.assertRaisesRegex(w.WorkflowError,'fetch'):w.check_push(self.repo,self.update(old='1'*40))

    def test_setup_refuses_to_replace_an_existing_custom_hook_directory(self):
        self.git('config','core.hooksPath','custom-hooks')
        with self.assertRaises(w.WorkflowError):w.configure(self.repo)
        self.assertEqual(self.git('config','core.hooksPath'),'custom-hooks')

if __name__=='__main__':unittest.main()

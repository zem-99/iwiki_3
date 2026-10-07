import importlib.util
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

spec = importlib.util.spec_from_file_location('prepare', Path(__file__).with_name('prepare-materials.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class MaterialIntakeTests(unittest.TestCase):
    def test_public_questions_are_deduplicated_and_identifiers_removed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            public = dict(id='q1', status='visible', question='怎样选课？', answer='查看培养方案。',
                          student_id='12345678', nickname='student', category='学业发展',
                          sub_category='选课', created_at='2026-04-21 03:00:00+00')
            (root/'qa_records_public_rows.json').write_text(json.dumps([public, dict(public, id='q2', status='hidden')]))
            (root/'qa_records_public_rows (1).json').write_text(json.dumps([public]))
            rows = module.load_questions(root)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]['question'], '怎样选课？')
            self.assertNotIn('student_id', rows[0])
            self.assertNotIn('nickname', rows[0])

    def test_archive_exposes_documents_and_source_without_installers_or_duplicates(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)/'input'; root.mkdir()
            course = root/'大二上加上大二下的科技论文'; course.mkdir()
            with zipfile.ZipFile(course/'计组.zip', 'w') as archive:
                archive.writestr('理论课课件/第一讲.pdf', b'%PDF sample')
                archive.writestr('重复/第一讲.pdf', b'%PDF sample')
                archive.writestr('实验/实验.circ', b'<circuit/>')
                archive.writestr('环境/jdk.exe', b'installer')
                archive.writestr('cache/a.idx', b'cache')
            result = module.prepare(root, Path(directory)/'output')
            resources = result['resources']
            self.assertEqual(len(resources), 2)
            self.assertEqual({r['course'] for r in resources}, {'计算机组成原理'})
            self.assertEqual({r['grade'] for r in resources}, {'大二'})
            self.assertEqual(sorted(r['extension'] for r in resources), ['.pdf', '.zip'])
            for item in resources:
                self.assertTrue((Path(directory)/'output'/item['file']).is_file())

    def test_archive_path_traversal_is_rejected_without_writing_outside_staging(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)/'input'; root.mkdir()
            course = root/'大二上加上大二下的科技论文'; course.mkdir()
            with zipfile.ZipFile(course/'计组.zip', 'w') as archive:
                archive.writestr('../outside.pdf', b'%PDF sample')
            with self.assertRaises(ValueError):
                module.prepare(root, Path(directory)/'output')
            self.assertFalse((Path(directory)/'outside.pdf').exists())

if __name__ == '__main__':
    unittest.main()

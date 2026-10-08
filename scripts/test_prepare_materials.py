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

    def test_updated_tree_groups_learning_sources_and_omits_old_processing_backups(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)/'input'; root.mkdir()
            base = root/'大一下资料'
            sources = {
                '物理备考/医物ppt/第一讲.pdf': b'%PDF Physics',
                '高数下备考/2026高数下复习总纲.md': '# 高数复习'.encode(),
                '程序设计Ⅱ CPP/自学资料/练习/example.cpp': b'int main() {return 0;}',
                '程序设计Ⅱ CPP/自学资料/练习/example.exe': b'installer',
                '程序设计Ⅱ CPP/自学资料/CPP网课字幕/provider/raw.srt': b'1\n00:00:00 --> 00:00:01\nIntroduction',
                '程序设计Ⅱ CPP/自学资料/CPP网课字幕/provider/02_merged_course.md': b'# Full transcript',
                '概率论与数理统计/scripts/_旧整理结果备份_20260512/note.md': b'# Old backup',
            }
            for relative, content in sources.items():
                p = base/relative; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(content)
            result = module.prepare(root, Path(directory)/'output')
            resources = result['resources']
            self.assertEqual({r['course'] for r in resources}, {'大学物理', '高等数学（下）', '程序设计II（C++）'})
            self.assertEqual(len(resources), 5)
            self.assertFalse(any('Old backup' in (Path(directory)/'output'/r['file']).read_text(errors='replace') for r in resources if r['extension']=='.md'))
            bundled=[]
            for item in resources:
                if item['extension']=='.zip':
                    with zipfile.ZipFile(Path(directory)/'output'/item['file']) as package:
                        bundled.extend(package.namelist())
            self.assertTrue(any(name.endswith('example.cpp') for name in bundled))
            self.assertTrue(any(name.endswith('raw.srt') for name in bundled))
            self.assertFalse(any(name.endswith('.exe') for name in bundled))

    def test_new_exam_papers_and_notes_are_classified_by_their_actual_names(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)/'input'
            files = {
                '大一下资料/高数下备考/2019高数一下学期期末及答案.pdf': b'%PDF Exam',
                '大一下资料/高数下备考/25年春高数一B卷答案.pdf': b'%PDF 2025 Exam',
                '大一下资料/程序设计Ⅱ CPP/程序设计II-期中复习资料/期中复习提纲.md': b'# Review notes',
                '大一下资料/物理备考/医物ppt/01静电场.pdf': b'%PDF Lecture',
            }
            for relative, data in files.items():
                p=root/relative; p.parent.mkdir(parents=True,exist_ok=True); p.write_bytes(data)
            resources=module.prepare(root,Path(directory)/'output')['resources']
            kinds={r['title']:r['kind'] for r in resources}
            self.assertEqual(kinds['2019高数一下学期期末及答案'],'真题')
            self.assertEqual(kinds['期中复习提纲'],'其他')
            self.assertEqual(kinds['01静电场'],'课件')
            self.assertEqual(next(r['year'] for r in resources if r['title']=='25年春高数一B卷答案'),2025)

    def test_incremental_manifest_does_not_duplicate_existing_content_or_questions(self):
        previous = {'version':1, 'resources':[{'course':'大学物理','sha256':'same','note':'old path'}],
                    'questions':[{'id':'q1','question':'问题','answer':'原回答'}]}
        current = {'version':1, 'resources':[{'course':'大学物理','sha256':'same','note':'new path'},
                    {'course':'大学物理','sha256':'new','note':'new version'}],
                    'questions':[{'id':'q1','question':'问题','answer':'原回答'}, {'id':'q2','question':'新问题','answer':'新回答'}]}
        result = module.incremental_manifest(current, previous)
        self.assertEqual([r['sha256'] for r in result['resources']], ['new'])
        self.assertEqual([q['id'] for q in result['questions']], ['q2'])
        self.assertEqual(result['incremental']['resourcesSkipped'], 1)
        self.assertEqual(result['incremental']['questionsSkipped'], 1)
        changed = dict(current, questions=[{'id':'q1','question':'问题','answer':'修改的回答'}])
        with self.assertRaises(ValueError):
            module.incremental_manifest(changed, previous)

if __name__ == '__main__':
    unittest.main()

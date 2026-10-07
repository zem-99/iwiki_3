"""Prepare user-supplied teaching materials. Originals are read only; no archive code runs."""
import argparse
import csv
import hashlib
import io
import json
import mimetypes
import os
import re
import subprocess
import tempfile
from datetime import datetime
import zipfile
from pathlib import Path, PurePosixPath

DOCUMENTS = {'.pdf', '.pptx', '.ppt', '.docx', '.doc', '.png', '.jpg', '.jpeg', '.txt', '.md'}
SOURCE = {'.c', '.cpp', '.h', '.hpp', '.py', '.ipynb', '.csv', '.sql', '.ui', '.qrc', '.pro', '.circ', '.hex', '.dat'}
COURSES = {'C语言': 'C语言程序设计', '习概': '习近平新时代中国特色社会主义思想概论',
           '近代史纲要': '中国近现代史纲要', '思政备考': '思想道德与法治', '计组': '计算机组成原理',
           'JAVA': 'Java程序设计', '初级实训': '软件工程初级实训', '人工智能课程': '人工智能',
           '人工智能3': '人工智能（三）', '编译原理理论': '编译原理', '数据库': '数据库系统原理'}
COURSES['医用物理学'] = '大学物理'
KNOWN_TEACHERS = {'Java程序设计': '王乐球', '软件工程初级实训': '王乐球',
                  '数据库系统原理': '李涛涛、江山（课程负责人）'}
MAX_FILE = 50 * 1024 * 1024

def load_questions(root):
    records = {}
    inputs = []
    for file in sorted(root.glob('qa_records_public_rows*.json')):
        inputs += json.loads(file.read_text(encoding='utf-8-sig'))
    for file in sorted(root.glob('qa_records_public_rows*.csv')):
        inputs += list(csv.DictReader(file.open(encoding='utf-8-sig')))
    # Hidden wins even if another export still has an older visible row.
    hidden = {row['id'] for row in inputs if row.get('status') != 'visible'}
    fields = ('id', 'category', 'sub_category', 'question', 'answer', 'created_at')
    for row in inputs:
        if row.get('status') != 'visible' or row['id'] in hidden:
            continue
        clean = {field: str(row.get(field) or '').strip() for field in fields}
        clean['created_at'] = datetime.fromisoformat(clean['created_at'].replace('Z','+00:00')).isoformat()
        if not clean['id'] or not clean['question']:
            raise ValueError('Question identifier/content missing')
        if clean['id'] in records and records[clean['id']] != clean:
            raise ValueError('Conflicting question exports: ' + clean['id'])
        records[clean['id']] = clean
    return sorted(records.values(), key=lambda row: row['id'])

def checked_name(name):
    name = name.replace('\\', '/')
    path = PurePosixPath(name)
    if path.is_absolute() or '..' in path.parts or '\x00' in name or re.match(r'^[A-Za-z]:', name):
        raise ValueError('Unsafe archive path: ' + name)
    return name

def decoded_name(info):
    if info.flag_bits & 0x800:
        return checked_name(info.filename)
    try:
        return checked_name(info.filename.encode('cp437').decode('gb18030'))
    except (UnicodeError, ValueError):
        return checked_name(info.filename)

def location(relative):
    first, second = relative.parts[:2]
    grade = '大一' if first.startswith('大一') else '大二' if first.startswith('大二') else '大三'
    semester = '春' if '下' in first and not first.startswith('大二') else '秋'
    course = re.sub(r'\(\d+\)$', '', Path(second).stem)
    if course == '科技论文阅读与写作':
        semester = '春'
    return grade, semester, COURSES.get(course, course)

def natural(value):
    return [int(part) if part.isdigit() else part for part in re.split(r'(\d+)', str(value))]

def prepare(root, output):
    root, output = Path(root), Path(output)
    output.mkdir(parents=True, exist_ok=True)
    (output/'files').mkdir(exist_ok=True)
    resources, dedup, omitted = [], {}, []

    def add(data, name, context, origin):
        extension = Path(name).suffix.lower()
        if not data:
            omitted.append({'source': origin, 'reason': 'empty'}); return
        if len(data) > MAX_FILE:
            if extension != '.pdf':
                raise ValueError('Oversized material: ' + origin)
            from pypdf import PdfReader, PdfWriter
            reader = PdfReader(io.BytesIO(data))
            def part(start, end):
                writer = PdfWriter()
                for page in reader.pages[start:end]: writer.add_page(page)
                buffer = io.BytesIO(); writer.write(buffer); contents = buffer.getvalue()
                if len(contents) > MAX_FILE:
                    if end-start <= 1: raise ValueError('Single oversized PDF page: '+origin)
                    middle = (start+end)//2; part(start, middle); part(middle, end); return
                add(contents, f'{Path(name).stem}_第{start+1}-{end}页.pdf', context, origin+f'（原第{start+1}-{end}页）')
            part(0, len(reader.pages)); return
        grade, semester, course = context
        digest = hashlib.sha256(data).hexdigest()
        key = (course, digest)
        if key in dedup:
            dedup[key]['sources'].append(origin); return
        filename = digest+extension
        (output/'files'/filename).write_bytes(data)
        title = Path(name).stem.strip()
        cover = ''
        if extension == '.pptx':
            import xml.etree.ElementTree as ET
            with zipfile.ZipFile(io.BytesIO(data)) as slides:
                if 'ppt/slides/slide1.xml' in slides.namelist():
                    xml = ET.fromstring(slides.read('ppt/slides/slide1.xml'))
                    cover = ' '.join(node.text for node in xml.iter() if node.tag.endswith('}t') and node.text)
        year_match = re.search(r'(?<!\d)(20\d\d)(?!\d)', name) or re.search(r'(20\d\d)\s*年', cover)
        year = int(year_match[1]) if year_match else 2026
        kind = '真题' if re.search('真题|考试题', origin) else '课件' if re.search(r'课件|理论课/|第.讲|第\d+讲|chapter|lecture|Course-\d|New 第|第.周实验|算法分析|编译原理|医用物理学', origin, re.I) else '其他'
        note = '来源：'+origin
        if not year_match: note += '\n原资料未标注年份，2026 为本次收录年份。'
        item = dict(file='files/'+filename, sha256=digest, extension=extension, originalName=Path(name).name,
                    mime=mimetypes.guess_type(name)[0] or 'application/octet-stream', title=title,
                    grade=grade, semester=semester, course=course, year=year, kind=kind, note=note,
                    sources=[origin], sizeBytes=len(data))
        if course in KNOWN_TEACHERS and kind == '课件': item['teacherName'] = KNOWN_TEACHERS[course]
        dedup[key] = item; resources.append(item)

    def archive(data, context, origin, depth=0):
        if depth > 4: raise ValueError('Archive nesting too deep: '+origin)
        source_files = []
        with zipfile.ZipFile(io.BytesIO(data)) as opened:
            infos = opened.infolist()
            if sum(info.file_size for info in infos) > 2*1024**3: raise ValueError('Archive expanded size too large')
            for info in infos:
                name = decoded_name(info)
                if info.is_dir() or '__MACOSX' in name or any(part.startswith('.') for part in PurePosixPath(name).parts): continue
                if info.external_attr >> 16 & 0o170000 == 0o120000: raise ValueError('Archive symlink: '+name)
                extension = Path(name).suffix.lower()
                if extension in DOCUMENTS:
                    content = opened.read(info)
                    if extension == '.txt' and ('没有第' in name or Path(name).name in {'111没有第11章.txt'}):
                        omitted.append({'source': origin+'/'+name, 'reason': 'missing-chapter marker'}); continue
                    add(content, name, context, origin+'/'+name)
                elif extension in SOURCE:
                    source_files.append((name, opened.read(info)))
                elif extension == '.zip' and not re.search('Navicat|安装|环境', name, re.I):
                    archive(opened.read(info), context, origin+'/'+name, depth+1)
                elif extension == '.rar' and '实验' in name:
                    # Keep complete laboratory packages downloadable; no installer is run.
                    add(opened.read(info), name, context, origin+'/'+name)
                else:
                    omitted.append({'source': origin+'/'+name, 'reason': 'runtime/install/cache or unrelated format'})
        if source_files:
            buffer = io.BytesIO()
            with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as bundle:
                for name, contents in sorted(source_files):
                    info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)); info.compress_type = zipfile.ZIP_DEFLATED
                    bundle.writestr(info, contents)
            add(buffer.getvalue(), Path(origin).stem+'_实验与示例源码.zip', context, origin+'（源码包）')

    for file in sorted(root.rglob('*'), key=natural):
        if not file.is_file() or file.name.startswith('.') or len(file.relative_to(root).parts) < 2: continue
        if file.is_symlink(): raise ValueError('Source symlink: '+str(file))
        relative = file.relative_to(root); context = location(relative); extension = file.suffix.lower()
        if extension in DOCUMENTS: add(file.read_bytes(), file.name, context, str(relative))
        elif extension == '.zip': archive(file.read_bytes(), context, str(relative))
        elif extension == '.rar':
            with tempfile.TemporaryDirectory() as directory:
                environment = dict(os.environ, LC_ALL='en_US.UTF-8')
                listing = subprocess.check_output(['bsdtar','-tf',str(file)], env=environment, text=True)
                for name in listing.splitlines(): checked_name(name)
                subprocess.run(['bsdtar','-xf',str(file),'-C',directory], env=environment, check=True, capture_output=True)
                for entry in sorted(Path(directory).rglob('*'), key=natural):
                    if entry.is_symlink(): raise ValueError('RAR symlink')
                    if entry.is_file() and entry.suffix.lower() in DOCUMENTS:
                        add(entry.read_bytes(), entry.name, context, str(relative)+'/'+str(entry.relative_to(directory)))
    resources.sort(key=lambda row: (row['grade'], row['course'], natural(row['title'])))
    counts = {}
    for row in resources:
        key = row['course']; counts[key] = counts.get(key, 0)+1; row['sequence'] = counts[key] if row['kind']=='课件' else None
    manifest = {'version': 1, 'resources': resources, 'questions': load_questions(root), 'omitted': omitted}
    (output/'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    return manifest

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path); parser.add_argument('output', type=Path)
    args = parser.parse_args(); result = prepare(args.source, args.output)
    print(json.dumps({'resources': len(result['resources']), 'questions': len(result['questions']),
                      'courses': len({r['course'] for r in result['resources']}), 'omitted': len(result['omitted'])}, ensure_ascii=False))

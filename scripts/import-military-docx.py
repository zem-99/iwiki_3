"""Import an answer-bearing military question DOCX without executing its content.

Usage: python scripts/import-military-docx.py INPUT.docx OUTPUT.json
The original numbering and answer keys are preserved, including numbering gaps.
"""
import hashlib
import json
import re
import sys
import unicodedata
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

NS = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
TOPICS = ['中国国防', '战略环境（一）', '战略环境（二）', '军事技术（一）',
          '军事技术（二）', '军事思想（一）', '军事思想（二）', '信息化战争']


def text_of(paragraph):
    return ''.join((el.text or '') if el.tag == NS + 't' else '\n' if el.tag == NS + 'br'
                   else '\t' if el.tag == NS + 'tab' else '' for el in paragraph.iter())


def import_docx(path):
    with zipfile.ZipFile(path) as archive:
        root = ET.fromstring(archive.read('word/document.xml'))
    blocks, questions, groups = [], [], []
    part, kind, pending = 0, '', None
    for paragraph in root.findall('.//' + NS + 'body/' + NS + 'p'):
        text = unicodedata.normalize('NFKC', text_of(paragraph)).strip()
        if not text:
            continue
        heading = re.fullmatch(r'[一二三]、(单选题|多选题|判断题)', text)
        if heading:
            if pending:
                blocks.append(pending)
                pending = None
            kind = {'单选题': 'single', '多选题': 'multi', '判断题': 'judge'}[heading[1]]
            if kind == 'single':
                part += 1
            continue
        if re.fullmatch(r'《.+》章节', text):
            if pending:
                blocks.append(pending)
                pending = None
            continue
        # Some judgment questions share one paragraph. Split only after a complete
        # answer key; a stray "12、" inside question 11 is source text, not a question.
        text = re.sub(r'(\((?:对|错|√|×|╳|X|x)\))\s*(?=\d+\s*[、.])', r'\1\n', text)
        for line in text.splitlines():
            start = re.match(r'^(\d+)\s*[、.]\s*(.*)', line)
            if start:
                if pending:
                    blocks.append(pending)
                pending = {'part': part, 'type': kind, 'number': int(start[1]), 'lines': [start[2]]}
            elif pending:
                pending['lines'].append(line)
            else:
                raise ValueError(f'Unrecognized text: {line}')
    if pending:
        blocks.append(pending)

    for block in blocks:
        body = '\n'.join(block['lines'])
        kind = block['type']
        if kind == 'judge':
            key = re.search(r'\(\s*(对|错|√|×|╳|X|x)\s*\)\s*$', body) or re.search(r'(对|错|√|×|╳|X|x)\s*$', body)
            if not key:
                raise ValueError(f'Unrecognized judgment answer: {body}')
            stem = body[:key.start()]
            options, answer = ['正确', '错误'], ['A' if key[1] in ('对', '√') else 'B']
        else:
            first = re.search(r'A\s*[、.:]|(?<=\n)A(?=[\u3400-\u9fff0-9])', body)
            if not first:
                raise ValueError(f'Missing options: {body}')
            stem, option_text = body[:first.start()].strip(), body[first.start():]
            key = re.search(r'\(\s*([A-G](?:\s*[A-G、,]\s*)*)\s*\)', stem)
            if not key:
                key = re.search(r'([A-G](?:\s*[A-G、,]\s*)*)\s*$', stem)
            if not key:
                raise ValueError(f'Missing answer key: {body}')
            answer = re.findall('[A-G]', key[1])
            stem = stem[:key.start()] + ('（　）' if key[0].startswith('(') else '') + stem[key.end():]
            # Read sequential labels to avoid treating capital letters in terms as options.
            markers = []
            search_from = 0
            for label in 'ABCDEFG':
                rest = option_text[search_from:]
                match = re.search(label + r'\s*[、.:]', rest) or re.search(label + r'(?=[\u3400-\u9fff0-9])', rest)
                if not match:
                    break
                begin, end = search_from + match.start(), search_from + match.end()
                markers.append((begin, end))
                search_from = end
            options = [option_text[end:markers[i+1][0] if i+1 < len(markers) else len(option_text)].strip()
                       for i, (_, end) in enumerate(markers)]
            if len(options) < 2 or not all(options) or not all(ord(a)-65 < len(options) for a in answer):
                raise ValueError(f'Invalid options/answer: {body} -> {options} {answer}')
            if kind == 'single' and len(answer) != 1:
                raise ValueError(f'Invalid single answer: {body}')
        stem = re.sub(r'[ \t]{3,}', ' ______ ', stem).strip()
        questions.append({
            'id': f'docx-latest-{block["part"]}-{kind}-{block["number"]}',
            'groupId': f'docx-latest-{block["part"]}', 'type': kind, 'number': block['number'],
            'stem': stem, 'options': options, 'answer': answer, 'explanation': None,
        })
    if len({q['id'] for q in questions}) != len(questions):
        raise ValueError('Duplicate question IDs')
    if part != len(TOPICS):
        raise ValueError(f'Expected {len(TOPICS)} sections, got {part}')
    for index, topic in enumerate(TOPICS, 1):
        group_id = f'docx-latest-{index}'
        groups.append({'id': group_id, 'title': topic, 'category': 'bank',
                       'count': sum(q['groupId'] == group_id for q in questions)})
    return {'source': {'author': path.name, 'url': '', 'importedOn': '2026-10-10',
                       'sha256': hashlib.sha256(path.read_bytes()).hexdigest()},
            'groups': groups, 'questions': questions}


if __name__ == '__main__':
    bank = import_docx(Path(sys.argv[1]))
    Path(sys.argv[2]).write_text(json.dumps(bank, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'questions': len(bank['questions']), 'groups': bank['groups'],
                      'types': {kind: sum(q['type'] == kind for q in bank['questions'])
                                for kind in ['single', 'multi', 'judge']}}, ensure_ascii=False))

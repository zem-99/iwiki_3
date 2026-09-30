# -*- coding: utf-8 -*-
"""零依赖生成 iwiki基建一轮交付文档.docx（仿补充需求说明书版式）。"""
import os, zipfile, datetime

OUT = r"D:\vscode\Program\iwiki\output\deliver-20260929\stage3\iwiki基建一轮交付文档.docx"
os.makedirs(os.path.dirname(OUT), exist_ok=True)

def esc(s):
    return (s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
            .replace('"', '&quot;'))

def run(text, bold=False, italic=False, size=None, color=None):
    rpr = ''
    if bold: rpr += '<w:b/>'
    if italic: rpr += '<w:i/>'
    if color: rpr += '<w:color w:val="%s"/>' % color
    if size: rpr += '<w:sz w:val="%d"/><w:szCs w:val="%d"/>' % (size, size)
    rpr = '<w:rPr>%s</w:rPr>' % rpr if rpr else ''
    return '<w:r>%s<w:t xml:space="preserve">%s</w:t></w:r>' % (rpr, esc(text))

def para(content, style=None, align=None, ind=None, before=0, after=120, line=312):
    ppr = ''
    if style: ppr += '<w:pStyle w:val="%s"/>' % style
    if align: ppr += '<w:jc w:val="%s"/>' % align
    if ind: ppr += '<w:ind w:left="%d"/>' % ind
    ppr += '<w:spacing w:before="%d" w:after="%d" w:line="%d" w:lineRule="auto"/>' % (before, after, line)
    ppr = '<w:pPr>%s</w:pPr>' % ppr if ppr else ''
    if isinstance(content, str): content = [content]
    return '<w:p>%s%s</w:p>' % (ppr, ''.join(content))

def h1(text):
    ppr = ('<w:pStyle w:val="Heading1"/>'
           '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="2563EB"/></w:pBdr>'
           '<w:spacing w:before="260" w:after="140" w:line="336" w:lineRule="auto"/>'
           '<w:jc w:val="left"/>')
    ppr = '<w:pPr>%s</w:pPr>' % ppr
    r = run(text, bold=True, size=34, color='1A2B4A')
    return '<w:p>%s%s</w:p>' % (ppr, r)

def h2(text):
    ppr = ('<w:pStyle w:val="Heading2"/>'
           '<w:spacing w:before="200" w:after="100" w:line="312" w:lineRule="auto"/>')
    ppr = '<w:pPr>%s</w:pPr>' % ppr
    r = run(text, bold=True, size=28, color='2563EB')
    return '<w:p>%s%s</w:p>' % (ppr, r)

def h3(text):
    ppr = ('<w:pStyle w:val="Heading3"/>'
           '<w:spacing w:before="160" w:after="80" w:line="300" w:lineRule="auto"/>')
    ppr = '<w:pPr>%s</w:pPr>' % ppr
    r = run(text, bold=True, size=23, color='1A1A1A')
    return '<w:p>%s%s</w:p>' % (ppr, r)

def bullet(text, level=0):
    size = 21
    indent = 360 + level * 360
    prefix = '• ' if level == 0 else '– '
    r = run(prefix + text, size=size)
    ppr = ('<w:ind w:left="%d" w:hanging="%d"/>'
           '<w:spacing w:before="20" w:after="40" w:line="300" w:lineRule="auto"/>' % (indent, 240))
    ppr = '<w:pPr>%s</w:pPr>' % ppr
    return '<w:p>%s%s</w:p>' % (ppr, r)

def cell(text, width, fill=None, bold=False, align=None):
    tcpr = '<w:tcW w:w="%d" w:type="dxa"/>' % width
    if fill: tcpr += '<w:shd w:val="clear" w:color="auto" w:fill="%s"/>' % fill
    tcpr += '<w:vAlign w:val="center"/>'
    ppr = '<w:jc w:val="%s"/>' % align if align else ''
    ppr = '<w:pPr>%s</w:pPr>' % ppr if ppr else ''
    r = run(text, bold=bold, size=20, color='1A2B4A' if (bold and fill) else '2B2B2B')
    return '<w:tc><w:tcPr>%s</w:tcPr><w:p>%s%s</w:p></w:tc>' % (tcpr, ppr, r)

def cover_table(rows, wl=2400, wv=7600):
    grid = '<w:gridCol w:w="%d"/><w:gridCol w:w="%d"/>' % (wl, wv)
    borders = ''.join(
        '<w:%s w:val="single" w:sz="4" w:space="0" w:color="B9C4D6"/>' % e
        for e in ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'])
    trs = ''
    for label, val in rows:
        trs += '<w:tr>%s%s</w:tr>' % (cell(label, wl, fill='EEF3FB', bold=True), cell(val, wv))
    tblpr = ('<w:tblPr><w:tblW w:w="0" w:type="auto"/>'
             '<w:tblBorders>%s</w:tblBorders><w:tblLook w:val="04A0"/></w:tblPr>' % borders)
    return '<w:tbl>%s<w:tblGrid>%s</w:tblGrid>%s</w:tbl>' % (tblpr, grid, trs)

# ---------------- 组装正文 ----------------
B = []
# 封面
B.append(para(run('iwiki 基建一轮交付文档', bold=True, size=44, color='1A2B4A'), align='center', after=80))
B.append(para(run('需求细化 · 一轮交付与验收依据', size=26, color='555555'), align='center', after=240))
B.append(cover_table([
    ['文档版本', 'V1.0'],
    ['编制日期', '2026 年 9 月 29 日'],
    ['所属项目', 'iwiki V1.0 知识库项目'],
    ['对接模块', '基础 CRUD 与协作基建'],
    ['编制人', '陈子睿（CylA）'],
    ['总排期要求', '2026 年 10 月 7 日前完成上线'],
]))
B.append(para('', after=160))
B.append(para([run('本文档为 iwiki V1.0「基础 CRUD 与协作基建」模块一轮交付的总结性文档，对照《iwiki V1.0 基础 CRUD 与协作基建模块补充需求说明书》中的需求条目，逐项说明已实现功能、当前不足与待实现功能，作为一轮交付与验收依据。', size=21)], after=120))

# 一、已实现功能
B.append(h1('一、已实现功能'))
B.append(para([run('本阶段围绕侧边栏交互重构、万能文档类型、全文评论三条主线推进，其中侧边栏三栏布局、万能文档类型、评论锚定能力已落地。', size=21)], after=120))
B.append(h2('1.1 侧边栏目录交互重构（三栏式布局、评论栏与大纲栏构建）'))
B.append(para([run('对照需求说明书 3.1 节，完成页面整体布局的重构，桌面端形成稳定的三栏结构：', size=21)], after=60))
B.append(bullet('三栏式布局（对应 3.1.3 布局整体规则）：左侧目录侧边栏 + 中间正文区 + 右侧评论区，三栏常驻、互不遮挡。'))
B.append(bullet('大纲栏构建（对应 3.1.2 布局位置调整）：将原文档内置 / 右侧目录统一迁移至页面左侧常驻侧边栏，作为一级导航区域，与文档列表导航统一左侧交互区域，支持多级目录折叠展开。'))
B.append(bullet('评论栏构建（对应 3.4.2 桌面端布局）：评论面板固定展示在页面右侧区域，与左侧目录、中间正文形成三栏布局。'))
B.append(bullet('滚动高亮联动（对应 3.1.2 功能细节）：以屏幕中心显示的正文内容为基准，自动定位并高亮侧边栏中对应的目录章节，页面滚动时实时同步高亮状态。'))
B.append(h2('1.2 万能文档类型新增（对应需求说明书 3.2 全部）'))
B.append(para([run('对照需求说明书 3.2 节，新增「万能文档」类型并落地全部功能细节：', size=21)], after=60))
B.append(bullet('新建入口新增：在原有新建文档下拉菜单中新增「万能文档」选项，原有富文档、Markdown、表格、PPT、流程图等新建功能保持不变。'))
B.append(bullet('多格式混排能力：支持在单篇万能文档中穿插插入 PDF、PPT、流程图、HTML 等多种格式的内容块，用户可自主选择每种内容的渲染方式。'))
B.append(bullet('双模式插入机制：'))
B.append(bullet('直接预览模式：插入的内容直接在当前文档内渲染预览，无需跳转页面，支持内联浏览。', level=1))
B.append(bullet('附件模式：插入后以附件卡片形式展示在文档中，点击可跳转至新页面全屏预览，并提供源文件下载入口。', level=1))
B.append(h2('1.3 全文评论功能（对应需求说明书 3.4 选中文本发起评论、评论锚定原文本）'))
B.append(para([run('对照需求说明书 3.4 节，完成评论的核心交互能力：', size=21)], after=60))
B.append(bullet('选中文本发起评论：支持选中任意文本 / 语句后添加评论，满足多人协作批注、课件答疑的场景需求。'))
B.append(bullet('评论锚定原文本：评论与原文位置锚定对应，评论创建后可在原文对应位置回溯，桌面端与移动端均支持。'))

# 二、不足之处
B.append(h1('二、不足之处'))
B.append(h2('2.1 PPT 在线预览延迟'))
B.append(bullet('为绕开部署环境主站 Nginx 的静态服务配置限制，PPT 在线预览采用微软 Office 在线预览（Office Online Viewer）方式承载。'))
B.append(bullet('该方式需跨公网加载微软服务，首次预览通常需要等待较久，弱网环境下体验更明显。'))
B.append(bullet('相较之下，PDF 预览已通过 CDN 加载 pdf.js worker 的方式解决渲染组件加载问题，可正常在线预览。'))
B.append(h2('2.2 遗留小 bug'))
B.append(bullet('部分交互细节（如移动端侧边栏按钮）可能存在未修复的小 bug。'))
B.append(bullet('如需解决，可返回上游找陈子睿（CylA）处理。'))

# 三、待实现功能
B.append(h1('三、待实现功能'))
B.append(h2('3.1 手机端适配（对应需求说明书 3.1 及 3.4）'))
B.append(bullet('侧边栏目录移动端适配：将桌面端的高亮目录选择迁移到移动端，并支持收起；需一并修复移动端按钮异常（需求说明书图 3-3 所示 bug）。'))
B.append(bullet('评论功能移动端适配：适配移动端交互逻辑，支持选中文本后唤起评论入口。'))
B.append(h2('3.2 文档编辑页预设格式选择（本轮新增功能）'))
B.append(bullet('在文档编辑页面内允许用户选择预设格式（如预设排版 / 模板），降低排版门槛，提升批量文档的样式一致性。'))
B.append(h2('3.3 课件上传与智能解析（对应需求说明书 3.3 全部）'))
B.append(para([run('对照需求说明书 3.3 节，上传链路基础已具备，但完整能力尚未闭环：', size=21)], after=60))
B.append(bullet('课件拖拽上传：支持上传 PPT、PDF 格式课件文件，对接底层存储模块。'))
B.append(bullet('源文件留存与下载：生成的万能文档附件中保留原始 PPT / PDF 源文件，支持用户随时下载。'))
B.append(bullet('在线预览：支持 PPT、PDF 源文件在线预览（其中 PDF 预览已可用，PPT 预览受 2.1 延迟问题影响）。'))
B.append(bullet('智能总结生成：文件上传解析后自动生成文档内容总结，固定展示在文档正文最前方；该能力需与课件解析 / OCR 模块联调实现，本轮尚未完成。'))
B.append(h2('3.4 空文件清理（对应原有基础需求）'))
B.append(bullet('原有基础需求要求彻底排查空文件及报错异常，保证文档增删改查全链路可用。'))
B.append(bullet('本轮遗留的空文件尚未全部清理，需在后续版本中排查并删除，保证全链路稳定。'))

body = ''.join(B)
now = datetime.datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ')

document_xml = (
'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
'<w:body>' + body +
'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
'<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" '
'w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>'
'</w:body></w:document>')

styles_xml = (
'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
'<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
'<w:docDefaults><w:rPrDefault><w:rPr>'
'<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体"/>'
'<w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:rPrDefault>'
'<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="312" w:lineRule="auto"/></w:pPr></w:pPrDefault>'
'</w:docDefaults>'
'<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>'
'<w:rPr><w:rFonts w:eastAsia="宋体"/></w:rPr></w:style>'
'<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>'
'<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/></w:style>'
'<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/>'
'<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/></w:style>'
'<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/>'
'<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/></w:style>'
'</w:styles>')

content_types = (
'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
'<Default Extension="xml" ContentType="application/xml"/>'
'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
'<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
'<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
'<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
'</Types>')

rels = (
'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
'<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
'</Relationships>')

doc_rels = (
'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
'</Relationships>')

core_xml = (
'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
'<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
'<dc:title>iwiki基建一轮交付文档</dc:title><dc:creator>陈子睿（CylA）</dc:creator>'
'<cp:lastModifiedBy>陈子睿（CylA）</cp:lastModifiedBy>'
'<dcterms:created xsi:type="dcterms:W3CDTF">%s</dcterms:created>'
'<dcterms:modified xsi:type="dcterms:W3CDTF">%s</dcterms:modified>'
'</cp:coreProperties>' % (now, now))

app_xml = (
'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
'<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
'<Application>WorkBuddy</Application></Properties>')

files = {
    '[Content_Types].xml': content_types,
    '_rels/.rels': rels,
    'word/document.xml': document_xml,
    'word/styles.xml': styles_xml,
    'word/_rels/document.xml.rels': doc_rels,
    'docProps/core.xml': core_xml,
    'docProps/app.xml': app_xml,
}

with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
    for name, data in files.items():
        z.writestr(name, data.encode('utf-8'))

print('WROTE', OUT, os.path.getsize(OUT), 'bytes')

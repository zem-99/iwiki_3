import { cleanResearchTeachingCopy } from './teaching-copy.js';
import { researchDataRoot } from './data-root.js';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import { db } from '../../db/init.js';
import { firstRealDirectionText, getDirectionSupplement } from './direction-content.js';
import { getActivityContent, getSmartBedContent } from './content-completion.js';

type AnyRecord = Record<string, any>;
type TeachingCourseBinding = { name: string; documentId: string | null };

// Course documents are authored elsewhere. Fill only documentId after their
// stable Universal Document IDs are confirmed.
const teachingCoursesByProfessor: Record<string, TeachingCourseBinding[]> = {
  '\u5434\u5609\u5a67': [{ name: '\u6982\u7387\u4e0e\u7edf\u8ba1', documentId: null }],
  '\u82cf\u7389\u946b': [{ name: '\u64cd\u4f5c\u7cfb\u7edf', documentId: null }],
  '\u5468\u80b2\u4eba': [{ name: '\u9ad8\u7b49\u6570\u5b66', documentId: null }],
  '\u9648\u6b66\u8f89': [{ name: '\u7a0b\u5e8f\u8bbe\u8ba1', documentId: null }],
  '\u9ec4\u7ff0': [{ name: '\u79bb\u6563\u6570\u5b66', documentId: null }],
};


// The original VK demo is preserved verbatim in the tracked docs tree so the
// showcase projection keeps working in deployed environments (.tmp is local-only).
const demoRoot = path.join(researchDataRoot, 'c16-reference-original', 'iwiki-research-demo');
const goldRoot = path.join(researchDataRoot, 'mentor-golden-sample-4', '导师黄金样本_4人_2026-10-05');
const batchRoot = path.join(researchDataRoot, 'c16-phase2-source', 'professors', '正教授批量准备包_7人_2026-10-05');
const completionRoot = path.join(researchDataRoot, 'C16_其他6位教授正文补全包_2026-10-06');

const demoTeacherNames = new Set(['吴嘉婧', '黄袁', '李丹', '苏玉鑫']);
let cached: ReturnType<typeof loadSourceData> | null = null;

function json(file: string): any[] {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as any[];
}

function loadDemo(): AnyRecord {
  const context: AnyRecord = {};
  context.window = context;
  vm.createContext(context);
  for (const file of ['data.js', 'official.js', 'catalogue.js', 'migration.js', 'directions.js', 'guides.js', 'reading.js']) {
    vm.runInContext(fs.readFileSync(path.join(demoRoot, file), 'utf8'), context, { filename: file });
  }
  return context.RESEARCH_DATA as AnyRecord;
}

function paperKey(sourceUrl: string | undefined, title: string): string {
  const raw = (sourceUrl || title).trim().toLocaleLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[^\p{L}\p{N}]+/gu, '-');
  return raw.slice(0, 150).replace(/^-|-$/g, '') || 'paper';
}

function loadSourceData() {
  const demo = loadDemo();
  const completion = JSON.parse(fs.readFileSync(path.join(completionRoot, 'structured-professor-content-v2.json'), 'utf8')) as AnyRecord;
  const completedProfessors = new Map<string, AnyRecord>((completion.professors ?? []).map((item: AnyRecord) => [item.name, item]));
  const enrichedPapers = new Map<string, AnyRecord>(json(path.join(completionRoot, 'selected-papers-enriched-v2.json')).map((item) => [item.paperId, item]));
  const goldCatalog = json(path.join(goldRoot, 'papers', 'paper-catalog.json'));
  const batchCatalog = json(path.join(batchRoot, 'papers', 'paper-catalog.json')).filter((row) => !demoTeacherNames.has(row.professorName));
  const batchDigests = json(path.join(batchRoot, 'papers', 'selected-paper-digests.json')).filter((row) => !demoTeacherNames.has(row.professorName));
  const batchDigestById = new Map(batchDigests.map((row) => [row.paperId, row]));
  const papers = new Map<string, AnyRecord>();
  const teacherPapers = new Map<string, string[]>();

  const addRelation = (name: string, key: string) => {
    const ids = teacherPapers.get(name) ?? [];
    if (!ids.includes(key)) ids.push(key);
    teacherPapers.set(name, ids);
  };

  for (const [legacyId, p] of Object.entries(demo.papers as AnyRecord)) {
    const source = demo.sources[p.source] as AnyRecord | undefined;
    // A teacher-homepage citation is shared by many catalogue rows and is not
    // a paper identity. Only a paper-specific source URL participates in
    // canonical de-duplication; title-only catalogue entries key by title.
    const canonicalSourceUrl = demo.teachers[p.source] ? undefined : source?.url;
    const key = paperKey(canonicalSourceUrl, p.original || p.title || legacyId);
    const current = papers.get(key);
    const teachers = (p.teachers ?? []).map((id: string) => demo.teachers[id]?.name).filter(Boolean);
    const item = current ?? {
      key, legacyId, chineseTitle: p.title || p.name || p.original, originalTitle: p.original || p.title,
      year: String(p.year ?? ''), venue: p.venue ?? '', sourceUrl: source?.url ?? null, codeUrl: p.code ?? null,
      citation: p.citations?.[0]?.block?.text || p.catalogueTitle || p.original || '', category: p.category ?? 'local',
      summary: p.summary || '', digest: p.digest || null, basis: p.basis || '', selectionReason: p.selectionReason || p.reason || '',
      directionLegacyIds: [...(p.directions ?? [])], professorNames: [], selected: Boolean(p.digest),
    };
    item.professorNames = [...new Set([...(item.professorNames ?? []), ...teachers])];
    item.directionLegacyIds = [...new Set([...(item.directionLegacyIds ?? []), ...(p.directions ?? [])])];
    if (!current) papers.set(key, item);
    for (const teacher of teachers) addRelation(teacher, key);
  }

  for (const row of batchCatalog) {
    const digest = row.selectedPaperId ? batchDigestById.get(row.selectedPaperId) : undefined;
    const enriched = row.selectedPaperId ? enrichedPapers.get(row.selectedPaperId) : undefined;
    const title = row.title || digest?.originalTitle || row.officialRawCitation || row.catalogueId;
    const sourceUrl = digest?.sourceUrl || (/^https?:\/\//.test(row.sourceBasis || '') ? row.sourceBasis : undefined);
    const key = paperKey(sourceUrl, title);
    const current = papers.get(key) ?? {
      key, legacyId: row.catalogueId, chineseTitle: enriched?.studentFriendlyTitle || row.chineseTitle || title,
      originalTitle: enriched?.originalTitle || title,
      year: String(row.year || digest?.year || ''), venue: row.venue || digest?.venue || '', sourceUrl: sourceUrl ?? null,
      codeUrl: null, citation: row.officialRawCitation || title, category: 'local', summary: '',
      digest: enriched?.digest ?? digest?.digest ?? null, basis: enriched?.basis || digest?.basis || row.sourceBasis || '学院教师主页',
      selectionReason: '', directionLegacyIds: [], professorNames: [], selected: Boolean(digest),
    };
    current.professorNames = [...new Set([...(current.professorNames ?? []), row.professorName])];
    const completedProfessor = completedProfessors.get(row.professorName);
    const primaryDirection = completedProfessor?.directions?.find((direction: AnyRecord) => direction.isPrimary) ?? completedProfessor?.directions?.[0];
    current.directionExternalKeys = [...new Set([...(current.directionExternalKeys ?? []), ...(primaryDirection?.externalKey ? [primaryDirection.externalKey] : [])])];
    if (enriched?.digest || digest?.digest) {
      current.chineseTitle = enriched?.studentFriendlyTitle || current.chineseTitle;
      current.originalTitle = enriched?.originalTitle || current.originalTitle;
      current.digest = enriched?.digest || digest?.digest;
      current.summary = enriched?.digest?.problem || current.summary;
      current.selected = true;
      current.sourceUrl = enriched?.sourceUrl || digest?.sourceUrl;
      current.basis = enriched?.basis || current.basis;
      current.year = String(enriched?.year || current.year || '');
      current.venue = enriched?.venue || current.venue;
    }
    papers.set(key, current);
    addRelation(row.professorName, key);
  }

  // Gold package is the authority for its exact 84-entry catalogue. It also
  // supplies title-only records that the original demo intentionally folds.
  for (const row of goldCatalog) {
    const key = paperKey(row.sourceUrl, row.originalTitle || row.officialRawCitation || row.paperId);
    if (![...papers.values()].some((p) => p.legacyId === row.paperId)) {
      papers.set(key, {
        key, legacyId: row.paperId, chineseTitle: row.chineseTitle || row.originalTitle,
        originalTitle: row.originalTitle || row.officialRawCitation, year: String(row.year || ''), venue: row.venue || '',
        sourceUrl: row.sourceUrl || null, codeUrl: null, citation: row.officialRawCitation || row.originalTitle,
        category: 'local', summary: '', digest: null, basis: row.basis || '学院教师主页', selectionReason: '',
        directionLegacyIds: [], professorNames: [row.professorName], selected: Boolean(row.selectedDigest),
      });
      addRelation(row.professorName, key);
    }
  }

  return { demo, papers, teacherPapers, completedProfessors };
}

function sourceData() { return cached ??= loadSourceData(); }

function pageHref(pageId: string | null, spaceId: string | null): string | null {
  return pageId && spaceId ? `/space/${encodeURIComponent(spaceId)}/page/${encodeURIComponent(pageId)}` : null;
}

function pageForRef(type: string, key: string, database: Database.Database) {
  return database.prepare(`SELECT kr.target_document_id pageId, p.space_id spaceId
    FROM research_knowledge_refs kr LEFT JOIN pages p ON p.id=kr.target_document_id
    WHERE kr.ref_type=? AND kr.ref_key=? AND kr.is_enabled=1 AND p.deleted_at IS NULL`).get(type, key) as
    { pageId: string; spaceId: string } | undefined;
}

function paperDto(p: AnyRecord, database: Database.Database) {
  const target = pageForRef('other', `paper:${p.key}`, database);
  return { ...p, href: pageHref(target?.pageId ?? null, target?.spaceId ?? null) };
}

function directionTarget(id: string, database: Database.Database) {
  const target = pageForRef('research_direction', id, database);
  return pageHref(target?.pageId ?? null, target?.spaceId ?? null);
}

function professorTarget(id: string, database: Database.Database) {
  const row = database.prepare(`SELECT b.document_id pageId,p.space_id spaceId FROM research_professor_document_bindings b
    JOIN pages p ON p.id=b.document_id WHERE b.professor_id=? AND b.status='active' AND p.deleted_at IS NULL`).get(id) as
    { pageId: string; spaceId: string } | undefined;
  return pageHref(row?.pageId ?? null, row?.spaceId ?? null);
}

function teachingCoursesForProfessor(name: string, database: Database.Database) {
  return (teachingCoursesByProfessor[name] ?? []).map((course) => {
    const page = course.documentId
      ? database.prepare("SELECT id,space_id FROM pages WHERE id=? AND deleted_at IS NULL AND page_type='universal'")
        .get(course.documentId) as { id: string; space_id: string } | undefined
      : undefined;
    return { name: course.name, href: pageHref(page?.id ?? null, page?.space_id ?? null), documentId: course.documentId };
  });
}

function splitSections(markdown: string): Array<{ title: string; body: string }> {
  return markdown.replace(/^#\s+[^\n]+\n+/, '').split(/^##\s+/m).slice(1).map((part) => {
    const [title = '', ...body] = part.split('\n');
    return { title: title.trim(), body: body.join('\n').trim() };
  }).filter((item) => item.body);
}

export function openProjectsForProfessor(professorId: string, database: Database.Database = db) {
  return database.prepare(`
    SELECT DISTINCT project.id, project.title, page.id AS page_id, page.space_id
      FROM research_projects project
      JOIN research_project_professors relation ON relation.project_id = project.id
      LEFT JOIN pages page ON page.id = project.page_id
        AND page.page_type = 'universal'
        AND page.visibility = 'public'
        AND page.deleted_at IS NULL
     WHERE relation.professor_id = ?
       AND project.status NOT IN ('completed', 'cancelled')
       AND (
         EXISTS (
           SELECT 1 FROM research_recruitments recruitment
            WHERE recruitment.project_id = project.id
              AND recruitment.professor_id = relation.professor_id
              AND recruitment.status = 'published'
              AND (recruitment.deadline_at IS NULL OR date(recruitment.deadline_at) >= date('now'))
         )
         OR (
           project.status = 'active'
           AND NOT EXISTS (
             SELECT 1 FROM research_recruitments any_recruitment
              WHERE any_recruitment.project_id = project.id
                AND any_recruitment.professor_id = relation.professor_id
           )
         )
       )
     ORDER BY project.sort_order, project.updated_at DESC, project.id
  `).all(professorId).map((value) => {
    const row = value as { id: string; title: string; page_id: string | null; space_id: string | null };
    return {
      id: row.id,
      title: row.title,
      href: row.page_id && row.space_id
        ? `/space/${encodeURIComponent(row.space_id)}/page/${encodeURIComponent(row.page_id)}`
        : `/research/projects/${encodeURIComponent(row.id)}`,
    };
  });
}

function teacherByName(name: string, database: Database.Database) {
  const row = database.prepare(`SELECT p.*,b.document_id,page.content,page.space_id FROM research_professors p
    JOIN research_professor_document_bindings b ON b.professor_id=p.id AND b.status='active'
    JOIN pages page ON page.id=b.document_id WHERE p.name=?`).get(name) as AnyRecord | undefined;
  if (!row) return null;
  const { demo, papers, teacherPapers, completedProfessors } = sourceData();
  const legacyEntry = Object.entries(demo.teachers as AnyRecord).find(([, t]) => t.name === name);
  const legacyId = legacyEntry?.[0];
  const legacy = legacyEntry?.[1] as AnyRecord | undefined;
  const completed = completedProfessors.get(name);
  const dirs = database.prepare(`SELECT d.id,d.name,d.plain_description,d.undergraduate_work,d.prerequisites,d.keywords_json,pd.is_primary
    FROM research_professor_directions pd JOIN research_directions d ON d.id=pd.direction_id
    WHERE pd.professor_id=? AND d.is_enabled=1 ORDER BY pd.is_primary DESC,pd.sort_order,d.sort_order`).all(row.id) as AnyRecord[];
  const legacySelected = legacy ? [...new Set([...(legacy.previewPapers ?? []), ...(legacy.selectedPapers ?? [])])] : null;
  const selectedIds: string[] = (legacySelected?.map((id: string) => [...papers.values()].find((p) => p.legacyId === id)?.key).filter(Boolean)
    ?? (teacherPapers.get(name) ?? []).filter((key) => papers.get(key)?.selected)) as string[];
  const allIds = teacherPapers.get(name) ?? [];
  const selected = [...new Set(selectedIds)].map((key) => paperDto(papers.get(key)!, database));
  const other = allIds.filter((key) => !selectedIds.includes(key)).map((key) => paperDto(papers.get(key)!, database));
  const officialGroups = legacy?.sourceGroups?.filter((g: AnyRecord) => !['works', 'research', 'intro', 'admission', 'training'].includes(g.key)).map((g: AnyRecord) => ({
    title: g.title,
    body: g.blockIds.map((id: string) => legacy.official.blocks.find((b: AnyRecord) => b.id === id)?.text).filter(Boolean).join('\n\n'),
  })) ?? [];
  const manualSections = splitSections(row.content || '');
  const legacyGroupText = (key: string) => {
    if (!legacy) return '';
    const ids = legacy.sourceGroups?.filter((g: AnyRecord) => g.key === key).flatMap((g: AnyRecord) => g.blockIds) ?? [];
    return ids.map((id: string) => legacy.official.blocks.find((block: AnyRecord) => block.id === id)?.text).filter(Boolean).join('\n\n');
  };
  const completionResume = (completed?.resumeCards ?? []).map((item: AnyRecord) => ({ title: item.title, body: item.body }));
  const admission = completed?.admissions || legacyGroupText('admission');
  const training = completed?.studentTraining || legacyGroupText('training');
  return {
    kind: 'professor', id: row.id, pageId: row.document_id, name: row.name, title: row.title,
    organization: row.organization, avatarUrl: row.avatar_url, email: row.contact_summary,
    homepageUrl: row.homepage_url, profileSummary: completed?.studentIntro || legacy?.summary || row.profile_summary,
    profileIntroduction: completed?.profileIntroductionSource || legacyGroupText('intro') || row.profile_summary,
    sourceStatus: '学院官网与公开学术页面 · 已核对',
    directions: dirs.map((d) => ({ ...d, keywords: JSON.parse(d.keywords_json || '[]'), href: directionTarget(d.id, database) })),
    resumeSections: completionResume.length ? completionResume : (officialGroups.length ? officialGroups : manualSections.filter((s) => !/论文|著作|研究方向|基本信息|联系方式|在研课题|项目与竞赛/.test(s.title))),
    recruitmentSections: [admission ? { title: '招生与联系', body: admission } : null, training ? { title: '学生培养情况', body: training } : null].filter(Boolean),
    courses: teachingCoursesForProfessor(name, database),
    openProjects: openProjectsForProfessor(row.id, database),
    selectedPapers: selected,
    otherPapers: other, selectionBasis: legacy?.selectionBasis || '精选导读依据公开摘要、会议、出版社或作者页面整理；未作全文评审。',
  };
}

function directionById(id: string, database: Database.Database) {
  const row = database.prepare('SELECT * FROM research_directions WHERE id=?').get(id) as AnyRecord | undefined;
  if (!row) return null;
  const { demo, papers } = sourceData();
  const canonicalDemoDirection: Record<string, string> = {
    'direction:blockchain-web3': 'blockchain',
    'direction:software-code': 'code',
    'direction:systems-cloud-edge': 'systems',
  };
  const preferredLegacyId = canonicalDemoDirection[row.external_key];
  const legacyEntry = preferredLegacyId
    ? [preferredLegacyId, demo.directions[preferredLegacyId]] as [string, AnyRecord]
    : Object.entries(demo.directions as AnyRecord).find(([, d]) => d.name === row.name);
  const legacyId = legacyEntry?.[0];
  const legacy = legacyEntry?.[1] as AnyRecord | undefined;
  const supplement = getDirectionSupplement(row.external_key);
  const professors = database.prepare(`SELECT p.id,p.name,p.title,p.avatar_url,p.profile_summary,pd.is_primary
    FROM research_professor_directions pd JOIN research_professors p ON p.id=pd.professor_id
    WHERE pd.direction_id=? AND p.status='active' ORDER BY pd.is_primary DESC,p.sort_order,p.name`).all(id) as AnyRecord[];
  const paperItems = legacy?.papers?.map((pid: string) => [...papers.values()].find((p) => p.legacyId === pid)).filter(Boolean)
    ?? [...papers.values()].filter((paper) => paper.directionExternalKeys?.includes(row.external_key)).slice(0, 3);
  const questionPapers = paperItems.slice(0, 3);
  const questions = (legacy?.questions ?? supplement?.questions ?? []).map((question: AnyRecord, index: number) => {
    const paper = [...papers.values()].find((item) => item.legacyId === question.paper) || questionPapers[index] || questionPapers[0];
    return {
      ...question,
      boundary: question.text,
      challenge: paper?.digest?.problem || firstRealDirectionText(legacy?.intro, supplement?.intro, row.plain_description),
      approach: paper?.digest?.approach || `先明确${row.name}的输入、输出与约束，再建立可复现的基线并逐步比较。`,
      evidence: paper?.digest?.conclusion || '在相同数据和任务条件下比较基线、错误案例、运行成本与适用范围，不能只看单一分数。',
      paper: paper ? paperDto(paper, database) : null,
    };
  });
  return {
    kind: 'direction', id, pageId: pageForRef('research_direction', id, database)?.pageId ?? null,
    name: row.name, subtitle: firstRealDirectionText(legacy?.subtitle, supplement?.definition, row.plain_description),
    definition: firstRealDirectionText(legacy?.definition, supplement?.definition, row.plain_description) || '方向资料正在整理',
    intro: firstRealDirectionText(legacy?.intro, supplement?.intro, row.plain_description) || '方向资料正在整理', example: legacy?.example || null, questions,
    prerequisites: legacy?.prerequisites || supplement?.prerequisites || String(row.prerequisites || '').split(/\n|；/).filter(Boolean).map((name) => ({ name, why: '', level: '' })),
    learning: legacy?.learning || supplement?.learning || [], papers: paperItems.map((p: AnyRecord) => paperDto(p, database)),
    professors: professors.map((p) => ({ id: p.id, name: p.name, title: p.title, avatarUrl: p.avatar_url,
      summary: p.profile_summary, relation: p.is_primary ? 'explicit' : 'explicit', href: professorTarget(p.id, database) })),
    legacyId,
  };
}

function paperByKey(key: string, database: Database.Database) {
  const p = sourceData().papers.get(key);
  if (!p) return null;
  const professors = database.prepare(`SELECT id,name,title,avatar_url FROM research_professors WHERE name IN (${p.professorNames.map(() => '?').join(',') || "''"}) AND status='active'`)
    .all(...p.professorNames) as AnyRecord[];
  const legacyDirections = (p.directionLegacyIds ?? []).map((legacyId: string) => {
    const d = sourceData().demo.directions[legacyId];
    if (!d) return null;
    const row = database.prepare('SELECT id,name FROM research_directions WHERE name=?').get(d.name) as AnyRecord | undefined;
    return row ? { ...row, href: directionTarget(row.id, database) } : null;
  }).filter(Boolean);
  const canonicalDirections = (p.directionExternalKeys ?? []).map((externalKey: string) => {
    const row = database.prepare('SELECT id,name FROM research_directions WHERE external_key=? AND is_enabled=1').get(externalKey) as AnyRecord | undefined;
    return row ? { ...row, href: directionTarget(row.id, database) } : null;
  }).filter(Boolean);
  const directions = [...new Map([...legacyDirections, ...canonicalDirections].map((direction: AnyRecord) => [direction.id, direction])).values()];
  const target = pageForRef('other', `paper:${key}`, database);
  return { kind: 'paper', ...paperDto(p, database), pageId: target?.pageId ?? null, directions,
    professors: professors.map((prof) => ({ id: prof.id, name: prof.name, title: prof.title, avatarUrl: prof.avatar_url, href: professorTarget(prof.id, database) })) };
}

function projectByPage(pageId: string, database: Database.Database) {
  const row = database.prepare(`SELECT id,title,summary,details,status,starts_on,ends_on
    FROM research_projects WHERE page_id=?`).get(pageId) as AnyRecord | undefined;
  const profile = getSmartBedContent();
  if (!row || row.id !== profile.projectId) return null;
  const professors = database.prepare(`SELECT p.id,p.name,p.title,p.avatar_url
    FROM research_project_professors pp JOIN research_professors p ON p.id=pp.professor_id
    WHERE pp.project_id=? ORDER BY CASE pp.role WHEN 'lead' THEN 0 ELSE 1 END,p.name`).all(row.id) as AnyRecord[];
  return {
    kind: 'project', ...profile, id: row.id, pageId, title: row.title, summary: row.summary,
    details: row.details, status: row.status, startsOn: row.starts_on, endsOn: row.ends_on,
    professors: professors.map((professor) => ({ ...professor, href: professorTarget(professor.id, database) })),
  };
}

function activityByPage(pageId: string, database: Database.Database) {
  const row = database.prepare(`SELECT id,title,summary,source_name,detail_url,starts_at,ends_at,status,external_key
    FROM research_activities WHERE page_id=? AND status IN ('published','ended')`).get(pageId) as AnyRecord | undefined;
  if (!row) return null;
  const profile = getActivityContent(row.external_key);
  return profile ? {
    kind: 'activity', ...profile, id: row.id, pageId, title: row.title, summary: row.summary,
    sourceName: row.source_name, detailUrl: row.detail_url, startsAt: row.starts_at,
    endsAt: row.ends_at, status: row.status,
  } : null;
}

function buildShowcaseDocument(pageId: string, database: Database.Database = db): AnyRecord | null {
  const professor = database.prepare(`SELECT p.name FROM research_professor_document_bindings b JOIN research_professors p ON p.id=b.professor_id
    WHERE b.document_id=? AND b.status='active'`).get(pageId) as { name: string } | undefined;
  if (professor) return teacherByName(professor.name, database);
  const project = projectByPage(pageId, database);
  if (project) return project;
  const activity = activityByPage(pageId, database);
  if (activity) return activity;
  const ref = database.prepare(`SELECT ref_type,ref_key FROM research_knowledge_refs WHERE target_document_id=? AND is_enabled=1
    AND (ref_type='research_direction' OR (ref_type='other' AND ref_key LIKE 'paper:%')) LIMIT 1`).get(pageId) as AnyRecord | undefined;
  if (!ref) return null;
  return ref.ref_type === 'research_direction' ? directionById(ref.ref_key, database) : paperByKey(String(ref.ref_key).slice(6), database);
}

export function getShowcaseSources() { return sourceData(); }

export function getShowcaseDocument(pageId: string, database: Database.Database = db): AnyRecord | null {
  return cleanResearchTeachingCopy(buildShowcaseDocument(pageId,database));
}

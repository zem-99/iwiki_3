/**
 * 推优材料的统一命名（PRD 2.1 ps2「统一文件命名」）。
 *
 * 规则来源：PRD 正文与图 2-14 的示例——
 *   2024级1班软件工程学院团支部推优入党会议登记表
 *   2024级1班软件工程学院团组织李四入党积极分子推优登记表
 *   2024级1班推优材料.zip
 *
 * 落地取舍：
 * - 批次学期统一追加在扩展名前（同一班级一学年可能多批次，PRD 第四章要求可追溯）；
 * - 个人表一定带姓名，避免同班同名覆盖；
 * - 只做「文件名安全化」，不改变用户在界面上看到的附件原名。
 *
 * 这些名称目前只用于展示与后续下载（文档引擎接入后渲染器直接用同一套函数），
 * C 线接入时不需要再定义一遍命名规则。
 */

/** 学院/组织名：附表用的是「软件工程学院」，集中一处便于整站改名。 */
export const PARTY_COLLEGE = "软件工程学院";

const ILLEGAL = /[\\/:*?"<>|\r\n\t]/g;

/** 文件名安全化：去掉路径分隔符与 Windows 非法字符，压空白，限长。 */
function safePart(value: string, fallback = "未命名") {
  const cleaned = String(value ?? "")
    .replace(ILLEGAL, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 60) || fallback;
}

function withTerm(base: string, term: string, ext: string) {
  const suffix = term ? `_${safePart(term, "")}` : "";
  return `${base}${suffix}.${ext}`;
}

/** 默认团支部名称：班级 + 学院 + 团支部（用户可在 Step1 手动改） */
export function defaultBranchName(classLabel: string) {
  return `${safePart(classLabel)}${PARTY_COLLEGE}团支部`;
}

/** 《…团支部推优入党会议登记表》 */
export function meetingDocxName(branchName: string, term: string) {
  return withTerm(`${safePart(branchName)}推优入党会议登记表`, term, "docx");
}

/** 《…团组织XX入党积极分子推优登记表》（个人表必须带姓名） */
export function personalDocxName(branchName: string, studentName: string, term: string) {
  const base = safePart(branchName).replace(/团支部$/, "团组织");
  return withTerm(
    `${base}${safePart(studentName, "未命名")}入党积极分子推优登记表`,
    term,
    "docx",
  );
}

/** 按班打包的压缩包 */
export function materialsZipName(classLabel: string, term: string) {
  return withTerm(`${safePart(classLabel)}推优材料`, term, "zip");
}

/** 出席团员签字照 / 会议照片的归档名（仅用于后续打包，不改用户看到的上传名） */
export function attachmentName(kind: "signature-sheet" | "meeting-photo", index: number) {
  const label = kind === "signature-sheet" ? "出席团员签字" : "会议照片";
  return `${label}_${String(index + 1).padStart(2, "0")}`;
}

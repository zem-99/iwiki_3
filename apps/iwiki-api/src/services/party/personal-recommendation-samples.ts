import { type PersonalFormInput } from './personal-recommendation.js';

export const personalSampleClass = '2024级1班';
export const personalSampleDate = '2026-11-25';

const standard: PersonalFormInput['profile'] = {
  sex: '女', ethnicity: '汉族', major: '软件工程', birthMonth: '2006-07',
  education: '本科在读', nativePlace: '浙江省杭州市', leaguePosition: '团宣传委员',
};

export const personalSamples = [
  { id: 'demo-01', studentNo: '202401001', votes: 34, passed: true, profile: { ...standard, name: '李明' } },
  { id: 'demo-02', studentNo: '202401002', votes: 12, passed: false, profile: { ...standard, name: '周宁' } },
  { id: 'demo-03', studentNo: '202401003', votes: 30, passed: true, profile: {
    ...standard, name: '陆𠮷', sex: '男', ethnicity: '侗族', nativePlace: '贵州省黔东南苗族侗族自治州黎平县',
    major: '软件工程（卓越工程师培养方向）', birthMonth: '2006-11', leaguePosition: '普通团员',
  } },
];

export function determinePersonalForms<T extends { id: string; passed: boolean }>(candidates: T[], selected: string[]) {
  const chosen = new Set(selected);
  const selection = candidates.filter(candidate => chosen.has(candidate.id));
  return {
    eligible: selection.filter(candidate => candidate.passed),
    skipped: selection.filter(candidate => !candidate.passed),
  };
}

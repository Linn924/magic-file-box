import { extensions } from '@shared/formats';

export interface FormatGroup {
  id: string;
  label: string;
  exts: string[];
}

export interface HomeFormatCategory {
  id: string;
  label: string;
  exts: string[];
  tooltip: string;
}

const GROUP_DEFS: Array<{ id: string; label: string; members: string[] }> = [
  { id: 'pdf', label: 'PDF 与 OFD 版式文档', members: ['pdf', 'ofd'] },
  { id: 'word', label: 'Word 文档', members: ['docx', 'doc'] },
  { id: 'excel', label: 'Excel 与数据表', members: ['xlsx', 'xls', 'csv', 'tsv'] },
  { id: 'ppt', label: 'PowerPoint 演示', members: ['pptx', 'ppt'] },
  { id: 'image', label: '图片与矢量图', members: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'tif', 'tiff'] },
  { id: 'archive', label: '压缩包', members: ['zip'] },
  { id: 'markdown', label: 'Markdown 文档', members: ['md'] },
  {
    id: 'config',
    label: '文本、日志与配置',
    members: ['txt', 'text', 'log', 'json', 'jsonc', 'json5', 'xml', 'yaml', 'yml', 'toml', 'ini'],
  },
  {
    id: 'web',
    label: '前端与查询',
    members: ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'html', 'htm', 'vue', 'css', 'scss', 'less', 'sql'],
  },
  {
    id: 'code',
    label: '编程语言与脚本',
    members: ['py', 'pyw', 'ps1', 'psm1', 'psd1', 'sh', 'bash', 'zsh', 'c', 'h', 'cpp', 'hpp', 'cc', 'cxx', 'cs', 'java', 'go', 'rs'],
  },
];

const normalized = Array.from(new Set(extensions.map((ext) => ext.trim().toLowerCase()).filter(Boolean)));
const availableSet = new Set(normalized);

export const allExtensions: string[] = normalized.map((ext) => `.${ext}`);
export const totalFormatCount: number = allExtensions.length;

const assigned = new Set<string>();
const groups: FormatGroup[] = [];

for (const def of GROUP_DEFS) {
  const present = def.members.filter((ext) => availableSet.has(ext) && !assigned.has(ext));
  if (!present.length) continue;
  for (const ext of present) assigned.add(ext);
  groups.push({
    id: def.id,
    label: def.label,
    exts: present.map((ext) => `.${ext}`),
  });
}

const extra = normalized.filter((ext) => !assigned.has(ext));
if (extra.length) {
  groups.push({
    id: 'other',
    label: '其他文本',
    exts: extra.map((ext) => `.${ext}`),
  });
}

export const formatGroups: FormatGroup[] = groups;

const groupMap = new Map(groups.map((g) => [g.id, g.exts]));
const codeAndLogExts = [
  ...(groupMap.get('config') ?? []),
  ...(groupMap.get('web') ?? []),
  ...(groupMap.get('code') ?? []),
  ...(groupMap.get('other') ?? []),
];

const CODE_SAMPLE = ['.txt', '.text', '.log', '.json', '.yaml', '.xml', '.js', '.ts', '.py', '.java', '.go', '.rs'].filter(
  (ext) => codeAndLogExts.includes(ext),
);

export const homeCategories: HomeFormatCategory[] = [
  { id: 'pdf', label: 'PDF / OFD', exts: groupMap.get('pdf') ?? [], tooltip: (groupMap.get('pdf') ?? []).join('  ') },
  { id: 'word', label: 'Word', exts: groupMap.get('word') ?? [], tooltip: (groupMap.get('word') ?? []).join('  ') },
  { id: 'excel', label: 'Excel', exts: groupMap.get('excel') ?? [], tooltip: (groupMap.get('excel') ?? []).join('  ') },
  { id: 'ppt', label: 'PPT', exts: groupMap.get('ppt') ?? [], tooltip: (groupMap.get('ppt') ?? []).join('  ') },
  { id: 'image', label: '图片', exts: groupMap.get('image') ?? [], tooltip: (groupMap.get('image') ?? []).join('  ') },
  { id: 'archive', label: '压缩包', exts: groupMap.get('archive') ?? [], tooltip: (groupMap.get('archive') ?? []).join('  ') },
  { id: 'markdown', label: 'Markdown', exts: groupMap.get('markdown') ?? [], tooltip: (groupMap.get('markdown') ?? []).join('  ') },
  {
    id: 'code-log',
    label: '代码与日志',
    exts: codeAndLogExts,
    tooltip: `代码与日志（${codeAndLogExts.length} 种）：\n${(CODE_SAMPLE.length ? CODE_SAMPLE : codeAndLogExts.slice(0, 12)).join('  ')}  等`,
  },
].filter((cat) => cat.exts.length > 0);

import { codeExtensions } from './codeFormats';

export type LanguageId =
  | 'plain'
  | 'javascript'
  | 'typescript'
  | 'jsx'
  | 'tsx'
  | 'python'
  | 'powershell'
  | 'sql'
  | 'c'
  | 'cpp'
  | 'csharp'
  | 'java'
  | 'go'
  | 'rust'
  | 'html'
  | 'vue'
  | 'bash'
  | 'json'
  | 'jsonc'
  | 'json5'
  | 'css'
  | 'scss'
  | 'less'
  | 'xml'
  | 'ini'
  | 'toml'
  | 'yaml'
  | 'markdown'
  | 'log';

export interface LanguageMappingRule {
  pattern: string;
  lang: LanguageId;
  overrodeBuiltinOnCreate?: boolean;
}

export const LANGUAGE_OPTIONS: ReadonlyArray<{ id: LanguageId; label: string }> = [
  { id: 'plain', label: '纯文本' },
  { id: 'ini', label: 'INI' },
  { id: 'json', label: 'JSON' },
  { id: 'jsonc', label: 'JSONC' },
  { id: 'json5', label: 'JSON5' },
  { id: 'xml', label: 'XML' },
  { id: 'yaml', label: 'YAML' },
  { id: 'toml', label: 'TOML' },
  { id: 'log', label: '日志' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'bash', label: 'Shell' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'jsx', label: 'JSX' },
  { id: 'tsx', label: 'TSX' },
  { id: 'html', label: 'HTML' },
  { id: 'css', label: 'CSS' },
  { id: 'scss', label: 'SCSS' },
  { id: 'less', label: 'Less' },
  { id: 'vue', label: 'Vue' },
  { id: 'python', label: 'Python' },
  { id: 'sql', label: 'SQL' },
  { id: 'powershell', label: 'PowerShell' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'csharp', label: 'C#' },
  { id: 'java', label: 'Java' },
  { id: 'go', label: 'Go' },
  { id: 'rust', label: 'Rust' },
];

export const LANGUAGE_NAMES: Record<LanguageId, string> = Object.fromEntries(
  LANGUAGE_OPTIONS.map((item) => [item.id, item.label]),
) as Record<LanguageId, string>;

export const PROTECTED_NON_TEXT_EXTENSIONS: Readonly<Record<string, string>> = {
  pdf: 'PDF 预览器',
  ofd: 'OFD 预览器',
  doc: 'Word 预览器',
  docx: 'Word 预览器',
  xls: 'Excel 预览器',
  xlsx: 'Excel 预览器',
  csv: '表格预览器',
  tsv: '表格预览器',
  ppt: 'PPT 预览器',
  pptx: 'PPT 预览器',
  png: '图片预览器',
  jpg: '图片预览器',
  jpeg: '图片预览器',
  webp: '图片预览器',
  gif: '图片预览器',
  bmp: '图片预览器',
  svg: '图片预览器',
  tif: 'TIFF 预览器',
  tiff: 'TIFF 预览器',
  zip: '压缩包预览器',
};

const CODE_EXT_LANG: Record<(typeof codeExtensions)[number], LanguageId> = {
  jsx: 'jsx',
  tsx: 'tsx',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  pyw: 'python',
  sql: 'sql',
  ps1: 'powershell',
  psm1: 'powershell',
  psd1: 'powershell',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  cs: 'csharp',
  java: 'java',
  go: 'go',
  rs: 'rust',
  html: 'html',
  htm: 'html',
  vue: 'vue',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  jsonc: 'jsonc',
  json5: 'json5',
  scss: 'scss',
  less: 'less',
};

export const BUILTIN_TEXT_EXTENSION_LANG: Readonly<Record<string, LanguageId>> = {
  txt: 'plain',
  text: 'plain',
  json: 'json',
  md: 'markdown',
  log: 'log',
  xml: 'xml',
  js: 'javascript',
  ts: 'typescript',
  css: 'css',
  ini: 'ini',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ...CODE_EXT_LANG,
};

const BUILTIN_EXTENSIONS = new Set<string>([
  ...Object.keys(PROTECTED_NON_TEXT_EXTENSIONS),
  ...Object.keys(BUILTIN_TEXT_EXTENSION_LANG),
]);

const MAX_RULES = 200;
const MAX_PATTERN_LENGTH = 128;

export function isLanguageId(value: unknown): value is LanguageId {
  return typeof value === 'string' && Object.hasOwn(LANGUAGE_NAMES, value);
}

export function fileNameExtension(fileName: string): string {
  const base = fileName.trim();
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function isWildcardPattern(pattern: string): boolean {
  return /[*?]/.test(pattern);
}

export function isSingleTargetPattern(pattern: string): boolean {
  const ext = fileNameExtension(pattern);
  if (!ext || isWildcardPattern(ext)) return false;
  if (!isWildcardPattern(pattern)) return true;
  return /^\*\.[a-z0-9_-]+$/i.test(pattern);
}

export function matchLanguagePattern(pattern: string, fileName: string): boolean {
  const target = fileName.trim();
  const rule = pattern.trim();
  if (!target || !rule) return false;
  if (!isWildcardPattern(rule)) return rule.toLowerCase() === target.toLowerCase();
  const escaped = rule
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(target);
}

function isBasicPatternShapeValid(pattern: string): { valid: boolean; reason?: string } {
  if (!pattern) {
    return { valid: false, reason: '请输入文件名或通配符模式，例如 *.conf 或 Dockerfile。' };
  }
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return { valid: false, reason: `规则长度不能超过 ${MAX_PATTERN_LENGTH} 个字符。` };
  }
  if (/[\u0000-\u001f]/.test(pattern)) {
    return { valid: false, reason: '规则不能包含控制字符。' };
  }
  if (/[\\/]/.test(pattern)) {
    return { valid: false, reason: '规则仅匹配文件名，不能包含路径分隔符 / 或 \\。' };
  }
  if (!pattern.replace(/[*?.]/g, '')) {
    return { valid: false, reason: '不能添加 * 或 *.* 等全匹配规则，请至少包含具体名称或后缀。' };
  }
  return { valid: true };
}

export type PatternValidationResult =
  | { ok: true; pattern: string; overrodeBuiltinOnCreate: boolean; hint?: string }
  | { ok: false; message: string };

export function validateLanguageMappingPattern(
  raw: string,
  existing: readonly LanguageMappingRule[],
  ignoreIndex = -1,
): PatternValidationResult {
  const pattern = raw.trim();
  const shape = isBasicPatternShapeValid(pattern);
  if (!shape.valid) {
    return { ok: false, message: shape.reason! };
  }
  const ext = fileNameExtension(pattern);
  if (ext && !isWildcardPattern(ext) && PROTECTED_NON_TEXT_EXTENSIONS[ext]) {
    return {
      ok: false,
      message: `.${ext} 属于「${PROTECTED_NON_TEXT_EXTENSIONS[ext]}」专用格式，软件已原生支持，无需添加文本映射。`,
    };
  }
  const dup = existing.findIndex(
    (item, idx) => idx !== ignoreIndex && item.pattern.toLowerCase() === pattern.toLowerCase(),
  );
  if (dup >= 0) {
    return { ok: false, message: `规则「${existing[dup].pattern}」已存在。` };
  }
  const overrodeBuiltinOnCreate = Boolean(
    ext && !isWildcardPattern(ext) && BUILTIN_TEXT_EXTENSION_LANG[ext],
  );
  let hint: string | undefined;
  if (overrodeBuiltinOnCreate) {
    const builtinLang = BUILTIN_TEXT_EXTENSION_LANG[ext];
    hint = `提示：.${ext} 默认按「${LANGUAGE_NAMES[builtinLang]}」打开，此规则将覆盖内置默认语言。`;
  } else if (isWildcardPattern(pattern) && pattern.endsWith('.*')) {
    hint = '提示：匹配多种后缀时，PDF / Office / 图片等专用格式仍受保护。';
  }
  return { ok: true, pattern, overrodeBuiltinOnCreate, hint };
}

export function normalizeLanguageMappings(input: unknown): LanguageMappingRule[] {
  if (!Array.isArray(input)) return [];
  const result: LanguageMappingRule[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const rawPattern = (item as { pattern?: unknown }).pattern;
    const rawLang = (item as { lang?: unknown }).lang;
    const rawOverride = (item as { overrodeBuiltinOnCreate?: unknown }).overrodeBuiltinOnCreate;
    if (typeof rawPattern !== 'string' || !isLanguageId(rawLang)) continue;
    const pattern = rawPattern.trim();
    if (!isBasicPatternShapeValid(pattern).valid) continue;
    const key = pattern.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      pattern,
      lang: rawLang,
      overrodeBuiltinOnCreate: Boolean(rawOverride),
    });
    if (result.length >= MAX_RULES) break;
  }
  return result;
}

export type ObsoleteRuleInfo =
  | { kind: 'protected'; ext: string; nativeLabel: string; canSafeDelete: true }
  | { kind: 'builtin-text'; ext: string; nativeLang: LanguageId; nativeLabel: string; canSafeDelete: true };

export function analyzeObsoleteRule(rule: LanguageMappingRule): ObsoleteRuleInfo | null {
  if (rule.overrodeBuiltinOnCreate) return null;
  if (!isSingleTargetPattern(rule.pattern)) return null;
  const ext = fileNameExtension(rule.pattern);
  if (!ext) return null;
  const protectedViewer = PROTECTED_NON_TEXT_EXTENSIONS[ext];
  if (protectedViewer) {
    return { kind: 'protected', ext, nativeLabel: protectedViewer, canSafeDelete: true };
  }
  const builtinLang = BUILTIN_TEXT_EXTENSION_LANG[ext];
  if (builtinLang) {
    return {
      kind: 'builtin-text',
      ext,
      nativeLang: builtinLang,
      nativeLabel: LANGUAGE_NAMES[builtinLang],
      canSafeDelete: true,
    };
  }
  return null;
}

export type RedundantMappingNotice =
  | {
      kind: 'text-upgrade';
      rule: LanguageMappingRule;
      ext: string;
      nativeLang: LanguageId;
      nativeLabel: string;
      canSafeDelete: boolean;
    }
  | {
      kind: 'dedicated-single';
      rule: LanguageMappingRule;
      ext: string;
      viewerLabel: string;
      canSafeDelete: true;
    }
  | {
      kind: 'dedicated-broad';
      rule: LanguageMappingRule;
      ext: string;
      viewerLabel: string;
      canSafeDelete: false;
    };

export type ResolvedLanguageMapping =
  | {
      kind: 'protected';
      ext: string;
      viewerLabel: string;
      redundantNotice: RedundantMappingNotice | null;
    }
  | {
      kind: 'rule';
      rule: LanguageMappingRule;
      ruleIndex: number;
      matchType: 'exact' | 'wildcard';
      lang: LanguageId;
      redundantNotice: RedundantMappingNotice | null;
    }
  | {
      kind: 'builtin-text';
      ext: string;
      lang: LanguageId;
      redundantNotice: null;
    }
  | {
      kind: 'unsupported';
      redundantNotice: null;
    };

export function resolveLanguageMapping(
  fileName: string,
  rules: readonly LanguageMappingRule[],
): ResolvedLanguageMapping {
  const target = fileName.trim();
  const ext = fileNameExtension(target);
  if (!target) return { kind: 'unsupported', redundantNotice: null };

  const protectedViewer = ext ? PROTECTED_NON_TEXT_EXTENSIONS[ext] : undefined;
  if (protectedViewer) {
    const matchedRule = rules.find((rule) => matchLanguagePattern(rule.pattern, target));
    let redundantNotice: RedundantMappingNotice | null = null;
    if (matchedRule) {
      redundantNotice = isSingleTargetPattern(matchedRule.pattern)
        ? {
            kind: 'dedicated-single',
            rule: matchedRule,
            ext,
            viewerLabel: protectedViewer,
            canSafeDelete: true,
          }
        : {
            kind: 'dedicated-broad',
            rule: matchedRule,
            ext,
            viewerLabel: protectedViewer,
            canSafeDelete: false,
          };
    }
    return { kind: 'protected', ext, viewerLabel: protectedViewer, redundantNotice };
  }

  for (const exactPass of [true, false]) {
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      const wildcard = isWildcardPattern(rule.pattern);
      if (exactPass ? wildcard : !wildcard) continue;
      if (!matchLanguagePattern(rule.pattern, target)) continue;

      const builtinLang = ext ? BUILTIN_TEXT_EXTENSION_LANG[ext] : undefined;
      const redundantNotice: RedundantMappingNotice | null =
        !rule.overrodeBuiltinOnCreate && builtinLang
          ? {
              kind: 'text-upgrade',
              rule,
              ext,
              nativeLang: builtinLang,
              nativeLabel: LANGUAGE_NAMES[builtinLang],
              canSafeDelete: isSingleTargetPattern(rule.pattern),
            }
          : null;

      return {
        kind: 'rule',
        rule,
        ruleIndex: i,
        matchType: wildcard ? 'wildcard' : 'exact',
        lang: rule.lang,
        redundantNotice,
      };
    }
  }

  const builtinLang = ext ? BUILTIN_TEXT_EXTENSION_LANG[ext] : undefined;
  if (builtinLang) {
    return { kind: 'builtin-text', ext, lang: builtinLang, redundantNotice: null };
  }

  return { kind: 'unsupported', redundantNotice: null };
}

export function isSupportedFileName(
  fileName: string,
  rules: readonly LanguageMappingRule[],
): boolean {
  return resolveLanguageMapping(fileName, rules).kind !== 'unsupported';
}

export function dialogExtensions(rules: readonly LanguageMappingRule[]): string[] {
  const result = new Set<string>(BUILTIN_EXTENSIONS);
  for (const rule of rules) {
    const ext = fileNameExtension(rule.pattern);
    if (ext && !isWildcardPattern(ext)) result.add(ext);
  }
  return [...result];
}

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createScope } from './scope.mjs';

export const VERSION = '1.0.0';
export const DEFAULT_LIMITS = Object.freeze({
  timeoutMs: 15000, maxBytes: 5 * 1024 * 1024, maxRedirects: 10,
  maxPages: 50, concurrency: 4, aimdCeiling: 6, retryAfterCapMs: 5000,
  maxRenderTabs: 4, maxRenderPages: 10,
});

const audit = {
  targetClass: 'production', maxPages: 50, render: true, maxRenderTabs: 4,
  maxRenderPages: 10, judge: 'none', concurrency: 4, aimdCeiling: 6, trustSharedJudgments: true,
};
export const PRESETS = Object.freeze({
  pulse: Object.freeze({ ...audit, maxPages: 5, maxRenderTabs: 2, maxRenderPages: 3 }),
  audit: Object.freeze(audit),
  preview: Object.freeze({ ...audit, targetClass: 'preview', concurrency: 6 }),
  ci: Object.freeze({ ...audit, trustSharedJudgments: false }),
});

export class ConfigError extends Error {
  name = 'ConfigError';
  code = 'invalid_config';
  exitCode = 2;
}

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const enumList = (value, allowed) => strings(value) && value.every(item => allowed.includes(item));
const factKeys = ['name', 'phone', 'address', 'founded', 'domain'];

function validateUrl(value, targetClass) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false;
  try { createScope(targetClass, { targetUrl: value }); return true; } catch { return false; }
}

const validators = {
  url: value => validateUrl(value, 'production'),
  lang: value => value === 'ko' || value === 'en',
  engines: value => enumList(value, ['google', 'naver', 'ai']),
  goals: value => enumList(value, ['search', 'naver', 'ai_citation', 'facts', 'conversion']),
  confirmed_facts: value => plain(value) && Object.entries(value).every(([key, fact]) =>
    factKeys.includes(key) && typeof fact === 'string'),
  questions: value => strings(value) && value.length <= 20,
  exclude_paths: value => strings(value) && value.every(prefix => prefix.startsWith('/')),
  max_pages: value => Number.isInteger(value) && value >= 1 && value <= 200,
};

export function detectLocale({ url, html = '', flagLang } = {}) {
  if (flagLang === 'en' || flagLang === 'ko') return flagLang;
  try { if (new URL(url).hostname.replace(/\.$/, '').endsWith('.kr')) return 'ko'; } catch {}
  const visible = String(html).replace(/<!--[\s\S]*?-->|<(script|style|template|textarea|noscript|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  if (/<html\b[^>]*\s+lang\s*=\s*(?:"ko(?:-[\w-]+)?"|'ko(?:-[\w-]+)?'|ko(?:-[\w-]+)?(?=[\s>]))/i.test(visible)) return 'ko';
  const text = visible.replace(/<[^>]*>|&[a-z\d#]+;/gi, ' ');
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  const hangul = text.match(/\p{Script=Hangul}/gu)?.length ?? 0;
  return letters && hangul / letters >= 0.2 ? 'ko' : 'en';
}

export async function loadConfig({ configPath, repoDir, preset = 'audit', cliOverrides = {} } = {}) {
  if (!Object.hasOwn(PRESETS, preset)) throw new ConfigError('Unknown audit preset');
  const overrides = Object.fromEntries(Object.entries(cliOverrides).filter(([, value]) => value !== undefined));
  const cwd = process.cwd();
  const defaults = PRESETS[preset];
  const repo = repoDir ?? (preset === 'preview' && !overrides.noRepo &&
    (dirname(cwd) !== cwd || existsSync(join(cwd, '.git')) || existsSync(join(cwd, 'package.json'))) ? cwd : null);
  const path = resolve(configPath ?? join(repo ?? cwd, 'optbrew.config.json'));
  let project = {};
  try {
    project = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (configPath !== undefined || error.code !== 'ENOENT') throw new ConfigError('Could not read optbrew.config.json');
  }
  if (!plain(project)) throw new ConfigError('Project Config must be an object');
  for (const [key, value] of Object.entries(project)) {
    if (!Object.hasOwn(validators, key)) throw new ConfigError('Unknown Project Config key: ' + key);
    if (!validators[key](value)) throw new ConfigError('Invalid Project Config field: ' + key);
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (key !== 'url' && Object.hasOwn(validators, key) && !validators[key](value)) {
      throw new ConfigError('Invalid CLI override: ' + key);
    }
  }

  const preview = preset === 'preview';
  let url = overrides.url ?? (preview ? undefined : project.url);
  if (url && !preview && typeof url === 'string' && !url.includes('://')) url = 'https://' + url;
  if (url !== undefined && !validateUrl(url, defaults.targetClass)) throw new ConfigError('Invalid audit target URL');
  if (preview ? Boolean(overrides.dir) === Boolean(url) : !url) {
    throw new ConfigError(preview ? 'Preview requires exactly one loopback URL or build directory' : 'Audit target URL required');
  }
  const pages = overrides.maxPages ?? overrides.pages ?? overrides.max_pages ?? project.max_pages ?? defaults.maxPages;
  if (!Number.isInteger(pages)) throw new ConfigError('Page cap must be an integer');
  const timeoutMs = overrides.timeoutMs ?? DEFAULT_LIMITS.timeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new ConfigError('Timeout must be a positive integer');
  if (overrides.excludePaths !== undefined && !validators.exclude_paths(overrides.excludePaths)) {
    throw new ConfigError('Invalid CLI override: excludePaths');
  }
  const lang = overrides.lang ?? project.lang;
  const engines = overrides.engines ?? project.engines ??
    ['google', 'ai', ...(detectLocale({ url, flagLang: lang }) === 'ko' ? ['naver'] : [])];
  const failOn = preset === 'ci' ? overrides.failOn ??
    (overrides.baseline || existsSync(join(cwd, '.optbrew', 'baseline.json')) ? 'regression' : 'p0') : overrides.failOn;

  return {
    ...DEFAULT_LIMITS, ...defaults, ...project, ...overrides, preset, url, lang, engines,
    repoDir: overrides.noRepo ? null : repo, configPath: path, failOn,
    targetClass: defaults.targetClass, trustSharedJudgments: defaults.trustSharedJudgments,
    excludePaths: overrides.excludePaths ?? overrides.exclude_paths ?? project.exclude_paths ?? [],
    maxPages: Math.max(1, Math.min(preset === 'pulse' ? 20 : 200, pages)),
    timeoutMs: Math.min(30000, timeoutMs),
  };
}

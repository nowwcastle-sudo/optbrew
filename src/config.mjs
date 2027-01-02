import { readFile } from 'node:fs/promises';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { htmlLang, visibleText } from './html.mjs';
import { createScope } from './scope.mjs';

export const VERSION = '1.4.1';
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

function rejectUnsafePath(value) {
  const local = typeof value === 'string' && value.trim() && !/^[\\/]{2}|[\x00-\x1f]/.test(value) &&
    (process.platform === 'win32' || !/^[a-z]:/i.test(value)) &&
    !value.replace(/^[a-z]:(?=[\\/])/i, '').split(/[\\/]/).some(part =>
      /[:<>"|?*]/.test(part) || (part !== '.' && part !== '..' && /[. ]$/.test(part)) ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part));
  if (!local) throw new ConfigError('Unsafe Sitebrew path');
}

function localPathStat(path) {
  rejectUnsafePath(path);
  let current = parse(path).root;
  let prevReal = realpathSync.native(current);
  for (const part of relative(current, path).split(sep).filter(Boolean)) {
    current = join(current, part);
    const lst = lstatSync(current);
    if (lst.isSymbolicLink()) throw new ConfigError('Linked Sitebrew path');
    const stepReal = realpathSync.native(current);
    if (relative(join(prevReal, part), stepReal)) {
      const isWinShortName = process.platform === 'win32' &&
        part.includes('~') &&
        !relative(prevReal, dirname(stepReal)) &&
        lst.ino !== 0 && lst.ino === lstatSync(stepReal).ino;
      if (!isWinShortName) throw new ConfigError('Redirected Sitebrew path');
    }
    prevReal = stepReal;
  }
  const real = realpathSync.native(path);
  rejectUnsafePath(real);
  return lstatSync(path);
}

async function readSitebrew(cwd, explicit, directories) {
  let paths;
  try {
    if (explicit !== undefined) {
      rejectUnsafePath(explicit);
      const path = resolve(cwd, explicit);
      paths = [localPathStat(path).isDirectory() ? join(path, '.sitebrew', 'project.json') : path];
    } else {
      paths = [...new Set(directories.filter(Boolean))].map(dir => join(dir, '.sitebrew', 'project.json'));
    }
    for (const path of paths) {
      rejectUnsafePath(path);
      if (explicit === undefined && !lstatSync(dirname(path), { throwIfNoEntry: false })) continue;
      localPathStat(dirname(path));
      if (explicit === undefined && !lstatSync(path, { throwIfNoEntry: false })) continue;
      if (!localPathStat(path).isFile()) throw new ConfigError('Sitebrew manifest must be a file');
      const data = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
      if (!plain(data)) throw new ConfigError('Sitebrew manifest must be an object');
      const handoff = data.handoff?.optbrew;
      if (handoff === undefined && explicit === undefined) continue;
      if (!plain(handoff)) throw new ConfigError('Invalid or missing Sitebrew handoff.optbrew');
      const parent = dirname(path);
      const root = basename(parent).toLowerCase() === '.sitebrew' ? dirname(parent) : parent;
      return { handoff, root };
    }
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError('Could not read Sitebrew project.json');
  }
  return {};
}

function resolvePreviewDir(dir) {
  if (!dir) return dir;
  if (existsSync(join(dir, 'index.html'))) return dir;
  for (const sub of [join(dir, 'out'), join(dir, '.sitebrew', 'static-preview')]) {
    const entry = join(sub, 'index.html');
    if (!existsSync(entry)) continue;
    if (!localPathStat(sub).isDirectory() || !localPathStat(entry).isFile()) {
      throw new ConfigError('Unsafe Sitebrew preview directory');
    }
    return sub;
  }
  return dir;
}

function resolveSiteDir(root, value) {
  rejectUnsafePath(value);
  const path = resolve(root, value.replaceAll('\\', '/'));
  const inside = relative(root, path);
  if (inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) {
    throw new ConfigError('Sitebrew siteDir escapes the project root');
  }
  try {
    if (localPathStat(path).isDirectory()) return path;
  } catch (error) {
    if (error instanceof ConfigError) throw error;
  }
  throw new ConfigError('Sitebrew siteDir must be an accessible directory');
}

const nonemptyText = value => typeof value === 'string' && value.trim() ? value.trim() : undefined;

function summarizeHandoff(handoff) {
  const brandEntity = Object.fromEntries(['name', 'archetypePreset'].flatMap(key => {
    const value = nonemptyText(handoff.brandEntity?.[key]);
    return value === undefined ? [] : [[key, value]];
  }));
  const verifiedFacts = Object.fromEntries(factKeys.flatMap(key => {
    const value = nonemptyText(handoff.verifiedFacts?.[key]);
    return value === undefined ? [] : [[key, value]];
  }));
  const locales = Array.isArray(handoff.locales) ? [...new Set(handoff.locales.filter(validators.lang))] : [];
  const warnings = [];
  if (handoff.readyForAudit === false) warnings.push({ severity: 'warning', code: 'sitebrew_not_ready_for_audit' });
  if (handoff.truthGatePassed === false) warnings.push({ severity: 'warning', code: 'sitebrew_truth_gate_not_passed' });
  const rawSiteUrl = nonemptyText(handoff.siteUrl);
  const siteUrl = rawSiteUrl && validateUrl(rawSiteUrl, 'production') ? new URL(rawSiteUrl).href : undefined;
  return { brandEntity, verifiedFacts, locales, warnings,
    ...(siteUrl && { siteUrl }),
    locale: validators.lang(handoff.locale) ? handoff.locale : undefined,
    readyForAudit: typeof handoff.readyForAudit === 'boolean' ? handoff.readyForAudit : undefined,
    truthGatePassed: typeof handoff.truthGatePassed === 'boolean' ? handoff.truthGatePassed : undefined };
}

export function detectLocale({ url, html = '', flagLang } = {}) {
  if (flagLang === 'en' || flagLang === 'ko') return flagLang;
  try { if (new URL(url).hostname.replace(/\.$/, '').endsWith('.kr')) return 'ko'; } catch {}
  if (/^ko(?:-|$)/i.test(htmlLang(html) ?? '')) return 'ko';
  const text = visibleText(html);
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  const hangul = text.match(/\p{Script=Hangul}/gu)?.length ?? 0;
  return letters && hangul / letters >= 0.2 ? 'ko' : 'en';
}

export async function loadConfig({ configPath, repoDir, preset = 'audit', cliOverrides = {}, cwd = process.cwd(),
  sitebrewPath, skipProjectConfig = false, discoverSitebrew = !cliOverrides.noRepo } = {}) {
  if (!Object.hasOwn(PRESETS, preset)) throw new ConfigError('Unknown audit preset');
  const overrides = Object.fromEntries(Object.entries(cliOverrides).filter(([, value]) => value !== undefined));
  const defaults = PRESETS[preset];
  const explicitRepo = repoDir ?? null;
  const fallbackRepo = preset === 'preview' && !overrides.noRepo &&
    (dirname(cwd) !== cwd || existsSync(join(cwd, '.git')) || existsSync(join(cwd, 'package.json'))) ? cwd : null;
  const preview = preset === 'preview';
  const { handoff, root } = await readSitebrew(cwd, sitebrewPath,
    discoverSitebrew ? [overrides.dir, explicitRepo, cwd].map(dir => dir && resolve(cwd, dir)) : []);
  const repo = overrides.noRepo ? null : (explicitRepo ?? root ?? fallbackRepo);
  const path = resolve(configPath ?? join(repo ?? cwd, 'optbrew.config.json'));
  let project = {};
  try {
    if (!skipProjectConfig) project = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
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

  let url = overrides.url ?? (preview ? undefined : project.url);
  if (url && !preview && typeof url === 'string' && !url.includes('://')) url = 'https://' + url;
  if (!preview && url === undefined && handoff?.siteUrl !== undefined) url = handoff.siteUrl;
  if (url !== undefined && !validateUrl(url, defaults.targetClass)) {
    throw new ConfigError(preview
      ? 'Invalid preview target: preview checks a site on this computer, such as http://localhost:3000/, or a build folder with --dir <folder>.'
      : 'Invalid audit target URL: ' + String(url).slice(0, 200) + '\nGive the public address of the website, such as https://example.com. ' +
        'A site on this computer (localhost) or on a private network cannot be checked this way; for a local build use optbrew preview --dir <folder>.\n' +
        '웹사이트 공개 주소(예: https://example.com)를 주세요. 내부망 주소는 검사하지 못합니다. 이 컴퓨터의 빌드 폴더는 optbrew preview --dir <폴더>로 검사합니다.');
  }
  let dir = overrides.dir ? resolve(cwd, overrides.dir) : undefined;
  if (preview && url === undefined && dir === undefined && handoff?.siteDir !== undefined) {
    dir = resolveSiteDir(root, handoff.siteDir);
  }
  if (preview && dir !== undefined) {
    dir = resolvePreviewDir(dir);
  }
  if (preview ? Boolean(dir) === Boolean(url) : !url) {
    throw new ConfigError(preview ? 'Preview requires exactly one loopback URL or build directory' : 'Audit target URL required. Example: optbrew https://example.com (more: optbrew --help)\n검사할 사이트 주소를 주세요. 예: optbrew https://내사이트.com (도움말: optbrew --help)');
  }
  const pages = overrides.maxPages ?? overrides.pages ?? overrides.max_pages ?? project.max_pages ?? defaults.maxPages;
  if (!Number.isInteger(pages)) throw new ConfigError('Page cap must be an integer');
  const timeoutMs = overrides.timeoutMs ?? DEFAULT_LIMITS.timeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new ConfigError('Timeout must be a positive integer');
  if (overrides.excludePaths !== undefined && !validators.exclude_paths(overrides.excludePaths)) {
    throw new ConfigError('Invalid CLI override: excludePaths');
  }
  const lang = overrides.lang ?? project.lang ?? handoff?.locale;
  if (lang !== undefined && !validators.lang(lang)) throw new ConfigError('Invalid Sitebrew locale');
  const engines = overrides.engines ?? project.engines ??
    ['google', 'ai', ...(detectLocale({ url, flagLang: lang }) === 'ko' ? ['naver'] : [])];
  const failOn = preset === 'ci' ? overrides.failOn ??
    (overrides.baseline || existsSync(join(cwd, '.optbrew', 'baseline.json')) ? 'regression' : 'p0') : overrides.failOn;

  const sitebrewHandoff = handoff && summarizeHandoff(handoff);
  const confirmed_facts = sitebrewHandoff && {
    ...(sitebrewHandoff.brandEntity.name ? { name: sitebrewHandoff.brandEntity.name } : {}),
    ...sitebrewHandoff.verifiedFacts, ...(overrides.confirmed_facts ?? project.confirmed_facts),
  };
  return {
    ...DEFAULT_LIMITS, ...defaults, ...project, ...overrides, preset, url, dir, lang, engines,
    ...(sitebrewHandoff && { sitebrewHandoff, confirmed_facts,
      seedPaths: Array.isArray(handoff.routes) ? handoff.routes : [] }),
    repoDir: overrides.noRepo ? null : repo, configPath: path, failOn,
    targetClass: defaults.targetClass, trustSharedJudgments: defaults.trustSharedJudgments,
    excludePaths: overrides.excludePaths ?? overrides.exclude_paths ?? project.exclude_paths ?? [],
    maxPages: Math.max(1, Math.min(preset === 'pulse' ? 20 : 200, pages)),
    timeoutMs: Math.min(30000, timeoutMs),
  };
}

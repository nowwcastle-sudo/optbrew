import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const SCHEMA_ID = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const NAME_PATTERN = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const ALLOWED_PLUGIN_KEYS = new Set([
  '$schema', 'name', 'version', 'description', 'author',
  'homepage', 'repository', 'license', 'keywords', 'extensions',
]);
const ALLOWED_AUTHOR_KEYS = new Set(['name', 'email', 'url']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateAgentPluginManifest(manifest, manifestPath = 'plugin.json') {
  const errors = [];
  const push = (field, message) => errors.push({ file: manifestPath, path: field, message });

  if (!isPlainObject(manifest)) {
    push('', 'Manifest must be a JSON object');
    return errors;
  }
  for (const required of ['$schema', 'name']) {
    if (!Object.hasOwn(manifest, required)) push(required, `Missing required property: ${required}`);
  }
  for (const key of Object.keys(manifest)) {
    if (!ALLOWED_PLUGIN_KEYS.has(key)) push(key, `Additional property not allowed: ${key}`);
  }
  if (Object.hasOwn(manifest, '$schema') && manifest.$schema !== SCHEMA_ID) {
    push('$schema', `Expected $schema to equal ${SCHEMA_ID}`);
  }
  if (Object.hasOwn(manifest, 'name')) {
    if (typeof manifest.name !== 'string' || manifest.name.length < 1 || manifest.name.length > 64 || !NAME_PATTERN.test(manifest.name)) {
      push('name', 'Invalid plugin name');
    }
  }
  for (const field of ['version', 'description', 'homepage', 'repository', 'license']) {
    if (Object.hasOwn(manifest, field) && typeof manifest[field] !== 'string') {
      push(field, `${field} must be a string`);
    }
  }
  if (Object.hasOwn(manifest, 'keywords')) {
    if (!Array.isArray(manifest.keywords) || manifest.keywords.some(item => typeof item !== 'string')) {
      push('keywords', 'keywords must be an array of strings');
    }
  }
  if (Object.hasOwn(manifest, 'author')) {
    if (!isPlainObject(manifest.author)) {
      push('author', 'author must be an object');
    } else {
      for (const [key, value] of Object.entries(manifest.author)) {
        if (!ALLOWED_AUTHOR_KEYS.has(key)) push(`author/${key}`, `Additional author property not allowed: ${key}`);
        else if (typeof value !== 'string') push(`author/${key}`, `author.${key} must be a string`);
      }
    }
  }
  if (Object.hasOwn(manifest, 'extensions')) {
    if (!isPlainObject(manifest.extensions)) {
      push('extensions', 'extensions must be an object');
    } else {
      for (const [ns, value] of Object.entries(manifest.extensions)) {
        if (!isPlainObject(value)) push(`extensions/${ns}`, `extensions.${ns} must be an object`);
      }
    }
  }
  return errors;
}

export async function validateAllManifests(root = rootDir) {
  const errors = [];
  const checked = [];
  const readJson = async rel => JSON.parse(await readFile(path.join(root, rel), 'utf8'));

  const pkg = await readJson('package.json');
  const version = pkg.version;

  const portable = await readJson('plugin.json');
  checked.push('plugin.json');
  errors.push(...validateAgentPluginManifest(portable, 'plugin.json'));
  if (portable.version !== version) errors.push({ file: 'plugin.json', path: 'version', message: `Expected version ${version}` });

  const codexManifest = await readJson('.codex-plugin/plugin.json');
  checked.push('.codex-plugin/plugin.json');
  errors.push(...validateAgentPluginManifest(codexManifest, '.codex-plugin/plugin.json'));
  if (codexManifest.version !== version) {
    errors.push({ file: '.codex-plugin/plugin.json', path: 'version', message: `Expected version ${version}` });
  }
  if (JSON.stringify(codexManifest) !== JSON.stringify(portable)) {
    errors.push({ file: '.codex-plugin/plugin.json', path: '', message: 'Expected parity with plugin.json' });
  }

  for (const [rel, expectedSkill] of [
    ['.claude-plugin/plugin.json', './skills/optbrew'],
    ['skills/.claude-plugin/plugin.json', './optbrew'],
  ]) {
    checked.push(rel);
    const manifest = await readJson(rel);
    if (!isPlainObject(manifest)) { errors.push({ file: rel, path: '', message: 'Expected JSON object' }); continue; }
    if (manifest.name !== 'optbrew') errors.push({ file: rel, path: 'name', message: 'Expected name "optbrew"' });
    if (manifest.version !== version) errors.push({ file: rel, path: 'version', message: `Expected version ${version}` });
    if ('icon' in manifest) errors.push({ file: rel, path: 'icon', message: 'icon must not be declared' });
    if (JSON.stringify(manifest.skills) !== JSON.stringify([expectedSkill])) {
      errors.push({ file: rel, path: 'skills', message: `Expected skills [${expectedSkill}]` });
    }
  }

  checked.push('.claude-plugin/marketplace.json');
  const claudeMarket = await readJson('.claude-plugin/marketplace.json');
  const claudeEntry = claudeMarket?.plugins?.[0];
  if (claudeMarket?.name !== 'optbrew' || !claudeMarket?.description?.includes(version) ||
      claudeMarket?.plugins?.length !== 1 || claudeEntry?.name !== 'optbrew' || claudeEntry?.source !== './') {
    errors.push({ file: '.claude-plugin/marketplace.json', path: '', message: 'Invalid Claude marketplace manifest' });
  }

  checked.push('.agents/plugins/marketplace.json');
  const codexMarket = await readJson('.agents/plugins/marketplace.json');
  const codexEntry = codexMarket?.plugins?.[0];
  if (codexMarket?.name !== 'optbrew' || codexMarket?.interface?.displayName !== 'optbrew' ||
      codexMarket?.plugins?.length !== 1 || codexEntry?.name !== 'optbrew' ||
      codexEntry?.source?.source !== 'local' || codexEntry?.source?.path !== './') {
    errors.push({ file: '.agents/plugins/marketplace.json', path: '', message: 'Invalid Codex marketplace manifest' });
  }

  return { status: errors.length ? 'invalid' : 'valid', schema_id: SCHEMA_ID, checked, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { manifest: { type: 'string' }, root: { type: 'string' } }, strict: false });
  const root = values.root ? path.resolve(values.root) : rootDir;
  let result;
  if (values.manifest) {
    const manifest = JSON.parse(await readFile(path.resolve(root, values.manifest), 'utf8'));
    const errors = validateAgentPluginManifest(manifest, values.manifest);
    result = { status: errors.length ? 'invalid' : 'valid', schema_id: SCHEMA_ID, checked: [values.manifest], errors };
  } else {
    result = await validateAllManifests(root);
  }
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'valid') process.exitCode = 1;
}

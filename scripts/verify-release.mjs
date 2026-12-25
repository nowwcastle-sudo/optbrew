import { spawnSync } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { VERSION } from '../src/config.mjs';
import { projectRoot, sha256, zipSources } from './build-release.mjs';

const productHome = 'https://nowwcastle-sudo.github.io/optbrew/';
const repositoryHome = 'https://github.com/nowwcastle-sudo/optbrew';
const description = 'Website readiness, customer journeys, and performance audit CLI and skill';
const prohibited = /(?:^|\/)(?:\.git|\.optbrew|node_modules|bundle-manifest\.json|source-lock\.json|modules)(?:\/|$)/i;
const requiredSkill = ['SKILL.md', 'agents/openai.yaml', 'references/ai-crawlers.md', 'references/manual-audit.md',
  'references/owner-telemetry.md', 'references/policies.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md'];
const requiredNpm = ['bin/optbrew.mjs', 'lib/cli.mjs', 'src/pipeline.mjs', 'skills/optbrew/SKILL.md',
  'plugin.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'PRIVACY.md', 'TERMS.md',
  '.codex-plugin/plugin.json', '.claude-plugin/plugin.json'];

export async function releaseMetadataErrors(root, version) {
  const errors = [];
  const read = name => readFile(path.join(root, name), 'utf8');
  const json = async name => JSON.parse(await read(name));
  const expect = (valid, file) => { if (!valid) errors.push({ path: file, code: 'metadata_mismatch' }); };

  const packageMetadata = await json('package.json');
  expect(version === VERSION && packageMetadata.version === version && packageMetadata.homepage === productHome, 'package.json');
  const lock = await json('package-lock.json');
  expect(lock.version === version && lock.packages?.['']?.version === version, 'package-lock.json');

  for (const file of ['plugin.json', '.codex-plugin/plugin.json']) {
    const manifest = await json(file);
    const openai = manifest.extensions?.['com.openai'];
    expect(manifest.name === 'optbrew' && manifest.version === version && manifest.description === description &&
      manifest.homepage === productHome && manifest.repository === repositoryHome &&
      openai?.release_version === version && JSON.stringify(openai?.skills) === '["./skills/optbrew"]', file);
  }
  for (const [file, skill] of [['.claude-plugin/plugin.json', './skills/optbrew'],
    ['skills/.claude-plugin/plugin.json', './optbrew']]) {
    const manifest = await json(file);
    const hasDirectoryUrls = manifest.homepage === productHome &&
      manifest.documentationUrl === repositoryHome+'#readme' && manifest.supportUrl === repositoryHome+'/issues' &&
      manifest.privacyPolicyUrl === productHome+'privacy.html' && manifest.termsOfServiceUrl === productHome+'terms.html' &&
      manifest.repository === repositoryHome;
    expect(manifest.name === 'optbrew' && manifest.displayName === 'optbrew' &&
      manifest.version === version && manifest.description === description &&
      manifest.license === 'MIT' && hasDirectoryUrls && !('icon' in manifest) &&
      JSON.stringify(manifest.skills) === JSON.stringify([skill]), file);
  }

  const claudeMarket = await json('.claude-plugin/marketplace.json');
  const claude = claudeMarket.plugins?.[0];
  expect(claudeMarket.name === 'optbrew' && claudeMarket.description?.includes(version) &&
    claudeMarket.plugins?.length === 1 && claude?.name === 'optbrew' && claude.source === './' &&
    claude.description === description, '.claude-plugin/marketplace.json');

  const codexMarket = await json('.agents/plugins/marketplace.json');
  const codex = codexMarket.plugins?.[0];
  expect(codexMarket.name === 'optbrew' && codexMarket.interface?.displayName === 'optbrew' &&
    codexMarket.plugins?.length === 1 && codex?.name === 'optbrew' &&
    codex.source?.source === 'local' && codex.source.path === './', '.agents/plugins/marketplace.json');

  const yamlFile = 'skills/optbrew/agents/openai.yaml';
  const yaml = (await read(yamlFile)).trimEnd();
  // This manifest uses three JSON-quoted YAML scalars and no other fields.
  const yamlShape = /^interface:\r?\n  display_name: "optbrew"\r?\n  short_description: ("(?:[^"\\\r\n]|\\.)+")\r?\n  default_prompt: ("(?:[^"\\\r\n]|\\.)+")$/.exec(yaml);
  expect(yamlShape && JSON.parse(yamlShape[1]).trim() && JSON.parse(yamlShape[2]).includes('$optbrew'), yamlFile);

  const installer = await read('install.ps1');
  expect(installer.includes("'optbrew@" + version + "'") && installer.includes('/v' + version + '/install.ps1'),
    'install.ps1');
  return errors;
}

export function npmPack(root, options) {
  const args = ['pack', '--ignore-scripts', '--json', ...options];
  const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  const win = process.platform === 'win32';
  const result = spawnSync(win ? process.execPath : 'npm', win ? [npmCli, ...args] : args, {
    cwd: root, encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error('npm pack failed: ' + (result.stderr || result.error?.message));
  const output = JSON.parse(result.stdout);
  return Array.isArray(output) ? output[0] : Object.values(output)[0];
}

const inspectScript = `
import hashlib
import json
import stat
import sys
import tarfile
import zipfile

files, seen = {}, set()

def record(name, data):
    folded = name.casefold()
    if folded in seen:
        raise ValueError("duplicate archive member: " + name)
    seen.add(folded)
    files[name] = hashlib.sha256(data).hexdigest()

kind, filename = sys.argv[1:]
if kind == "zip":
    with zipfile.ZipFile(filename) as archive:
        for item in archive.infolist():
            if item.is_dir() or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG):
                raise ValueError("non-file ZIP member: " + item.filename)
            record(item.filename, archive.read(item))
else:
    with tarfile.open(filename, "r:gz") as archive:
        for item in archive:
            if not item.isfile():
                raise ValueError("non-file tar member: " + item.name)
            with archive.extractfile(item) as member:
                record(item.name, member.read())
print(json.dumps(files))
`;

function inspectArchive(python, kind, filename) {
  const result = spawnSync(python, ['-c', inspectScript, kind, filename], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr || result.error?.message || 'Archive inspection failed');
  return new Map(Object.entries(JSON.parse(result.stdout)));
}

export async function verifyRelease({ root = projectRoot, dist = path.join(root, 'dist'), python = 'python' } = {}) {
  const errors = [];
  const artifact_hashes = {};
  let checked_files = 0;
  const issue = (file, code) => errors.push({ path: file, code });
  const check = async (file, action) => {
    try { await action(); }
    catch (error) { errors.push({ path: file, code: 'verification_failed', message: error.message }); }
  };

  async function verifyArchive(kind, filename, key, sources, required) {
    await check(filename, async () => {
      const actual = inspectArchive(python, kind, filename);
      checked_files += actual.size;
      artifact_hashes[key] = sha256(await readFile(filename));
      const expected = new Map(await sources());
      for (const [name, file] of expected) {
        if (!actual.has(name)) issue(name, kind + '_missing_file');
        else if (actual.get(name) !== sha256(await readFile(path.join(root, file)))) issue(name, kind + '_hash_mismatch');
      }
      for (const name of actual.keys()) {
        if (!expected.has(name) || prohibited.test(name)) issue(name, kind + '_unexpected_file');
      }
      for (const name of required) {
        if (!actual.has(name) && !expected.has(name)) issue(name, kind + '_missing_required_file');
      }
      if (kind === 'zip' && [...actual.keys()].filter(name => name.endsWith('/SKILL.md')).length !== 1) {
        issue('optbrew/SKILL.md', 'skill_count');
      }
    });
  }

  await check('package.json', async () => {
    const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    if (version !== VERSION) { issue('package.json', 'release_version_mismatch'); return; }
    await check('release metadata', async () => errors.push(...await releaseMetadataErrors(root, version)));
    for (const file of ['.claude-plugin/icon.png', 'skills/.claude-plugin/icon.png', 'PRIVACY.md', 'TERMS.md']) {
      await check(file, async () => {
        const info = await lstat(path.join(root, file)).catch(() => null);
        if (!info?.isFile()) issue(file, 'missing_required_file');
      });
    }
    for (const file of ['LICENSE']) {
      const copy = 'skills/optbrew/' + file;
      await check(copy, async () => {
        if (!(await readFile(path.join(root, file))).equals(await readFile(path.join(root, copy)))) {
          issue(copy, 'notice_bytes_mismatch');
        }
      });
    }

    const basename = path.join(dist, 'optbrew-' + version);
    await verifyArchive('zip', basename + '.zip', 'skill_zip', () => zipSources(root),
      [...requiredSkill, 'package.json', 'bin/optbrew.mjs', 'lib/cli.mjs', 'src/pipeline.mjs'].map(file => 'optbrew/' + file));

    const tarball = basename + '.tgz';
    await check(tarball, async () => {
      const exists = await lstat(tarball).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (exists) await verifyArchive('tar', tarball, 'npm_tarball', () => {
        const { files } = npmPack(root, ['--dry-run']);
        if (!Array.isArray(files) || !files.length) throw new Error('npm pack returned no file list');
        return files.map(({ path: file }) => ['package/' + file, file]);
      }, requiredNpm.map(file => 'package/' + file));
    });
  });
  return { status: errors.length ? 'invalid' : 'valid', checked_files, artifact_hashes, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let result;
  try {
    const { values } = parseArgs({ options: { dist: { type: 'string' } } });
    result = await verifyRelease({ dist: values.dist });
  } catch (error) {
    result = { status: 'invalid', checked_files: 0, artifact_hashes: {}, errors: [{ message: error.message }] };
  }
  console.log(JSON.stringify(result));
  if (result.status === 'invalid') process.exitCode = 1;
}

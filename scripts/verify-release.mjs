import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32, gunzipSync, inflateRawSync } from 'node:zlib';
import { VERSION } from '../src/config.mjs';
import { projectRoot, sha256, zipSources } from './build-release.mjs';

const productHome = 'https://optbrew.abrdns.com/';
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

export function readZipEntries(buffer) {
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocdOffset = i; break; }
  }
  if (eocdOffset === -1) throw new Error('Invalid ZIP: missing EOCD');
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let cursor = buffer.readUInt32LE(eocdOffset + 16);
  const entries = [];
  for (let i = 0; i < totalEntries; i++) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Invalid ZIP: bad central header');
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compSize = buffer.readUInt32LE(cursor + 20);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const extAttr = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;
    const mode = (extAttr >>> 16) & 0o170000;
    if (name.endsWith('/') || (mode !== 0 && mode !== 0o100000)) {
      throw new Error('non-file ZIP member: ' + name);
    }
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Invalid ZIP: bad local header');
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    const data = method === 0 ? Buffer.from(compressed)
      : method === 8 ? inflateRawSync(compressed)
      : (() => { throw new Error('Unsupported ZIP compression method: ' + method); })();
    if ((crc32(data) >>> 0) !== expectedCrc) throw new Error('ZIP CRC mismatch: ' + name);
    entries.push([name, data]);
  }
  return entries;
}

function parsePaxPath(buf) {
  let pos = 0;
  while (pos < buf.length) {
    const space = buf.indexOf(0x20, pos);
    const nl = buf.indexOf(0x0a, pos);
    if (space === -1 || nl === -1) break;
    const line = buf.subarray(space + 1, nl).toString('utf8');
    if (line.startsWith('path=')) return line.slice(5);
    pos = nl + 1;
  }
  return null;
}

export function readTarGzEntries(buffer) {
  const tar = gunzipSync(buffer);
  const entries = [];
  let offset = 0;
  let paxPath = null;
  let gnuLongName = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (header.every(byte => byte === 0)) break;
    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const sizeOctal = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
    const size = sizeOctal ? parseInt(sizeOctal, 8) : 0;
    const typeFlag = String.fromCharCode(header[156]);
    const paddedSize = Math.ceil(size / 512) * 512;
    const data = tar.subarray(offset, offset + size);
    offset += paddedSize;
    if (typeFlag === 'x') { paxPath = parsePaxPath(data); continue; }
    if (typeFlag === 'g') continue;
    if (typeFlag === 'L') { gnuLongName = data.toString('utf8').replace(/\0.*$/, ''); continue; }
    const name = paxPath ?? gnuLongName ?? (prefix ? prefix + '/' + rawName : rawName);
    paxPath = null;
    gnuLongName = null;
    if (typeFlag !== '0' && typeFlag !== '\0') throw new Error('non-file tar member: ' + name);
    entries.push([name, Buffer.from(data)]);
  }
  return entries;
}

function inspectArchive(kind, filename) {
  const bytes = readFileSync(filename);
  const entries = kind === 'zip' ? readZipEntries(bytes) : readTarGzEntries(bytes);
  const files = new Map();
  const seen = new Set();
  for (const [name, data] of entries) {
    const folded = name.toLowerCase();
    if (seen.has(folded)) throw new Error('duplicate archive member: ' + name);
    seen.add(folded);
    files.set(name, sha256(data));
  }
  return files;
}

export async function verifyRelease({ root = projectRoot, dist = path.join(root, 'dist') } = {}) {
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
      const actual = inspectArchive(kind, filename);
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
    for (const file of ['.claude-plugin/icon.png', 'PRIVACY.md', 'TERMS.md']) {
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

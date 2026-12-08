import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { releaseMetadataErrors } from '../scripts/verify-release.mjs';
import { tempDir } from './support/temp-dir.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'));

test('the Claude marketplace serves a plugin root that claude.ai accepts', async () => {
  const marketplace = await readJson('.claude-plugin/marketplace.json');
  assert.equal(marketplace.plugins.length, 1);
  const [entry] = marketplace.plugins;
  assert.match(entry.source, /^\.\/[^.]/, 'source is a relative folder inside the repository, not the repository root');
  const pluginRoot = path.join(root, entry.source);

  // claude.ai and Cowork refuse to install a plugin with a top-level bin/ directory.
  const top = await readdir(pluginRoot);
  assert.ok(!top.includes('bin'), `${entry.source} must not contain bin/`);

  const manifest = JSON.parse(await readFile(path.join(pluginRoot, '.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(manifest.name, entry.name);
  for (const skill of manifest.skills) {
    assert.ok((await stat(path.join(pluginRoot, skill, 'SKILL.md'))).isFile(), `${skill}/SKILL.md exists`);
  }
});

// The directory flags a served manifest without a version (MANIFEST_VERSION_MISSING, 0.2.0 review). The manifest's version
// overrides the entry's, so only the manifest carries it.
test('the served plugin carries the release version and the marketplace entry carries none', async () => {
  const [entry] = (await readJson('.claude-plugin/marketplace.json')).plugins;
  const manifest = await readJson(path.join(entry.source, '.claude-plugin/plugin.json'));
  assert.ok(!('version' in entry));
  assert.equal(manifest.version, (await readJson('package.json')).version);
});

// A project command can read session environment variables and same-user files, so the plugin must not receive a credential
// that only a hook can access and copy it into either boundary.
test('the served plugin exposes no Google credential setting or forwarding hook', async () => {
  const [entry] = (await readJson('.claude-plugin/marketplace.json')).plugins;
  const manifest = await readJson(path.join(entry.source, '.claude-plugin/plugin.json'));
  assert.ok(!manifest.userConfig?.google_api_key, 'the host credential store never releases a Google key to this plugin');
  await assert.rejects(stat(path.join(root, entry.source, 'hooks/hooks.json')), { code: 'ENOENT' });
  await assert.rejects(stat(path.join(root, entry.source, 'hooks/plugin-key-env.mjs')), { code: 'ENOENT' });
});

// The directory submission reads only the plugin folder (Plugin path = the marketplace source).
// Limits from https://claude.com/docs/plugins/pre-submission-checklist, checked 2026-10-15.
test('the served plugin folder meets the directory listing rules', async () => {
  const [entry] = (await readJson('.claude-plugin/marketplace.json')).plugins;
  const pluginRoot = path.join(root, entry.source);
  const manifest = await readJson(path.join(entry.source, '.claude-plugin/plugin.json'));

  const readme = await readFile(path.join(pluginRoot, 'README.md'), 'utf8');
  const words = readme.replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter(Boolean);
  assert.ok(words.length >= 40, `README.md has ${words.length} words outside code blocks; the directory needs 40`);
  assert.equal(manifest.license, 'MIT');
  for (const field of ['description', 'author', 'homepage', 'repository']) assert.ok(manifest[field], `plugin.json sets ${field}`);

  // Icon: square PNG, 512 to 2048 px, under 2 MB, read from the PNG header.
  // The icon sits at the default path; naming it in plugin.json makes the directory hold it as an unread asset.
  assert.ok(!('icon' in manifest), 'plugin.json does not name the icon');
  const icon = await readFile(path.join(pluginRoot, '.claude-plugin/icon.png'));
  assert.deepEqual([...icon.subarray(1, 4)], [0x50, 0x4e, 0x47], 'icon is a PNG');
  const [width, height] = [icon.readUInt32BE(16), icon.readUInt32BE(20)];
  assert.equal(width, height, 'icon is square');
  assert.ok(width >= 512 && width <= 2048, `icon is ${width} px`);
  assert.ok(icon.length < 2 * 1024 * 1024, 'icon is under 2 MB');

  // Files: at most 512, non-images under 256 KiB, no system files. Tracked files only, as the directory reads the commit.
  const listed = spawnSync('git', ['ls-files', '-z', '--', entry.source], { cwd: root, encoding: 'utf8' });
  const files = listed.status === 0 ? listed.stdout.split('\0').filter(Boolean) : [];
  if (!files.length) return; // not a git checkout: the size rules are checked in the repository
  assert.ok(files.length <= 512, `${files.length} files in the plugin folder`);
  for (const file of files) {
    assert.doesNotMatch(file, /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|__MACOSX)(\/|$)/i, `${file} is a system file`);
    if (/\.(png|jpe?g|gif|webp|svg|woff2?|ttf|otf)$/i.test(file)) continue;
    assert.ok((await stat(path.join(root, file))).size < 256 * 1024, `${file} is 256 KiB or larger`);
  }
});

test('release metadata accepts the current marketplace layout', async () => {
  const { version } = await readJson('package.json');
  assert.deepEqual(await releaseMetadataErrors(root, version), []);
});

async function copyReleaseMetadata() {
  const fixture = await tempDir('optbrew-release-metadata-');
  for (const file of [
    'package.json', 'package-lock.json', 'plugin.json', '.codex-plugin/plugin.json', '.claude-plugin/plugin.json',
    '.claude-plugin/marketplace.json', 'skills/.claude-plugin/plugin.json', '.agents/plugins/marketplace.json',
    'skills/optbrew/agents/openai.yaml',
  ]) {
    const target = path.join(fixture, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(root, file), target);
  }
  return fixture;
}

test('release metadata rejects a Codex marketplace with the wrong source path', async () => {
  const fixture = await copyReleaseMetadata();
  const { version } = await readJson('package.json');
  const file = '.agents/plugins/marketplace.json';
  const marketplace = await readJson(file);
  marketplace.plugins[0].source.path = './skills';
  await writeFile(path.join(fixture, file), JSON.stringify(marketplace));
  assert.deepEqual(await releaseMetadataErrors(fixture, version), [{ path: file, code: 'codex_marketplace_mismatch' }]);
});

test('release metadata rejects OpenAI skill metadata that disables implicit invocation', async () => {
  const fixture = await copyReleaseMetadata();
  const { version } = await readJson('package.json');
  const file = 'skills/optbrew/agents/openai.yaml';
  const yaml = await readFile(path.join(fixture, file), 'utf8');
  await writeFile(path.join(fixture, file), `${yaml}\npolicy:\n  allow_implicit_invocation: false\n`);
  assert.deepEqual(await releaseMetadataErrors(fixture, version), [{ path: file, code: 'openai_yaml_mismatch' }]);
});

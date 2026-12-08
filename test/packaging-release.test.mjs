import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildRelease, projectRoot } from '../scripts/build-release.mjs';
import { scanTrackedAndStaged } from '../scripts/scan-secrets.mjs';
import { npmPack, releaseMetadataErrors, verifyRelease } from '../scripts/verify-release.mjs';

const version = '1.0.0';
const read = file => readFile(path.join(projectRoot, file), 'utf8');
const run = (command, args) => spawnSync(command, args, { cwd: projectRoot, encoding: 'utf8' });

function schemaPython() {
  const preferred = 'D:/work/optbrew-venv/Scripts/python.exe';
  const candidates = existsSync(preferred) ? [preferred, 'python'] : ['python'];
  const failures = [];
  for (const executable of candidates) {
    const probe = run(executable, ['-c', 'import jsonschema']);
    if (probe.status === 0) return executable;
    failures.push(probe.error?.message ?? probe.stderr.trim());
  }
  assert.fail('Python with jsonschema is required (requirements-dev.txt). ' + failures.join(' | '));
}

test('1.0.0 package, plugin, marketplace and skill metadata agree', async () => {
  assert.equal(JSON.parse(await read('package.json')).version, version);
  assert.deepEqual(await releaseMetadataErrors(projectRoot, version), []);
  const marketplace = JSON.parse(await read('.agents/plugins/marketplace.json'));
  assert.match(marketplace.interface?.description ?? '', /1\.0\.0.*readiness/);
});

test('portable manifests validate against the checked-in schema', () => {
  const python = schemaPython();
  for (const manifest of ['plugin.json', '.codex-plugin/plugin.json']) {
    const result = run(python, ['scripts/validate-plugin.py', '--schema', 'docs/validation/plugin.schema.json',
      '--manifest', manifest]);
    assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
    assert.equal(JSON.parse(result.stdout).status, 'valid', manifest);
  }
});

test('PowerShell installer uses the 1.0.0 JSON contract and rejects Windows project scope', async () => {
  const installer = path.join(projectRoot, 'install.ps1');
  const bytes = await readFile(installer);
  assert.ok(bytes.every(byte => byte <= 0x7f), 'installer must be ASCII');
  assert.notDeepEqual(bytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
  const script = bytes.toString('ascii');
  for (const token of ['optbrew@1.0.0', '$plan.targets', '$doctor.ok']) assert.ok(script.includes(token), token);
  assert.match(script, /if \(\$Scope -eq 'project' -and .*::Win32NT\) \{\s*throw /);
  if (process.platform === 'win32') {
    const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', installer, '-Scope', 'project']);
    assert.equal(result.status, 1, result.error?.message);
    assert.match(result.stderr, /Managed project scope is not supported on Windows/);
  }
});

test('skill guide and notices ship without the legacy bundle', async () => {
  const skill = path.join(projectRoot, 'skills', 'optbrew');
  for (const legacy of ['modules', 'bundle-manifest.json', 'source-lock.json', 'scripts', 'licenses']) {
    assert.equal(existsSync(path.join(skill, legacy)), false, legacy);
  }
  assert.ok((await read('skills/optbrew/SKILL.md')).trimEnd().split(/\r?\n/).length <= 120);
  const notice = await readFile(path.join(projectRoot, 'THIRD_PARTY_NOTICES.md'));
  assert.ok(!notice.includes(0x0d), 'notice must use LF');
  assert.deepEqual(await readFile(path.join(skill, 'THIRD_PARTY_NOTICES.md')), notice);
});

test('secret scan finds no secrets in index or working tree', async () => {
  const result = await scanTrackedAndStaged({ root: projectRoot });
  assert.deepEqual(result.findings, []);
});

test('release ZIP is deterministic and both archives match checkout bytes', async () => {
  const python = schemaPython();
  const outputDir = await mkdtemp(path.join(tmpdir(), 'optbrew-release-'));
  try {
    const first = await buildRelease({ outputDir, python });
    const second = await buildRelease({ outputDir, python });
    assert.equal(first.version, version);
    assert.deepEqual(second, first);
    const archive = npmPack(projectRoot, ['--pack-destination', outputDir]);
    assert.equal(archive.filename, 'optbrew-1.0.0.tgz');
    const result = await verifyRelease({ dist: outputDir, python });
    assert.equal(result.status, 'valid', JSON.stringify(result.errors));
    assert.equal(result.checked_files, first.file_count + archive.files.length);
    assert.equal(result.artifact_hashes.skill_zip, first.hashes.skill_zip);
    assert.match(result.artifact_hashes.npm_tarball, /^[0-9a-f]{64}$/);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

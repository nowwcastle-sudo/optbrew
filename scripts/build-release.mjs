import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function listFiles(root, dir, recursive) {
  const names = [];
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const name = dir + '/' + entry.name;
    if (entry.isFile()) names.push(name);
    else if (entry.isDirectory()) {
      if (recursive) names.push(...await listFiles(root, name, true));
    } else throw new Error('Unexpected release source type: ' + name);
  }
  return names;
}

export async function zipSources(root) {
  const skillRoot = 'skills/optbrew';
  const [skill, lib, src] = await Promise.all([
    listFiles(root, skillRoot, true), listFiles(root, 'lib', false), listFiles(root, 'src', true),
  ]);
  const sources = new Map(skill.map(file => ['optbrew/' + file.slice(skillRoot.length + 1), file]));
  for (const file of ['THIRD_PARTY_NOTICES.md', 'package.json', 'bin/optbrew.mjs', ...[...lib, ...src].filter(name => name.endsWith('.mjs'))]) {
    if (sources.has('optbrew/' + file)) throw new Error('Duplicate release path: ' + file);
    sources.set('optbrew/' + file, file);
  }
  return [...sources.keys()].sort().map(name => [name, sources.get(name)]);
}

const zipScript = `
import json
import sys
from pathlib import Path
from zipfile import ZipFile, ZipInfo

root, output = map(Path, sys.argv[1:])
with ZipFile(output, "x") as archive:
    for name, source in json.load(sys.stdin):
        entry = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        entry.create_system = 3
        entry.external_attr = (0o100755 if name == "optbrew/bin/optbrew.mjs" else 0o100644) << 16
        archive.writestr(entry, (root / source).read_bytes())
`;

export function writeZip(root, sources, output, python) {
  const result = spawnSync(python, ['-c', zipScript, path.resolve(root), output], {
    input: JSON.stringify(sources), encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error('ZIP creation failed: ' + (result.stderr || result.error?.message));
}

export async function buildRelease({ root = projectRoot, outputDir = path.join(root, 'dist'), python = 'python' } = {}) {
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid package.json version');
  const sources = await zipSources(root);
  const out = path.resolve(outputDir);
  await mkdir(out, { recursive: true });
  const temporary = await mkdtemp(path.join(out, '.optbrew-zip-'));
  const candidate = path.join(temporary, 'release.zip');
  const skill_zip = path.join(out, 'optbrew-' + version + '.zip');
  try {
    writeZip(root, sources, candidate, python);
    const hash = sha256(await readFile(candidate));
    await rename(candidate, skill_zip);
    return { version, skill_zip, hashes: { skill_zip: hash }, file_count: sources.length };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { out: { type: 'string' }, 'output-dir': { type: 'string' } } });
    if (values.out !== undefined && values['output-dir'] !== undefined) {
      throw new Error('Pass either --out or --output-dir.');
    }
    console.log(JSON.stringify(await buildRelease({ outputDir: values.out ?? values['output-dir'] })));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

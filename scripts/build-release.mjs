import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32, deflateRawSync } from 'node:zlib';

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

// Fixed DOS timestamp: 2026-01-01 00:00:00 -> time=0x0000, date=((2026-1980)<<9)|(1<<5)|1 = 0x5C21.
const FIXED_DOS_TIME = 0x0000;
const FIXED_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

export function writeZip(root, sources, output) {
  const resolvedRoot = path.resolve(root);
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const [name, source] of sources) {
    const nameBytes = Buffer.from(name, 'utf8');
    const raw = readFileSync(path.resolve(resolvedRoot, source));
    const deflated = deflateRawSync(raw);
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(raw) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(FIXED_DOS_TIME, 10);
    localHeader.writeUInt16LE(FIXED_DOS_DATE, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBytes, payload);

    const isExec = name === 'optbrew/bin/optbrew.mjs' || name.endsWith('/bin/optbrew.mjs');
    const extAttr = ((isExec ? 0o100755 : 0o100644) << 16) >>> 0;
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(FIXED_DOS_TIME, 12);
    centralHeader.writeUInt16LE(FIXED_DOS_DATE, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(extAttr, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + payload.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sources.length, 8);
  eocd.writeUInt16LE(sources.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  writeFileSync(output, Buffer.concat([...localChunks, centralDir, eocd]), { flag: 'wx' });
}

export async function buildRelease({ root = projectRoot, outputDir = path.join(root, 'dist') } = {}) {
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid package.json version');
  const sources = await zipSources(root);
  const out = path.resolve(outputDir);
  await mkdir(out, { recursive: true });
  const temporary = await mkdtemp(path.join(out, '.optbrew-zip-'));
  const candidate = path.join(temporary, 'release.zip');
  const skill_zip = path.join(out, 'optbrew-' + version + '.zip');
  try {
    writeZip(root, sources, candidate);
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

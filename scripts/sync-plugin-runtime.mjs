import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const excludedRuntimeFiles = new Set(['keys.mjs', 'field-google.mjs']);

async function listMjsFiles(baseDir, currentDir = baseDir) {
  const entries = await readdir(currentDir, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = [];
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listMjsFiles(baseDir, full));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replaceAll('\\', '/');
      if (rel.endsWith('.mjs')) files.push(rel);
    }
  }
  return files.sort();
}

export async function syncPluginRuntime({ root = projectRoot, check = false } = {}) {
  const sourceDir = path.join(root, 'src');
  const targetDir = path.join(root, 'skills', 'optbrew', 'runtime', 'src');
  const expected = (await listMjsFiles(sourceDir)).filter(rel => !excludedRuntimeFiles.has(rel));
  const actual = await listMjsFiles(targetDir);

  if (check) {
    const errors = [];
    const expectedSet = new Set(expected);
    for (const rel of actual) {
      if (!expectedSet.has(rel)) errors.push({ path: rel, code: 'unexpected_runtime_file' });
    }
    for (const rel of expected) {
      const srcPath = path.join(sourceDir, rel);
      const dstPath = path.join(targetDir, rel);
      try {
        const [srcBytes, dstBytes] = await Promise.all([readFile(srcPath), readFile(dstPath)]);
        if (!srcBytes.equals(dstBytes)) errors.push({ path: rel, code: 'runtime_bytes_mismatch' });
      } catch (error) {
        errors.push({ path: rel, code: error.code === 'ENOENT' ? 'missing_runtime_file' : 'runtime_read_failed' });
      }
    }
    return { status: errors.length ? 'invalid' : 'valid', file_count: expected.length, errors };
  }

  await rm(targetDir, { recursive: true, force: true });
  for (const rel of expected) {
    const srcPath = path.join(sourceDir, rel);
    const dstPath = path.join(targetDir, rel);
    await mkdir(path.dirname(dstPath), { recursive: true });
    await writeFile(dstPath, await readFile(srcPath));
  }
  return { status: 'synced', file_count: expected.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { check: { type: 'boolean', default: false } } });
  const result = await syncPluginRuntime({ check: values.check });
  console.log(JSON.stringify(result));
  if (result.status === 'invalid') process.exitCode = 1;
}

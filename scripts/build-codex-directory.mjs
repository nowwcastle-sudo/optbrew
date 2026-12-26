// Builds the ZIP uploaded to the OpenAI plugin directory (ChatGPT and Codex): a skills-only,
// desktop-only plugin whose skill carries the same files as the GitHub Release ZIP.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { projectRoot, sha256, writeZip, zipSources } from './build-release.mjs';

const listingDir = 'docs/codex-directory';

export async function directoryManifest(root) {
  const base = JSON.parse(await readFile(path.join(root, 'plugin.json'), 'utf8'));
  const listing = JSON.parse(await readFile(path.join(root, listingDir, 'listing.json'), 'utf8'));
  return { ...base, extensions: { 'com.openai': listing } };
}

export async function buildCodexDirectory({ root = projectRoot, outputDir = path.join(root, 'dist'), python = 'python' } = {}) {
  const manifest = await directoryManifest(root);
  const out = path.resolve(outputDir);
  await mkdir(out, { recursive: true });
  const manifestFile = path.join(out, '.codex-plugin-manifest.json');
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  const sources = [
    ['optbrew/plugin.json', path.relative(root, manifestFile)],
    ['optbrew/assets/logo.png', listingDir + '/assets/logo.png'],
    ...(await zipSources(root)).map(([name, source]) => ['optbrew/skills/' + name, source]),
  ];
  const zip = path.join(out, 'optbrew-' + manifest.version + '-codex-directory.zip');
  try {
    await rm(zip, { force: true });
    writeZip(root, sources, zip, python);
  } finally {
    await rm(manifestFile, { force: true });
  }
  return { zip, sha256: sha256(await readFile(zip)), file_count: sources.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  console.log(JSON.stringify(await buildCodexDirectory({ outputDir: values.out })));
}

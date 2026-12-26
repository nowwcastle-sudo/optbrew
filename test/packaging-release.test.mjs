import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { buildCodexDirectory, directoryManifest } from '../scripts/build-codex-directory.mjs';
import { buildRelease, projectRoot } from '../scripts/build-release.mjs';
import { scanTrackedAndStaged } from '../scripts/scan-secrets.mjs';
import { npmPack, releaseMetadataErrors, verifyRelease } from '../scripts/verify-release.mjs';

const version = '1.3.0';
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

test('1.3.0 package, plugin, marketplace and skill metadata agree', async () => {
  assert.equal(JSON.parse(await read('package.json')).version, version);
  assert.deepEqual(await releaseMetadataErrors(projectRoot, version), []);
  const marketplace = JSON.parse(await read('.agents/plugins/marketplace.json'));
  assert.match(marketplace.interface?.description ?? '', /1\.3\.0.*readiness/);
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

test('plugin directory ZIP stays inside the OpenAI listing limits and carries a runnable CLI', async t => {
  const { extensions, description, version: manifestVersion } = await directoryManifest(projectRoot);
  const { interface: listing, publication, requires_local_executor } = extensions['com.openai'];
  assert.equal(manifestVersion, version);
  assert.equal(requires_local_executor, true);
  assert.ok(description.length <= 1024);
  assert.ok(listing.displayName.length <= 30 && listing.shortDescription.length <= 30);
  assert.ok(listing.longDescription.length <= 4000 && publication.translations['ko-KR'].subtitle.length <= 30);
  assert.ok(listing.defaultPrompt.length <= 3 && listing.defaultPrompt.every(prompt => prompt.length <= 128));

  const out = await mkdtemp(path.join(tmpdir(), 'optbrew-codex-directory-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  const built = await buildCodexDirectory({ outputDir: out, python: schemaPython() });
  const unzip = run(schemaPython(), ['-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', built.zip, out]);
  assert.equal(unzip.status, 0, unzip.stderr);
  const skill = path.join(out, 'optbrew', 'skills', 'optbrew');
  assert.ok(existsSync(path.join(skill, 'SKILL.md')) && existsSync(path.join(out, 'optbrew', listing.logo)));
  const cli = run(process.execPath, [path.join(skill, 'bin', 'optbrew.mjs'), '--version']);
  assert.match(cli.stdout, new RegExp(version.replaceAll('.', '\\.')), cli.stderr);
});

test('PowerShell installer uses the 1.3.0 JSON contract and rejects Windows project scope', async () => {
  const installer = path.join(projectRoot, 'install.ps1');
  const bytes = await readFile(installer);
  assert.ok(bytes.every(byte => byte <= 0x7f), 'installer must be ASCII');
  assert.notDeepEqual(bytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
  const script = bytes.toString('ascii');
  for (const token of ['optbrew@1.3.0', '$plan.targets', '$doctor.ok', '$doctor.runtime_ok']) assert.ok(script.includes(token), token);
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
  assert.equal(existsSync(path.join(skill, 'THIRD_PARTY_NOTICES.md')), false);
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
    assert.equal(archive.filename, 'optbrew-1.3.0.tgz');
    const result = await verifyRelease({ dist: outputDir, python });
    assert.equal(result.status, 'valid', JSON.stringify(result.errors));
    assert.equal(result.checked_files, first.file_count + archive.files.length);
    assert.equal(result.artifact_hashes.skill_zip, first.hashes.skill_zip);
    assert.match(result.artifact_hashes.npm_tarball, /^[0-9a-f]{64}$/);
    // Both published artifacts advertise the managed CLI. Verify a fresh host
    // receives a working executable rather than only documentation or a broken ZIP entry.
    const skillSource=path.join(projectRoot,'skills','optbrew');
    const requiredSkillFiles=await walkFiles(skillSource);
    for (const [kind, filename, extractedRoot] of [
      ['zip', 'optbrew-1.3.0.zip', 'optbrew'], ['tar', archive.filename, 'package'],
    ]) {
      const extract = path.join(outputDir, kind);
      await mkdir(extract);
      const unpack = run(python, kind === 'zip' ? ['-m', 'zipfile', '-e', path.join(outputDir, filename), extract]
        : ['-m', 'tarfile', '-e', path.join(outputDir, filename), extract]);
      assert.equal(unpack.status,0,unpack.stderr);
      const source = path.join(extract, extractedRoot);
      const cli = path.join(source, 'bin', 'optbrew.mjs');
      const unexpected = path.join(source, 'unrelated.private.txt');
      await writeFile(unexpected,'synthetic only');
      await writeFile(path.join(source,'src','unrelated.private.txt'),'synthetic only');
      await writeFile(path.join(source,'bin','unexpected-tool.mjs'),'synthetic only');
      const skillRoot=kind==='zip'?source:path.join(source,'skills','optbrew');
      await writeFile(path.join(skillRoot,'references','.env'),'synthetic only');
      await writeFile(path.join(skillRoot,'references','not-in-release.md'),'synthetic only');
      await writeFile(path.join(skillRoot,'agents','unrelated.txt'),'synthetic only');
      await mkdir(path.join(source,'lib','debug'));
      await writeFile(path.join(source,'lib','debug','unexpected.mjs'),'synthetic only');
      for (const strategy of ['copy','link']) {
        const home=path.join(outputDir,kind+'-'+strategy);
        await mkdir(home);
        const invoke=(...args)=>run(process.execPath,[cli,...args,'--home',home,'--json']);
        let call=invoke('install','--agents','codex,claude-code','--strategy',strategy);
        assert.equal(call.status,0,call.stderr);
        call=invoke('doctor','--agents','codex,claude-code');
        assert.equal(call.status,0,call.stderr);
        const doctor=JSON.parse(call.stdout);
        assert.equal(doctor.ok,true);
        assert.equal(doctor.runtime_ok,true);
        assert.ok(doctor.targets.every(target=>target.runtime_readable&&target.runtime_mode==='bundled'));
        for(const target of doctor.targets){
          assert.equal(existsSync(path.join(target.path,'unrelated.private.txt')),false);
          assert.equal(existsSync(path.join(target.path,'src','unrelated.private.txt')),false);
          assert.equal(existsSync(path.join(target.path,'bin','unexpected-tool.mjs')),false);
          assert.equal(existsSync(path.join(target.path,'references','.env')),false);
          assert.equal(existsSync(path.join(target.path,'references','not-in-release.md')),false);
          assert.equal(existsSync(path.join(target.path,'agents','unrelated.txt')),false);
          assert.equal(existsSync(path.join(target.path,'lib','debug','unexpected.mjs')),false);
          for(const file of requiredSkillFiles) assert.deepEqual(await readFile(path.join(target.path,path.relative(skillSource,file))),await readFile(file));
          const versionResult=run(process.execPath,[path.join(target.path,'bin','optbrew.mjs'),'--version']);
          assert.equal(versionResult.status,0,versionResult.stderr);
          assert.match(versionResult.stdout,/1\.3\.0/);
        }
        call=invoke('uninstall','--agents','codex,claude-code');
        assert.equal(call.status,0,call.stderr);
        assert.ok(doctor.targets.every(target=>!existsSync(target.path)));
        assert.equal(existsSync(path.join(home,'.optbrew','installs','user','bundle')),false);
        assert.equal(existsSync(path.join(home,'.optbrew','installs','user','install-record.json')),false);
      }
      // A docs-only prior registration must never be silently relabelled nor
      // shared with a new target. Both the record and legacy skill stay intact.
      const oldHome=path.join(outputDir,kind+'-legacy');
      const managed=path.join(oldHome,'.optbrew','installs','user'), bundle=path.join(managed,'bundle');
      const oldTarget=path.join(oldHome,'.agents','skills','optbrew');
      await mkdir(bundle,{recursive:true});await writeFile(path.join(bundle,'SKILL.md'),'# Legacy fixture');
      await mkdir(path.dirname(oldTarget),{recursive:true});
      await symlink(bundle,oldTarget,process.platform==='win32'?'junction':'dir');
      const record=path.join(managed,'install-record.json');
      const before=JSON.stringify({schema_version:'1.2.2',release_version:'1.2.2',scope:'user',scope_root:oldHome,targets:[{agent:'codex',path:oldTarget,strategy:'link'}]});
      await writeFile(record,before);
      for(const extra of [['--dry-run'],[]]){
        const refused=run(process.execPath,[cli,'install','--agents','codex,claude-code','--home',oldHome,...extra,'--json']);
        assert.notEqual(refused.status,0);assert.match(refused.stderr,/no complete bundled runtime/);
        assert.equal(await readFile(record,'utf8'),before);
        assert.equal(existsSync(path.join(oldHome,'.claude','skills','optbrew')),false);
      }
      const oldDoctor=run(process.execPath,[cli,'doctor','--agents','codex','--home',oldHome,'--json']);
      assert.equal(JSON.parse(oldDoctor.stdout).runtime_ok,false);
      // A linked documentation subtree must fail even on preflight. Use a
      // junction on Windows so the test does not demand symlink privileges.
      const refs=path.join(skillRoot,'references'), moved=refs+'-fixture';
      await rename(refs,moved);await symlink(moved,refs,process.platform==='win32'?'junction':'dir');
      const linkHome=path.join(outputDir,kind+'-linked');
      await mkdir(linkHome);
      const rejected=run(process.execPath,[cli,'install','--agents','codex','--home',linkHome,'--dry-run','--json']);
      assert.notEqual(rejected.status,0);assert.match(rejected.stderr,/Linked or invalid package member/);
      await unlink(refs);await rename(moved,refs);
      // Invoke the package's installer module directly so a linked bin parent
      // cannot bypass the test via Node's executable-module realpath behavior.
      const bin=path.join(source,'bin'), binMoved=bin+'-fixture';
      await rename(bin,binMoved);await symlink(binMoved,bin,process.platform==='win32'?'junction':'dir');
      const moduleUrl=pathToFileURL(path.join(source,'lib','installer.mjs')).href;
      const script='import {install} from '+JSON.stringify(moduleUrl)+'; await install({agents:["codex"],home:process.argv[1],dryRun:true});';
      const binRejected=run(process.execPath,['--input-type=module','-e',script,linkHome]);
      assert.notEqual(binRejected.status,0);assert.match(binRejected.stderr,/Linked or invalid package member/);
      await unlink(bin);await rename(binMoved,bin);
      // A nested runtime link aborts during staging; the target is absent and
      // retry succeeds after correcting the isolated extracted fixture.
      const nested=path.join(source,'src','untrusted-fixture'), external=path.join(outputDir,kind+'-outside');
      await mkdir(external);await writeFile(path.join(external,'not-runtime.mjs'),'synthetic');
      await symlink(external,nested,process.platform==='win32'?'junction':'dir');
      const failHome=path.join(outputDir,kind+'-recovery');await mkdir(failHome);
      const installArgs=[cli,'install','--agents','codex','--home',failHome,'--strategy','copy','--json'];
      const failed=run(process.execPath,installArgs);assert.notEqual(failed.status,0);assert.match(failed.stderr,/Linked file in runtime bundle/);
      assert.equal(existsSync(path.join(failHome,'.agents','skills','optbrew')),false);
      const remaining=await readdir(path.join(failHome,'.optbrew','installs','user'));
      assert.ok(!remaining.some(name=>name.startsWith('copy-')));
      await unlink(nested);
      const retry=run(process.execPath,installArgs);assert.equal(retry.status,0,retry.stderr);
      const cleanup=run(process.execPath,[cli,'uninstall','--agents','codex','--home',failHome,'--json']);assert.equal(cleanup.status,0,cleanup.stderr);
    }

  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

async function walkFiles(dir) {
  const results = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...await walkFiles(full));
    else results.push(full);
  }
  return results;
}

test('Claude plugin directory bundle meets allowlist, compliance, and icon rules', async () => {
  const skillsDir = path.join(projectRoot, 'skills');
  const top = await readdir(skillsDir);
  for (const forbidden of ['bin', 'package.json', 'package-lock.json', 'hooks', '.mcp.json']) {
    assert.ok(!top.includes(forbidden), `skills/ must not contain ${forbidden}`);
  }

  const allFiles = await walkFiles(skillsDir);
  assert.ok(allFiles.length <= 512, `Expected <= 512 files in skills/, found ${allFiles.length}`);
  const allowed = /^(?:LICENSE|.*\.(?:md|txt|json|ya?ml|png|jpe?g|gif|webp|ico))$/i;
  const globalForbidden = [
    /OPTBREW_GOOGLE_API_KEY/,
    /GOOGLE_API_KEY/,
    /credentials\.json/,
    /key set google/i,
    /chromeuxreport\.googleapis\.com/,
    /pagespeedonline\.googleapis\.com/,
    /\bnpx\b/,
    /\birm\b[\s\S]{0,120}\|\s*iex/,
  ];
  const autoRefusedForbidden = [
    /\binstall(?:ed|ing|er|s)?\b/i,
    /\bdownload(?:ed|ing|s)?\b/i,
    /\bnpm\b/i,
    /\.env\b/i,
    /\.mcp\.json\b/i,
  ];
  let nonImageBytes = 0;
  for (const file of allFiles) {
    assert.doesNotMatch(file, /(?:^|[\\/])(?:\.DS_Store|Thumbs\.db|desktop\.ini|__MACOSX)(?:$|[\\/])/i, file);
    assert.match(path.basename(file), allowed, `Disallowed file type in skills/: ${path.relative(projectRoot, file)}`);
    if (/\.(png|jpe?g|gif|webp|ico)$/i.test(file)) continue;
    const info = await stat(file);
    assert.ok(info.size < 256 * 1024, `${file} exceeds 256 KiB (${info.size})`);
    nonImageBytes += info.size;
    const text = await readFile(file, 'utf8');
    const rel = path.relative(projectRoot, file).replaceAll('\\', '/');
    for (const pattern of globalForbidden) {
      assert.doesNotMatch(text, pattern, `${rel} matched ${pattern}`);
    }
    if (rel !== 'skills/optbrew/LICENSE' && rel !== 'skills/.claude-plugin/plugin.json') {
      for (const pattern of autoRefusedForbidden) {
        assert.doesNotMatch(text, pattern, `${rel} matched AUTO_REFUSED pattern ${pattern}`);
      }
    }
    if (rel.startsWith('skills/optbrew/') && rel !== 'skills/optbrew/LICENSE') {
      assert.doesNotMatch(text, /https?:\/\//i, `${rel} must not contain external URLs`);
      assert.doesNotMatch(text, /\bREADME\b/i, `${rel} must not reference README`);
    }
  }
  assert.ok(nonImageBytes < 500 * 1024, `Non-image files in skills/ exceed 500 KiB (${nonImageBytes})`);

  const docForbidden = [
    /ego-browser/,
    /browser-skill/,
    /\bbsk\b/,
    /\baside\b/,
    /search\.google\.com\/search-console/,
    /searchadvisor\.naver\.com/,
  ];
  for (const doc of ['skills/optbrew/SKILL.md', 'skills/optbrew/references/owner-telemetry.md', 'skills/README.md']) {
    const text = await read(doc);
    for (const pattern of docForbidden) {
      assert.doesNotMatch(text, pattern, `${doc} matched ${pattern}`);
    }
  }

  const skillsReadme = await read('skills/README.md');
  const readmeWords = skillsReadme.replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter(Boolean);
  assert.ok(readmeWords.length >= 40, `skills/README.md has ${readmeWords.length} words`);
  assert.doesNotMatch(skillsReadme, /\]\(\.\.\//, 'skills/README.md must not link outside skills/');

  const servedManifest = JSON.parse(await read('skills/.claude-plugin/plugin.json'));
  assert.equal(servedManifest.version, version);
  assert.equal(servedManifest.license, 'MIT');
  for (const key of ['description', 'author', 'homepage', 'repository', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl']) {
    assert.ok(servedManifest[key], `skills/.claude-plugin/plugin.json missing ${key}`);
  }
  for (const omitted of ['icon', 'userConfig', 'hooks']) {
    assert.ok(!(omitted in servedManifest), `skills/.claude-plugin/plugin.json must not declare ${omitted}`);
  }

  const skillsIcon = await readFile(path.join(projectRoot, 'skills/.claude-plugin/icon.png'));
  const rootIcon = await readFile(path.join(projectRoot, '.claude-plugin/icon.png'));
  assert.deepEqual(skillsIcon, rootIcon, 'root and skills icons must match');
  assert.deepEqual([...skillsIcon.subarray(1, 4)], [0x50, 0x4e, 0x47], 'icon must be PNG');
  const [width, height] = [skillsIcon.readUInt32BE(16), skillsIcon.readUInt32BE(20)];
  assert.equal(width, height, 'icon must be square');
  assert.ok(width >= 512 && width <= 2048, `icon dimensions out of range: ${width}x${height}`);
  assert.ok(skillsIcon.length < 2 * 1024 * 1024, 'icon must be under 2 MB');
});

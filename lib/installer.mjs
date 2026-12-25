import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, cp, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, rmdir, symlink, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../src/config.mjs';
import { findChromePath } from '../src/render.mjs';
import { resolveTargets, scopePaths } from './paths.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const defaultBundle = join(packageRoot, 'skills', 'optbrew');
const usage = message => Object.assign(new Error(message), { exitCode: 2 });
const missing = error => error.code === 'ENOENT';
const outside = path => path === '..' || path.startsWith('..' + sep) || isAbsolute(path);
const stat = path => lstat(path).catch(error => { if (!missing(error)) throw error; return null; });

async function rejectLinkedAncestors(scopeRoot, target, project) {
  if (outside(relative(scopeRoot, target)) || target === scopeRoot) throw new Error('Target escapes install scope');
  const uid = project ? process.geteuid?.() : null;
  if (project && uid == null) throw usage('Project scope requires POSIX owner checks');
  let current = parse(scopeRoot).root;
  let parent = await lstat(current);
  for (const part of relative(current, dirname(target)).split(sep).filter(Boolean)) {
    const childPath = join(current, part);
    const child = await stat(childPath);
    if (project && (parent.mode & 0o022) &&
        (!(parent.mode & 0o1000) || child?.uid !== uid || ![0, uid].includes(parent.uid))) {
      throw new Error('Project ancestor is shared: ' + current);
    }
    if (!child) break;
    if (child.isSymbolicLink() || !child.isDirectory()) throw new Error('Linked or invalid install ancestor: ' + childPath);
    if (project && !outside(relative(scopeRoot, childPath)) && (child.uid !== uid || (child.mode & 0o022))) {
      throw new Error('Project directory is not owner-exclusive: ' + childPath);
    }
    current = childPath;
    parent = child;
  }
}

function context(options) {
  const { scope = 'user', platform = process.platform } = options;
  if (scope === 'project' && (process.platform === 'win32' || platform === 'win32')) {
    throw usage('Windows project scope is unavailable. Use --scope user or the host native installer.');
  }
  const location = { ...options, scope };
  let scopeRoot, managedRoot, selected;
  try {
    ({ scopeRoot, managedRoot } = scopePaths(location));
    selected = options.agents === undefined ? null : resolveTargets(location);
  } catch (error) { throw usage(error.message); }
  const recordPath = join(managedRoot, 'install-record.json');
  const bundle = join(managedRoot, 'bundle');
  const lock = managedRoot + '.lock';
  const guard = path => rejectLinkedAncestors(scopeRoot, path, scope === 'project');
  const targetsFor = rows => selected ?? rows;

  async function load() {
    await guard(recordPath);
    const info = await stat(recordPath);
    if (!info) return null;
    if (!info.isFile()) throw new Error('Invalid install record file');
    const record = JSON.parse(await readFile(recordPath, 'utf8'));
    if (![VERSION, '1.2.3', '1.2.2', '1.2.1', '1.2.0', '1.1.0', '1.0.0'].includes(record?.schema_version) || record.release_version !== record.schema_version || record.scope !== scope ||
        record.scope_root !== scopeRoot || !Array.isArray(record.targets)) throw new Error('Invalid install record');
    if (record.targets.length) {
      const expected = resolveTargets({ ...location, agents: record.targets.map(row => row.agent) });
      for (const [index, row] of record.targets.entries()) {
        if (row.path !== expected[index].path || !['copy', 'link'].includes(row.strategy)) {
          throw new Error('Invalid registered target');
        }
      }
    }
    return record;
  }
  async function save(targets) {
    const record = { schema_version: VERSION, release_version: VERSION, scope, scope_root: scopeRoot, targets };
    const temp = join(managedRoot, randomUUID() + '.tmp');
    await guard(recordPath);
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(record, null, 2) + '\n', 'utf8'); }
      finally { await file.close(); }
      await rename(temp, recordPath);
    } finally { await rm(temp, { force: true }); }
    return record;
  }
  async function locked(action) {
    await guard(lock);
    await mkdir(dirname(lock), { recursive: true, mode: 0o700 });
    await guard(lock);
    const file = await open(lock, 'wx', 0o600);
    try { return await action(); }
    finally { await file.close(); await guard(lock); await unlink(lock); }
  }
  async function inspect(target, registered) {
    await guard(target.path);
    const info = await stat(target.path);
    let owned = false;
    if (registered?.strategy === 'link' && info?.isSymbolicLink()) {
      await guard(bundle);
      if ((await stat(bundle))?.isDirectory()) {
        const actual = await realpath(target.path).catch(error => { if (!missing(error)) throw error; return null; });
        owned = actual === await realpath(bundle);
      }
    }
    if (registered?.strategy === 'copy' && info?.isDirectory()) {
      owned = Boolean((await stat(join(target.path, 'SKILL.md')))?.isFile());
    }
    return { exists: Boolean(info), owned };
  }
  return { selected, targetsFor, managedRoot, recordPath, bundle, guard, load, save, locked, inspect };
}

async function skillReadable(root) {
  const skill = join(root, 'SKILL.md');
  if (!(await stat(skill))?.isFile()) return false;
  try { await access(skill, constants.R_OK); return true; }
  catch { return false; }
}

async function packageMember(root, relativePath, type, optional = false) {
  const segments = relativePath.split(sep).filter(Boolean);
  const rootReal = await realpath(root);
  let current = root;
  for (const [index, segment] of segments.entries()) {
    if (segment === '.' || segment === '..' || isAbsolute(segment)) throw new Error('Invalid package member');
    current = join(current, segment);
    const info = await stat(current);
    if (!info) {
      if (optional) return null;
      throw new Error('Missing package member: ' + relativePath);
    }
    if (info.isSymbolicLink() || (index < segments.length - 1 && !info.isDirectory())) {
      throw new Error('Linked or invalid package member: ' + relativePath);
    }
    if (index === segments.length - 1 && (type === 'directory' ? !info.isDirectory() : !info.isFile())) {
      throw new Error('Invalid package member type: ' + relativePath);
    }
    if (outside(relative(rootReal, await realpath(current)))) throw new Error('Package member escapes bundle: ' + relativePath);
  }
  return current;
}

async function runtimeReadable(root) {
  try {
    const physical = await realpath(root);
    for (const file of ['bin/optbrew.mjs', 'lib/cli.mjs', 'src/config.mjs', 'package.json']) {
      const candidate = await packageMember(physical, file.split('/').join(sep), 'file', true);
      if (!candidate) return false;
      await access(candidate, constants.R_OK);
    }
    return true;
  } catch { return false; }
}

async function runtimeVersion(root) {
  if (!await runtimeReadable(root)) return null;
  try {
    const metadata = JSON.parse(await readFile(join(await realpath(root), 'package.json'), 'utf8'));
    return metadata.name === 'optbrew' && typeof metadata.version === 'string' ? metadata.version : null;
  } catch { return null; }
}

async function copyDirectory(source, destination) {
  await cp(source, destination, {
    recursive: true, force: false, errorOnExist: true,
    async filter(path) {
      if ((await lstat(path)).isSymbolicLink()) throw new Error('Linked file in skill bundle: ' + basename(path));
      return true;
    },
  });
}

export async function install(options = {}) {
  const ctx = context(options);
  if (!ctx.selected) throw usage('--agents is required');
  const { strategy = 'link', dryRun = false } = options;
  if (!['link', 'copy'].includes(strategy)) throw usage('Invalid --strategy');
  // Both the npm package and the flattened native ZIP are self-contained.
  // The default package layout is trusted only after each ancestor is checked.
  const custom = options.bundleRoot != null;
  const publicSkillFiles = ['SKILL.md', 'LICENSE', 'agents/openai.yaml', 'references/ai-crawlers.md', 'references/manual-audit.md',
    'references/owner-telemetry.md', 'references/policies.md'];
  let source;
  let packageBase;
  if (custom) source = resolve(options.bundleRoot);
  else {
    packageBase = await realpath(packageRoot);
    const nested = await packageMember(packageBase, 'skills', 'directory', true);
    source = nested ? await packageMember(packageBase, join('skills', 'optbrew'), 'directory') : packageBase;
    const metadataPath = await packageMember(packageBase, 'package.json', 'file');
    let metadata;
    try { metadata = JSON.parse(await readFile(metadataPath, 'utf8')); }
    catch { throw new Error('Optbrew runtime package metadata is unreadable'); }
    if (metadata.name !== 'optbrew' || metadata.version !== VERSION) throw new Error('Optbrew runtime bundle version is invalid');
    await packageMember(packageBase, join('bin', 'optbrew.mjs'), 'file');
    await packageMember(packageBase, 'lib', 'directory');
    await packageMember(packageBase, 'src', 'directory');
    await packageMember(packageBase, 'THIRD_PARTY_NOTICES.md', 'file');
    for (const name of publicSkillFiles) await packageMember(source, name.split('/').join(sep), 'file');
  }
  if (!(await stat(source))?.isDirectory() || !await skillReadable(source)) throw new Error('Skill bundle is unreadable');

  async function copyBundle(destination) {
    if (custom) {
      for (const entry of await readdir(source)) await copyDirectory(join(source, entry), join(destination, entry));
      return;
    }
    // The released skill uses only these public assets. Do not copy extra
    // files, notes, secrets, subtree links or arbitrary content left in an extraction.
    for (const entry of publicSkillFiles) {
      const rel = entry.split('/').join(sep);
      const from = await packageMember(source, rel, 'file');
      const to = join(destination, rel);
      await mkdir(dirname(to), { recursive: true, mode: 0o700 });
      await copyDirectory(from, to);
    }
    for (const entry of ['package.json', 'THIRD_PARTY_NOTICES.md']) {
      await copyDirectory(await packageMember(packageBase, entry, 'file'), join(destination, entry));
    }
    // The ZIP contract includes exactly bin/optbrew.mjs, flat lib/*.mjs,
    // and recursive src/*.mjs. Do not traverse unrelated lib subdirectories.
    async function copyRuntime(relativePath, recursive = true) {
      const from = join(packageBase, relativePath), to = join(destination, relativePath);
      const info = await lstat(from);
      if (info.isSymbolicLink()) throw new Error('Linked file in runtime bundle: ' + relativePath);
      if (info.isDirectory()) {
        await packageMember(packageBase, relativePath, 'directory');
        await mkdir(to, { mode: 0o700 });
        for (const entry of await readdir(from, { withFileTypes: true })) {
          if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
          if (entry.isSymbolicLink()) throw new Error('Linked file in runtime bundle: ' + entry.name);
          if ((entry.isDirectory() && recursive) || (entry.isFile() && entry.name.endsWith('.mjs'))) {
            await copyRuntime(join(relativePath, entry.name), recursive);
          }
        }
      } else if (info.isFile() && relativePath.endsWith('.mjs')) {
        await copyDirectory(await packageMember(packageBase, relativePath, 'file'), to);
      } else throw new Error('Invalid runtime bundle file: ' + relativePath);
    }
    await mkdir(join(destination, 'bin'), { mode: 0o700 });
    await copyRuntime(join('bin', 'optbrew.mjs'));
    await copyRuntime('lib', false);
    await copyRuntime('src');
    if (await runtimeVersion(destination) !== VERSION) throw new Error('Copied runtime bundle is incomplete or has the wrong version');
  }

  async function apply() {
    const record = await ctx.load();
    const rows = record?.targets ?? [];
    const pending = [];
    const legacyMessage = 'Existing managed skill has no complete bundled runtime for this release. Keep it with the standalone CLI, or review uninstall and run a fresh install. No records or targets were changed.';
    if (!custom) {
      if (record && rows.length && record.release_version !== VERSION) throw new Error(legacyMessage);
      // Check all recorded paths before a new save could relabel an unselected
      // older or incomplete target. Missing selected paths may be repaired,
      // but changed ownership and an incomplete present runtime are refused.
      for (const row of rows) {
        const { exists, owned } = await ctx.inspect(row, row);
        if (exists && (!owned || await runtimeVersion(row.path) !== VERSION)) throw new Error(legacyMessage);
      }
      if (strategy === 'link') {
        const shared = await stat(ctx.bundle);
        if (shared && (!shared.isDirectory() || await runtimeVersion(ctx.bundle) !== VERSION)) throw new Error(legacyMessage);
      }
    }
    for (const target of ctx.selected) {
      const saved = rows.find(row => row.agent === target.agent);
      const { exists, owned } = await ctx.inspect(target, saved);
      if (exists && !owned) throw new Error('Unmanaged target exists: ' + target.path);
      if (saved && saved.strategy !== strategy) throw new Error('Uninstall the registered target before changing its strategy');
      if (!custom && exists && owned && await runtimeVersion(target.path) !== VERSION) throw new Error(legacyMessage);
      if (!exists) pending.push({ agent: target.agent, path: target.path, strategy });
    }
    if (dryRun) return { status: 'dry_run', targets: pending, runtime_mode: custom ? 'provided_skill_only' : 'bundled' };
    if (!pending.length) return { status: 'unchanged', record, runtime_mode: custom ? 'provided_skill_only' : 'bundled' };
    if (!record && await stat(ctx.bundle)) throw new Error('Unmanaged skill bundle exists');
    await mkdir(ctx.managedRoot, { recursive: true, mode: 0o700 });
    await ctx.guard(ctx.bundle);
    let savedRecord = record ?? await ctx.save(rows);
    if (strategy === 'link' && !await stat(ctx.bundle)) {
      const stage = join(ctx.managedRoot, 'bundle-' + randomUUID());
      try { await mkdir(stage, { mode: 0o700 }); await copyBundle(stage); await rename(stage, ctx.bundle); }
      finally { await rm(stage, { recursive: true, force: true }); }
    }
    if (strategy === 'link' && (!(await stat(ctx.bundle))?.isDirectory() || !await skillReadable(ctx.bundle))) {
      throw new Error('Managed skill bundle is unreadable');
    }
    for (const target of pending) {
      await mkdir(dirname(target.path), { recursive: true, mode: 0o755 });
      await ctx.guard(target.path);
      if (await stat(target.path)) throw new Error('Unmanaged target exists: ' + target.path);
      let created = false;
      const stage = join(ctx.managedRoot, 'copy-' + randomUUID());
      try {
        if (strategy === 'link') {
          await symlink(ctx.bundle, target.path, process.platform === 'win32' ? 'junction' : 'dir');
          created = true;
        } else {
          await ctx.guard(stage);
          await mkdir(stage, { mode: 0o700 });
          await copyBundle(stage);
          await ctx.guard(target.path);
          if (await stat(target.path)) throw new Error('Unmanaged target appeared during staging: ' + target.path);
          await rename(stage, target.path);
          created = true;
        }
        const nextRows = rows.some(row => row.agent === target.agent) ? rows : [...rows, target];
        savedRecord = await ctx.save(nextRows);
        if (!rows.some(row => row.agent === target.agent)) rows.push(target);
      } catch (error) {
        try {
          if (created) {
            await ctx.guard(target.path);
            if (strategy === 'link') await unlink(target.path);
            else await rm(target.path, { recursive: true });
          }
          await ctx.guard(stage);
          await rm(stage, { recursive: true, force: true });
        } catch (cleanup) {
          throw new Error('Installation interrupted and cleanup requires inspection: ' + target.path + ' or ' + stage + '. No automatic overwrite. ' + cleanup.message, { cause: error });
        }
        throw error;
      }
    }
    return { status: 'installed', record: savedRecord, runtime_mode: custom ? 'provided_skill_only' : 'bundled' };
  }
  return dryRun ? apply() : ctx.locked(apply);
}

export async function uninstall(options = {}) {
  const ctx = context(options);
  const dryRun = Boolean(options.dryRun);
  async function apply() {
    const record = await ctx.load();
    if (!record) return { status: 'unchanged', removed: [] };
    const selected = new Set(ctx.targetsFor(record.targets).map(row => row.agent));
    const remove = record.targets.filter(row => selected.has(row.agent));
    for (const target of remove) {
      const { exists, owned } = await ctx.inspect(target, target);
      if (exists && !owned) throw new Error('Registered target ownership changed: ' + target.path);
    }
    if (dryRun) return { status: 'dry_run', targets: remove };
    for (const target of remove) {
      const { exists, owned } = await ctx.inspect(target, target);
      if (!exists) continue;
      if (!owned) throw new Error('Registered target ownership changed: ' + target.path);
      if (target.strategy === 'link') await unlink(target.path);
      else await rm(target.path, { recursive: true });
    }
    const remaining = record.targets.filter(row => !selected.has(row.agent));
    if (remaining.length) await ctx.save(remaining);
    else {
      await ctx.guard(ctx.bundle);
      const bundle = await stat(ctx.bundle);
      if (bundle && !bundle.isDirectory()) throw new Error('Invalid managed skill bundle');
      if (bundle) await rm(ctx.bundle, { recursive: true });
      await ctx.guard(ctx.recordPath);
      await unlink(ctx.recordPath);
      await rmdir(ctx.managedRoot).catch(error => { if (error.code !== 'ENOTEMPTY') throw error; });
    }
    return { status: remove.length ? 'uninstalled' : 'unchanged', removed: remove.map(row => row.path), remaining };
  }
  if (dryRun || !await ctx.load()) return apply();
  return ctx.locked(apply);
}

export async function doctor(options = {}) {
  const ctx = context(options);
  if (!ctx.selected) throw usage('--agents is required');
  const node_version = options.nodeVersion ?? process.versions.node;
  const [major, minor] = node_version.split('.').map(Number);
  const node_ok = major > 22 || (major === 22 && minor >= 4);
  const record = await ctx.load();
  const targets = await Promise.all(ctx.selected.map(async target => {
    const row = record?.targets.find(item => item.agent === target.agent);
    const { exists, owned } = await ctx.inspect(target, row);
    const skill_readable = owned && await skillReadable(target.path);
    const runtime_readable = skill_readable && await runtimeReadable(target.path);
    const runtime_version = runtime_readable ? await runtimeVersion(target.path) : null;
    const runtime_mode = runtime_version === VERSION ? 'bundled' : runtime_version ? 'bundled_other_version' : 'external_cli_required';
    return { agent: target.agent, path: target.path, file_present: exists, registered: Boolean(row), skill_readable,
      runtime_readable, runtime_version, runtime_mode, ok: owned && skill_readable };
  }));
  const chromePath = findChromePath(options.env);
  return { ok: node_ok && targets.every(row => row.ok), node_version, node_ok, targets,
    runtime_ok: node_ok && targets.every(row => row.runtime_mode === 'bundled'),
    chrome: { available: Boolean(chromePath), path: chromePath ?? null } };
}

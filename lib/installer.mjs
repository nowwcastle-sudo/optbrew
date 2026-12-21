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
    if (![VERSION, '1.2.2', '1.2.1', '1.2.0', '1.1.0', '1.0.0'].includes(record?.schema_version) || record.release_version !== record.schema_version || record.scope !== scope ||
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
  // A managed install from npm has a nested documentation skill; the standalone
  // ZIP deliberately flattens that skill to the package root alongside its CLI.
  // Never copy the entire parent package or arbitrary directory contents from ZIP.
  const custom = options.bundleRoot !== undefined;
  const source = resolve(custom ? options.bundleRoot : (await skillReadable(defaultBundle) ? defaultBundle : packageRoot));
  if (!(await stat(source))?.isDirectory() || !await skillReadable(source)) throw new Error('Skill bundle is unreadable');
  if (!custom) {
    const metadata = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
    if (metadata.name !== 'optbrew' || metadata.version !== VERSION || !(await stat(join(packageRoot, 'bin', 'optbrew.mjs')))?.isFile()) {
      throw new Error('Optbrew runtime bundle is unreadable');
    }
  }
  async function copyBundle(destination) {
    const allowedSkillEntries = ['SKILL.md', 'LICENSE', 'agents', 'references'];
    const entries = custom ? await readdir(source) : allowedSkillEntries;
    for (const entry of entries) {
      if (custom || await stat(join(source, entry))) await copyDirectory(join(source, entry), join(destination, entry));
    }
    if (!custom) {
      for (const entry of ['package.json', 'THIRD_PARTY_NOTICES.md']) await copyDirectory(join(packageRoot, entry), join(destination, entry));
      // Match the published executable layout: only .mjs files in lib/src and
      // the exact CLI entrypoint, not other package files or linked paths.
      async function copyRuntime(relativePath) {
        const from = join(packageRoot, relativePath), to = join(destination, relativePath);
        const info = await lstat(from);
        if (info.isSymbolicLink()) throw new Error('Linked file in runtime bundle: ' + relativePath);
        if (info.isDirectory()) {
          await mkdir(to, { mode: 0o700 });
          for (const entry of await readdir(from)) {
            if (!entry.startsWith('.') && entry !== 'node_modules') await copyRuntime(join(relativePath, entry));
          }
        } else if (info.isFile() && relativePath.endsWith('.mjs')) {
          await copyDirectory(from, to);
        } else if (info.isFile()) {
          // A non-runtime file is not part of the exported package executable.
          return;
        } else throw new Error('Invalid runtime bundle file: ' + relativePath);
      }
      await mkdir(join(destination, 'bin'), { mode: 0o700 });
      await copyRuntime(join('bin', 'optbrew.mjs'));
      for (const entry of ['lib', 'src']) await copyRuntime(entry);
    }
  }

  async function apply() {
    const record = await ctx.load();
    const rows = record?.targets ?? [];
    const pending = [];
    for (const target of ctx.selected) {
      const saved = rows.find(row => row.agent === target.agent);
      const { exists, owned } = await ctx.inspect(target, saved);
      if (exists && !owned) throw new Error('Unmanaged target exists: ' + target.path);
      if (saved && saved.strategy !== strategy) throw new Error('Uninstall the registered target before changing its strategy');
      if (!exists) pending.push({ agent: target.agent, path: target.path, strategy });
    }
    if (dryRun) return { status: 'dry_run', targets: pending };
    if (!pending.length) return { status: 'unchanged', record };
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
      if (strategy === 'link') {
        await symlink(ctx.bundle, target.path, process.platform === 'win32' ? 'junction' : 'dir');
      } else {
        // Claim an empty target before copying, so an existing host directory cannot be overwritten.
        await mkdir(target.path, { mode: 0o700 });
      }
      try {
        if (strategy === 'copy') {
          await copyBundle(target.path);
        }
        const existing = rows.find(row => row.agent === target.agent);
        if (!existing) rows.push(target);
        savedRecord = await ctx.save(rows);
      } catch (error) {
        await ctx.guard(target.path);
        if (strategy === 'link') await unlink(target.path);
        else await rm(target.path, { recursive: true });
        throw error;
      }
    }
    return { status: 'installed', record: savedRecord };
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
    const runtime_readable = skill_readable && (await Promise.all(
      ['bin/optbrew.mjs', 'lib/cli.mjs', 'src/config.mjs', 'package.json'].map(file => stat(join(target.path, file)))
    )).every(info => info?.isFile());
    return { agent: target.agent, path: target.path, file_present: exists, registered: Boolean(row), skill_readable,
      runtime_readable, runtime_mode: runtime_readable ? 'bundled' : 'external_cli_required', ok: owned && skill_readable };
  }));
  const chromePath = findChromePath(options.env);
  return { ok: node_ok && targets.every(row => row.ok), node_version, node_ok, targets,
    runtime_ok: node_ok && targets.every(row => row.runtime_readable),
    chrome: { available: Boolean(chromePath), path: chromePath ?? null } };
}

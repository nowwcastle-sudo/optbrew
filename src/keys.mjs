import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const keyDir = home => join(home, '.optbrew');
const keyPath = home => join(keyDir(home), 'credentials.json');
const keyHome = env => (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir();
const clean = value => typeof value === 'string' ? value.trim() : '';

export async function resolveGoogleKey({ env = process.env, home = keyHome(env) } = {}) {
  for (const source of ['OPTBREW_GOOGLE_API_KEY', 'GOOGLE_API_KEY']) {
    const apiKey = clean(env[source]);
    if (apiKey) return { apiKey, source };
  }
  try {
    const { google } = JSON.parse(await readFile(keyPath(home), 'utf8'));
    const apiKey = clean(typeof google === 'string' ? google : google?.api_key);
    if (apiKey) return { apiKey, source: 'credentials.json' };
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not read Google credentials');
  }
  return { apiKey: null, source: null };
}

function status({ apiKey, source }) {
  return {
    present: Boolean(apiKey),
    source,
    sha256_8: apiKey ? createHash('sha256').update(apiKey).digest('hex').slice(0, 8) : null,
  };
}

export async function keyStatus(options) {
  return status(await resolveGoogleKey(options));
}

export async function setGoogleKey({ apiKey, env = process.env, home = keyHome(env) }) {
  const key = clean(apiKey);
  if (!key || /\s/.test(key)) throw new Error('Invalid Google API key');
  await mkdir(keyDir(home), { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') await chmod(keyDir(home), 0o700);
  const temp = join(keyDir(home), 'credentials-' + randomUUID() + '.tmp');
  try {
    await writeFile(temp, JSON.stringify({ google: { api_key: key, updated_at: new Date().toISOString() } }) + '\n',
      { mode: 0o600, flag: 'wx' });
    await rename(temp, keyPath(home));
  } finally {
    await rm(temp, { force: true });
  }
  return status({ apiKey: key, source: 'credentials.json' });
}

export async function removeGoogleKey({ env = process.env, home = keyHome(env) } = {}) {
  await rm(keyPath(home), { force: true });
  return keyStatus({ env, home });
}

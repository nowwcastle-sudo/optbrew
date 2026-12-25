import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const renderKey = (hash, url) => url ? sha256(hash + '|' + url) : hash;
const hex = /^[a-f0-9]{64}$/;
const safeId = /^[A-Za-z0-9_-]{1,128}$/;
const escPipe = value => String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
const judgmentFields = ['decoded_sha256', 'family_id', 'eval_version', 'model_id', 'prompt_hash', 'site_chrome_hash', 'slice_hash'];

export function createCas({ cacheDir = '.optbrew', fresh = false } = {}) {
  const root = resolve(cacheDir);
  const fetchKey = (url, modeClass) => sha256(url + '|' + modeClass);
  const judgmentKey = record => sha256(judgmentFields.map(field => escPipe(record[field])).join('|'));
  let initialized;
  const blobWrites = new Map();

  async function initialize() {
    const firstCreated = await mkdir(root, { recursive: true });
    if (firstCreated && basename(root) === '.optbrew') {
      await writeFile(join(root, '.gitignore'), '*\n', { flag: 'wx' }).catch(error => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
  }

  function pathFor(kind, key, extension = '.json') {
    const valid = kind === 'runs' ? safeId : hex;
    if (typeof key !== 'string' || !valid.test(key)) throw new Error('Invalid CAS key');
    return join(root, kind === 'runs' ? 'runs' : join('objects', kind), key + extension);
  }

  async function write(path, bytes) {
    initialized ??= initialize().catch(error => { initialized = undefined; throw error; });
    await initialized;
    await mkdir(dirname(path), { recursive: true });
    const temp = path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      for (let attempt = 0; ; attempt++) {
        try { await rename(temp, path); break; }
        catch (error) {
          if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code) || attempt === 4) throw error;
          await delay(10 * (attempt + 1));
        }
      }
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function read(path, options, json = true) {
    if (fresh || options?.fresh) return null;
    try {
      const bytes = await readFile(path);
      return json ? JSON.parse(bytes.toString('utf8')) : bytes;
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async function put(kind, key, record) {
    await write(pathFor(kind, key), JSON.stringify(record) + '\n');
    return key;
  }

  async function getBlob(hash, options) {
    if (typeof hash !== 'string' || !hex.test(hash)) return null;
    const bytes = await read(pathFor('blobs', hash, '.bin'), options, false);
    return bytes && sha256(bytes) === hash ? bytes : null;
  }

  async function putBlob(body) {
    const hash = sha256(body);
    if (!blobWrites.has(hash)) {
      const path = pathFor('blobs', hash, '.bin');
      const pending = (async () => {
        const existing = await readFile(path).catch(error => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (!existing || sha256(existing) !== hash) await write(path, body);
      })();
      blobWrites.set(hash, pending);
    }
    const pending = blobWrites.get(hash);
    try { await pending; return hash; }
    finally { if (blobWrites.get(hash) === pending) blobWrites.delete(hash); }
  }

  return {
    cacheDir: root, fetchKey, judgmentKey, getBlob, putBlob,
    async getFetch(url, modeClass, options) {
      const cache_key = fetchKey(url, modeClass);
      const record = await read(pathFor('fetch', cache_key), options);
      const age = Date.now() - Date.parse(record?.fetched_at);
      if (record?.normalized_url !== url || !(age >= 0 && age < record.ttl_sec * 1000)) return null;
      const body = await getBlob(record.decoded_sha256, options);
      return body ? { ...record, cache_key, body } : null;
    },
    async putFetch({ normalized_url, mode_class, body, fetched_at = new Date().toISOString(), ttl_sec = 900,
      final_url, status, headers, redirect_chain, wire_encoding, wire_sha256, decoded_encoding, capability }) {
      const decoded_sha256 = await putBlob(body);
      return put('fetch', fetchKey(normalized_url, mode_class), {
        normalized_url, final_url, status, headers, redirect_chain, wire_encoding, wire_sha256,
        decoded_sha256, decoded_encoding, capability, fetched_at, ttl_sec,
      });
    },
    // Pages that share one delivered HTML (a script-built site serves the same shell at every address) draw
    // differently per address, so a drawn page is kept under its address as well as its HTML.
    getRender: (hash, options, url) => read(pathFor('render', renderKey(hash, url)), options),
    putRender: record => put('render', renderKey(record.decoded_sha256, record.url), record),
    getJudgment: (key, options) => read(pathFor('judge', typeof key === 'string' ? key : judgmentKey(key)), options),
    putJudgment: record => put('judge', judgmentKey(record), record),
    getRun: (id, options) => read(pathFor('runs', id), options),
    putRun({ run_id = randomUUID(), target_url, mode, created_at = new Date().toISOString(),
      fetch_keys = [], render_hashes = [], judgment_keys = [] }) {
      return put('runs', run_id, { run_id, target_url, mode, created_at, fetch_keys, render_hashes, judgment_keys });
    },
  };
}

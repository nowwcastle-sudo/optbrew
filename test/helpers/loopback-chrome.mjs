import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { findChromePath } from '../../src/render.mjs';

export async function withLoopbackChrome(origin, run) {
  const target = URL.parse(origin);
  if (!target || target.origin !== origin || target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port) {
    throw new Error('Only the dedicated synthetic loopback origin is allowed');
  }
  const profile = await mkdtemp(join(tmpdir(), 'optbrew-journey-chrome-'));
  const executable = findChromePath();
  if (!executable) throw new Error('Chrome is required for fixture verification');
  const child = spawn(executable, ['--headless=new', '--disable-background-networking', '--disable-component-update',
    '--disable-extensions', '--disable-sync', '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'],
  { windowsHide: true, stdio: 'ignore' });
  const exited = once(child, 'close');
  let ws;
  try {
    let port;
    for (let n = 0; n < 100 && !port; n++) {
      try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!port) await delay(50);
    }
    if (!/^\d+$/.test(port)) throw new Error('Chrome endpoint unavailable');
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
    await once(ws, 'open');
    let next = 0;
    const pending = new Map();
    const blocked = [];
    function send(method, params = {}) {
      const id = ++next;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('Chrome command timed out: ' + method)); }, 20000);
        pending.set(id, result => {
          clearTimeout(timer);
          if (result.error) reject(new Error(result.error.message));
          else resolve(result.result);
        });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
    ws.addEventListener('message', ({ data }) => {
      const event = JSON.parse(data);
      if (event.id) {
        pending.get(event.id)?.(event);
        pending.delete(event.id);
      }
      if (event.method === 'Fetch.requestPaused') {
        const { requestId, request } = event.params;
        const local = URL.parse(request.url)?.origin === origin && request.method === 'GET';
        if (!local) blocked.push({ url: request.url, method: request.method });
        void send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', local ?
          { requestId } : { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      }
    });
    await send('Page.enable');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    const inspect = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const waitFor = async expression => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await inspect(expression)) return;
        await delay(30);
      }
      throw new Error('Expected fixture state was not observed: ' + expression);
    };
    const open = async (path, marker) => {
      const url = URL.parse(path, origin);
      if (url?.origin !== origin) throw new Error('Navigation outside fixture denied');
      await send('Page.navigate', { url: url.href });
      await waitFor('Boolean(document.querySelector(' + JSON.stringify(marker) + '))');
    };
    const key = async (key, code, windowsVirtualKeyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode,
        ...(key === 'Enter' && { text: '\r', unmodifiedText: '\r' }) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
    };
    await run({ send, inspect, waitFor, open, key, blocked });
  } finally {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
      ws.close();
    } else child.kill();
    await Promise.race([exited.catch(() => {}), delay(1500)]);
    if (child.exitCode === null) child.kill();
    await exited.catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}

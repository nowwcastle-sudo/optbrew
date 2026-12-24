// @optbrew-chrome
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { findChromePath } from '../src/render.mjs';
import { renderEvidenceHtml } from '../src/report/evidence-html.mjs';
import { renderReportHtml } from '../src/report/html.mjs';
import { buildReportJson } from '../src/report/json.mjs';
import { clusterPages } from '../src/cluster.mjs';
import { scoreAudit } from '../src/score.mjs';
import { renderPerformanceHtml } from '../src/performance/report.mjs';
import { buildMetricLedger } from '../src/performance/ledger.mjs';

test('shareable evidence works offline at narrow widths, by keyboard and in print', { timeout: 40_000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'optbrew-offline-evidence-'));
  const executable = findChromePath();
  assert.ok(executable);
  const child = spawn(executable, ['--headless=new', '--disable-background-networking', '--disable-component-update',
    '--disable-extensions', '--disable-sync', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const exited = once(child, 'close');
  let ws;
  let send;
  try {
    let port;
    for (let n = 0; n < 100 && !port; n++) {
      const marker = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      port = marker.split(/\r?\n/)[0];
      if (!port) await delay(50);
    }
    assert.match(port, /^\d+$/);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await once(ws, 'open');
    let current = 0;
    const pending = new Map();
    const requests = [];
    ws.addEventListener('message', ({ data }) => {
      const event = JSON.parse(data);
      if (event.id && pending.has(event.id)) {
        const [resolve, reject] = pending.get(event.id);
        pending.delete(event.id);
        if (event.error) reject(new Error(event.error.message));
        else resolve(event.result);
      }
      if (event.method === 'Network.requestWillBeSent') requests.push(event.params.request.url);
    });
    send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++current;
      pending.set(id, [resolve, reject]);
      ws.send(JSON.stringify({ id, method, params }));
    });
    const value = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    await send('Page.enable');
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
    const file = join(profile, 'evidence.html');
    await writeFile(file, renderEvidenceHtml({ diagnostic_evidence: {
      catalog: [{ check_id: 'title-present-unique', coverage: 'observed', source: 'page_markup' }],
      observations: [
        { check_id: 'title-present-unique', status: 'confirmed_issue', page_index: 0 },
        { check_id: 'sitemap-url-coverage', status: 'unknown', page_index: 0, gaps: ['child_limit'] },
      ],
    } }, { lang: 'ko' }));
    await send('Page.navigate', { url: pathToFileURL(file).href });
    for (let n = 0; n < 100 && await value('!document.querySelector("main#evidence")'); n++) await delay(40);
    assert.equal(await value('document.documentElement.lang'), 'ko');
    // 320 CSS pixels also covers the content width of a 640px viewport at 200% browser zoom.
    for (const width of [320, 390, 1280]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
      assert.equal(await value('document.documentElement.scrollWidth <= innerWidth'), true, 'width ' + width);
    }
    const press = async (key, code, windowsVirtualKeyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode,
        ...(key === 'Enter' && { text: '\r', unmodifiedText: '\r' }) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
    };
    await press('Tab', 'Tab', 9);
    assert.equal(await value('document.activeElement.getAttribute("href")'), '#evidence');
    await press('Enter', 'Enter', 13);
    assert.equal(await value('document.activeElement.id'), 'evidence');
    for (let i = 0; i < 8 && await value('document.activeElement.tagName') !== 'SUMMARY'; i++) {
      await press('Tab', 'Tab', 9);
    }
    assert.equal(await value('document.activeElement.tagName'), 'SUMMARY');
    const open = await value('document.activeElement.parentElement.open');
    await press('Enter', 'Enter', 13);
    for (let n = 0; n < 20 && await value('document.activeElement.parentElement.open') === open; n++) await delay(30);
    assert.equal(await value('document.activeElement.parentElement.open'), !open);
    const printed = await send('Page.printToPDF', { printBackground: true });
    assert.equal(Buffer.from(printed.data, 'base64').subarray(0, 5).toString(), '%PDF-');
    const row = {provider:'google-search-console',account:'test',asset:'test',metric:'search_clicks',definition:'v1',grain:'window',filters:{surface:'web',cohort_code:'test'},start:'2026-12-01',end:'2026-12-07',timezone:'America/Los_Angeles',unit:'count',currency:null,attribution:'platform',collected_at:'2026-12-19T06:00:00Z',state:'complete',value:42,source:'official_file'};
    const performanceFile = join(profile, 'performance.html');
    await writeFile(performanceFile, renderPerformanceHtml(buildMetricLedger([row,{...row,metric:'search_impressions',value:120}]), 'ko'));
    await send('Page.navigate', {url:pathToFileURL(performanceFile).href});
    for (let n=0;n<100 && await value('!document.querySelector(".record")');n++) await delay(40);
    assert.equal(await value('!!document.querySelector(".record")'),true);
    for (const width of [320,390,1280]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<500});
      assert.ok(await value(`document.documentElement.scrollWidth <= ${width}`),'performance width '+width);
      assert.equal(await value('Math.abs(document.querySelectorAll(".record")[0].getBoundingClientRect().top - document.querySelectorAll(".record")[1].getBoundingClientRect().top) < 2'),width>=1280);
    }
    await press('Tab','Tab',9);
    assert.equal(await value('document.activeElement.getAttribute("href")'),'#performance-data');
    await press('Enter','Enter',13);
    assert.equal(await value('location.hash'),'#performance-data');
    await press('Tab','Tab',9);
    assert.equal(await value('document.activeElement.tagName'),'SUMMARY');
    await press('Enter','Enter',13);
    assert.equal(await value('document.querySelector("details").open'),true);
    assert.equal(Buffer.from((await send('Page.printToPDF',{printBackground:true})).data,'base64').subarray(0,5).toString(),'%PDF-');

    const targetUrl='https://fixture.example/';
    const samplePages=[{url:targetUrl,status:200,renderedChars:80,html:'<html><head><title>Example</title></head><main><h1>Sample</h1><p>Local fixture content.</p><a href="/checkout.html">Buy now</a></main></html>'}];
    const sampleClusters=clusterPages(samplePages);
    const checks=[{check_id:'index-meta-noindex',status:'fail',url:targetUrl,severity:'P0',applicable:true},
      {check_id:'internal-links-healthy',status:'fail',url:targetUrl,severity:'P1',applicable:true,
        evidence:{issues:[{reason:'broken_link',href:targetUrl+'checkout.html',status:404}]}}];
    const scores=scoreAudit({pages:samplePages,clusters:sampleClusters,checks});
    const mainReport=buildReportJson({target:{url:targetUrl,class:'production',lang:'ko',engines:['google']},repoDir:'.',scores,pages:samplePages,pageClusters:sampleClusters,checks});
    const mainFile=join(profile,'main-report.html');
    await writeFile(mainFile,renderReportHtml(mainReport,{lang:'ko'}));
    await send('Page.navigate',{url:pathToFileURL(mainFile).href});
    for(let n=0;n<100&&await value('!document.querySelector(".operator-start-guide")');n++)await delay(40);
    assert.equal(await value('!!document.querySelector(".operator-start-guide")'),true);
    assert.equal(await value('document.querySelector(".tour-nudge").hidden'),true);
    assert.ok(await value('document.querySelector(".customer-path-check").textContent.includes("/checkout.html")'));
    assert.ok(await value('document.querySelector(".customer-path-check").textContent.includes("Buy now")'));
    assert.ok(await value('document.querySelector(".page-number-map") !== null'));
    assert.ok(await value('document.querySelector(".score-ledger").textContent.includes("진단 점수")'));
    assert.ok(await value('document.querySelector(".score-ledger").textContent.includes("고객 비율 아님")'));
    await value('document.querySelector(".page-number-map summary").focus();true');
    await press('Enter','Enter',13);
    assert.equal(await value('document.querySelector(".page-number-map").open'),true);
    await press('Enter','Enter',13);
    assert.equal(await value('document.querySelector(".page-number-map").open'),false);

    for(const width of [320,390,1280]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<500});
      assert.ok(await value('document.documentElement.scrollWidth <= '+width),'main report width '+width);
    }
    await value('document.querySelectorAll(".operator-start-action")[2].focus();document.querySelectorAll(".operator-start-action")[2].click();true');
    assert.equal(await value('document.querySelector(".tour-popover .section-index").textContent.includes("6 / 6")'),true);
    await press('Escape','Escape',27);
    assert.equal(await value('document.activeElement.className'),'operator-start-action');
    await value('document.querySelector(".tour-button").focus(); document.querySelector(".tour-button").click(); true');
    assert.equal(await value('document.activeElement.className'),'tour-popover');
    assert.equal(await value('document.querySelector(".tour-popover").getAttribute("aria-modal")'),'true');
    await press('Tab','Tab',9);
    assert.equal(await value('document.querySelector(".tour-popover").contains(document.activeElement)'),true);
    await press('Escape','Escape',27);
    assert.equal(await value('document.querySelector(".tour-layer").hidden'),true);
    assert.equal(await value('document.activeElement.className'),'tour-button');
    assert.equal(await value('document.querySelector(".workspace").hasAttribute("inert")'),false);

    await value('document.querySelector(".customer-path-check button").focus();document.querySelector(".customer-path-check button").click();true');
    assert.ok(await value('document.querySelector(".fix-row").textContent.includes("/checkout.html")'));
    assert.equal(await value('document.querySelectorAll(".fix-row").length'),1);
    assert.deepEqual(requests.filter(url => /^https?:/i.test(url)), []);
  } finally {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ id: 9999, method: 'Browser.close' }));
      ws.close();
    } else child.kill();
    await Promise.race([exited.catch(() => {}), delay(1500)]);
    if (child.exitCode === null) child.kill();
    await exited.catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
});

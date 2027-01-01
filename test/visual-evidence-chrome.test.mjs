// @optbrew-chrome
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { withLoopbackChrome } from './helpers/loopback-chrome.mjs';
import { renderReportHtml } from '../src/report/html.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

test('real Chrome clip from a synthetic issue loads in the single report.html evidence tab', { timeout: 35_000 }, async () => {
  let viewer;
  let html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<main id="fixture" style="width:160px;height:48px;background:#f2f3ed">Synthetic missing CTA</main>';
  const server = createServer((request, response) => {
    if (request.method !== 'GET') return response.writeHead(405).end();
    return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(request.url === '/report' ? viewer : html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    await withLoopbackChrome(origin, async chrome => {
      await chrome.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 600, deviceScaleFactor: 1, mobile: false });
      await chrome.open('/fixture', '#fixture');
      const clip = await chrome.inspect('(()=>{const r=document.querySelector("#fixture").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()');
      const png = await chrome.send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip });
      const bytes = Buffer.from(png.data, 'base64');
      const report = {
        run_id: 'chrome-fixture',
        target: { class: 'preview', url: origin + '/fixture', lang: 'ko' },
        pages: [{ url: origin + '/fixture', status: 200, previews: { google_serp: {}, naver_serp: {}, og_card: {}, ai_markdown: '' } }],
        planes: { plane1_technical: { score: 80, coverage: 100, passed: 1, failed: 1, partial: 0, unknown: 0, applicable: 2 } },
        ship_readiness: 'needs_work',
        clusters: [{
          id: 'fix-1', check_id: 'render-content-loss', cluster_id: 'c1', severity: 'P1', roi_score: 2,
          affected_urls: [origin + '/fixture'], summary_ko: '요약', summary_en: 'Summary',
          fix_spec: { layer: 'page', candidate_files: [], confidence: 'runtime_or_cms', verify_cmd: 'optbrew preview http://localhost:3000 --only technical' },
        }],
        diagnostic_evidence: {
          version: 1,
          observations: [{ check_id: 'render-content-loss', page_index: 0, status: 'confirmed_issue' }],
        },
      };
      const proof = { approved: true, private_pixels_reviewed: true, run_id: 'chrome-fixture', phase: 'before',
        environment: 'preview', check_id: 'render-content-loss', page_index: 0, width: clip.width, height: clip.height,
        original_sha256: createHash('sha256').update(bytes).digest('hex') };
      viewer = renderReportHtml(report, { visuals: [{ bytes, proof }], lang: 'ko' });
      assert.doesNotMatch(viewer, /evidence\.html/);
      await chrome.open('/report', '.tabs button');
      await chrome.send('Runtime.evaluate', {
        expression: 'Array.from(document.querySelectorAll(".tabs button")).find(b => b.textContent === "판정 근거")?.click()',
      });
      await chrome.waitFor('document.querySelector("figure img")?.naturalWidth === 160');
      const samePixels = await chrome.send('Runtime.evaluate', {
        expression: '(async () => { const source = new Image(); source.src = ' +
          JSON.stringify('data:image/png;base64,' + png.data) +
          '; await source.decode(); const approved = document.querySelector("figure img"); await approved.decode();' +
          'const canvas = document.createElement("canvas"); canvas.width = source.naturalWidth; canvas.height = source.naturalHeight;' +
          'const ctx = canvas.getContext("2d"); ctx.drawImage(source, 0, 0); const before = ctx.getImageData(0,0,canvas.width,canvas.height).data;' +
          'ctx.clearRect(0,0,canvas.width,canvas.height); ctx.drawImage(approved, 0, 0); const after = ctx.getImageData(0,0,canvas.width,canvas.height).data;' +
          'return source.naturalWidth === approved.naturalWidth && source.naturalHeight === approved.naturalHeight && before.every((value,index) => value === after[index]); })()',
        awaitPromise: true, returnByValue: true,
      });
      assert.equal(samePixels.result.value, true, 'real Chrome decoded pixels must remain identical');
      assert.equal(await chrome.inspect('document.querySelector("figure figcaption").textContent'), '수정 전');
      assert.deepEqual(chrome.blocked, []);
    });
  } finally {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
});

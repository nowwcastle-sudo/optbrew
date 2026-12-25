import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectPlatform, platformSteps } from '../src/platform.mjs';

const page = (url, html) => ({ url, final_url: url, html });

test('each builder is recognised by its asset host, and a hand-built site by none', () => {
  const cases = [
    ['cafe24', '<script src="//echosting.cafe24.com/ec-base/x.js"></script>'],
    ['godomall', '<img src="//godomall-storage.cdn-nhncommerce.com/a.jpg">'],
    ['imweb', '<link href="https://vendor-cdn.imweb.me/css/site.css">'],
    ['wix', '<img src="https://static.wixstatic.com/media/a.jpg">'],
    ['wordpress', '<link href="/wp-content/themes/a/style.css">'],
    ['shopify', '<script src="//cdn.shopify.com/s/a.js"></script>'],
    ['makeshop', '<img src="//cdn3-aka.makeshop.co.kr/shopimages/pippin1/prod.jpg">'],
    ['sixshop', '<img src="https://cdn.sixshop.io/board/public/stores/kelvin/a.png">'],
  ];
  for (const [id, html] of cases) assert.equal(detectPlatform([page('https://shop.example.kr/', html)])?.id, id);
  // A self-built Next.js site (like youthdc.com) names no builder; a page that only links to a builder is not built on it.
  assert.equal(detectPlatform([page('https://youthdc.com/', '<script src="/_next/static/a.js"></script>' +
    '<a href="https://www.cafe24.com/">카페24</a>')]), null);
});

test('steps come from the builder for mapped checks, a help pointer otherwise, and nothing for unmapped checks', () => {
  const cafe24 = detectPlatform([page('https://shop.example.kr/', '<script src="//echosting.cafe24.com/x.js"></script>')]);
  assert.match(platformSteps(cafe24, 'meta-description-valid', 'ko'), /쇼핑몰 설정 > 기본 설정 > 검색엔진 최적화/);
  assert.match(platformSteps(cafe24, 'images-alt-present', 'ko'), /고객센터에 요청/);
  assert.equal(platformSteps(cafe24, 'conversion-routes-present', 'ko'), null);
  assert.equal(platformSteps(null, 'meta-description-valid', 'ko'), null);
});

test('PDF output reports a missing browser instead of failing the audit', { skip: process.platform === 'darwin' }, async () => {
  const { writeReportPdf } = await import('../src/report/pdf.mjs');
  assert.deepEqual(await writeReportPdf('/nonexistent', { env: { PATH: '', ProgramFiles: 'Z:\\none', 'ProgramFiles(x86)': 'Z:\\none' } }), { path: null, reason: 'chrome_not_found' });
});

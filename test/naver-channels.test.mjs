import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawnAsServed } from './helpers/drawn.mjs';
import { naverChannelIssue } from '../src/checks/page-signals.mjs';

const base = 'https://shop.example.kr/';
const links = '<a href="https://blog.naver.com/myshop">블로그</a><a href="https://pf.kakao.com/_abc">카톡</a>';

test('channel links without related-channel markup are named; marked channels and share buttons are not findings', () => {
  const issue = naverChannelIssue('<body>' + links + '</body>', base);
  assert.equal(issue.reason, 'naver_channels_unmarked');
  assert.deepEqual(issue.channels, ['https://blog.naver.com/myshop', 'https://pf.kakao.com/_abc']);
  // Precedent: the markup Naver's guide shows (Organization sameAs on the home page) passes.
  const marked = '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"가게",' +
    '"url":"https://shop.example.kr/","sameAs":["http://blog.naver.com/myshop"]}</script>';
  assert.equal(naverChannelIssue(marked + links, base).status, 'pass');
  // A business of a kind whose type name does not say so (suede, 22nd batch: Bakery) lists its channels just the same.
  const bakery = '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Bakery","name":"빵집",' +
    '"sameAs":["https://blog.naver.com/myshop"]}</script>';
  assert.equal(naverChannelIssue(bakery + links, base).status, 'pass');
  // A web page's own sameAs is not the owner's channel list.
  const webpage = '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage",' +
    '"sameAs":["https://blog.naver.com/myshop"]}</script>';
  assert.equal(naverChannelIssue(webpage + links, base).reason, 'naver_channels_unmarked');
  // Share buttons and single posts are not the owner's channels.
  assert.equal(naverChannelIssue('<a href="https://www.facebook.com/sharer/sharer.php?u=x">공유</a>' +
    '<a href="https://www.instagram.com/p/C1abc/">사진</a><a href="https://www.youtube.com/watch?v=1">영상</a>', base), null);
});

test('an unmarked channel list is a finding on the drawn home page; with no drawing it is only worth a look', async () => {
  const { runAllChecks } = await import('../src/checks/index.mjs');
  const { sha256 } = await import('../src/cas.mjs');
  const html = '<html><head><title>가게</title></head><body><h1>가게</h1>' + links + '<p>' + '가게 소개 글입니다. '.repeat(30) + '</p></body></html>';
  const pages = [{ url: base, normalized_url: base, status: 200, depth: 0, headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html) }];
  const config = { url: base, engines: ['google', 'naver', 'ai'], offline: true };
  const drawn = await runAllChecks({ pages, config, rendered: drawnAsServed(pages) });
  assert.equal(drawn.checks.find(row => row.check_id === 'naver-channels-marked').status, 'fail');
  // A site builder can add its JSON-LD after load: the drawn page decides.
  const scripted = { rendered: [{ url: base, rendered_html: html.replace('</head>', '<script type="application/ld+json">' +
    '{"@type":"Organization","sameAs":["https://blog.naver.com/myshop"]}</script></head>') }] };
  const filled = await runAllChecks({ pages, config, rendered: scripted });
  assert.equal(filled.checks.find(row => row.check_id === 'naver-channels-marked').status, 'pass');
  const undrawn = await runAllChecks({ pages, config });
  assert.equal(undrawn.checks.filter(row => row.check_id === 'naver-channels-marked' && row.status === 'fail').length, 0);
  assert.equal(undrawn.anomalies.find(row => row.check_id === 'naver-channels-marked').review_note, 'screen_unconfirmed');
});

test('a skipped heading level is a finding when the drawn page shows it, and none when the drawn page does not', async () => {
  const { runAllChecks } = await import('../src/checks/index.mjs');
  const { sha256 } = await import('../src/cas.mjs');
  const make = (path, body) => {
    const html = '<html><head><title>' + path + '</title></head><body>' + body + '<p>' + '가게 소개 글입니다. '.repeat(30) + '</p></body></html>';
    return { url: base + path, normalized_url: base + path, status: 200, depth: 0, headers: { 'content-type': 'text/html' },
      html, decoded_sha256: sha256(html) };
  };
  // 22nd batch: all 92 skipped levels on the check-by-eye list were right on the drawn page.
  const pages = [make('skip', '<h1>가게</h1><h3>규칙</h3>'), make('none', '<h2>가게</h2>'), make('filled', '<h1>가게</h1><h3>규칙</h3>')];
  const drawn = drawnAsServed(pages).rendered.map(row => row.url === base + 'filled' ?
    { ...row, rendered_html: '<html><body><h1>가게</h1><h2>안내</h2><h3>규칙</h3></body></html>' } : row);
  const audit = await runAllChecks({ pages, config: { url: base, engines: ['google', 'naver', 'ai'], offline: true }, rendered: { rendered: drawn } });
  const failed = audit.checks.filter(row => row.check_id === 'heading-h1-structure' && row.status === 'fail').map(row => [row.url, row.reason]);
  assert.deepEqual(failed.sort(), [[base + 'none', 'h1_count'], [base + 'skip', 'heading_level_skipped']]);
  assert.equal(audit.checks.find(row => row.check_id === 'heading-h1-structure' && row.url === base + 'filled').excluded_reason, 'heading_level_skipped');
});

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
  // Share buttons and single posts are not the owner's channels.
  assert.equal(naverChannelIssue('<a href="https://www.facebook.com/sharer/sharer.php?u=x">공유</a>' +
    '<a href="https://www.instagram.com/p/C1abc/">사진</a><a href="https://www.youtube.com/watch?v=1">영상</a>', base), null);
});

test('an unmarked channel list goes to the check-by-eye list, not the fix list or the score', async () => {
  const { runAllChecks } = await import('../src/checks/index.mjs');
  const { sha256 } = await import('../src/cas.mjs');
  const html = '<html><head><title>가게</title></head><body><h1>가게</h1>' + links + '<p>' + '가게 소개 글입니다. '.repeat(30) + '</p></body></html>';
  const audit = await runAllChecks({ pages: [{ url: base, normalized_url: base, status: 200, depth: 0,
    headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html) }],
    config: { url: base, engines: ['google', 'naver', 'ai'], offline: true } });
  assert.equal(audit.checks.filter(row => row.check_id === 'naver-channels-marked' && row.status === 'fail').length, 0);
  assert.equal(audit.anomalies.find(row => row.check_id === 'naver-channels-marked').reason, 'naver_channels_unmarked');
});

test('a skipped heading level under an H1 goes to the check-by-eye list; a page with no H1 stays on the fix list', async () => {
  const { runAllChecks } = await import('../src/checks/index.mjs');
  const { sha256 } = await import('../src/cas.mjs');
  const make = (path, body) => {
    const html = '<html><head><title>' + path + '</title></head><body>' + body + '<p>' + '가게 소개 글입니다. '.repeat(30) + '</p></body></html>';
    return { url: base + path, normalized_url: base + path, status: 200, depth: 0, headers: { 'content-type': 'text/html' },
      html, decoded_sha256: sha256(html) };
  };
  const pages = [make('skip', '<h1>가게</h1><h3>규칙</h3>'), make('none', '<h2>가게</h2>')];
  const audit = await runAllChecks({ pages, config: { url: base, engines: ['google', 'naver', 'ai'], offline: true }, rendered: drawnAsServed(pages) });
  const failed = audit.checks.filter(row => row.check_id === 'heading-h1-structure' && row.status === 'fail').map(row => row.reason);
  assert.deepEqual(failed, ['h1_count']);
  assert.equal(audit.anomalies.find(row => row.check_id === 'heading-h1-structure').reason, 'heading_level_skipped');
});

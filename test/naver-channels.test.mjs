import assert from 'node:assert/strict';
import { test } from 'node:test';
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

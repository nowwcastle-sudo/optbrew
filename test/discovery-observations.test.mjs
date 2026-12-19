import test from 'node:test';
import assert from 'node:assert/strict';
import { assessSitemapMembership, assessEngineIndex } from '../src/checks/discovery-observations.mjs';

const url = 'https://example.test/notice';
const other = 'https://example.test/another';
const source = 'https://example.test/sitemap.xml';
const complete = { sources: [source], urls: [other], complete: true, observed_at: '2026-12-19T06:00:00Z' };

test('only fully observed sitemap sets can confirm absence of a known indexable URL', () => {
  assert.equal(assessSitemapMembership({ url, expected: true, collection: complete }).status, 'confirmed_issue');
  assert.equal(assessSitemapMembership({ url, expected: true, collection: { ...complete, complete: false } }).status, 'unknown');
  assert.equal(assessSitemapMembership({ url, expected: true, collection: { ...complete, sources: [] } }).status, 'unknown');
  assert.equal(assessSitemapMembership({ url: other, expected: true, collection: { ...complete, complete: false } }).status, 'pass');
});

test('intentional exclusions and unconfirmed indexability are not missing sitemap errors', () => {
  assert.equal(assessSitemapMembership({ url, expected: false, collection: complete }).status, 'intentional_exclusion');
  assert.equal(assessSitemapMembership({ url, expected: null, collection: complete }).status, 'unknown');
});

test('sitemap and crawler declarations cannot establish engine indexing', () => {
  assert.equal(assessEngineIndex({ url, engine: 'google', indexed: true, declared: true }).status, 'unknown');
  const evidence = { url, origin: 'gsc-url-inspection', state: 'indexed', observed_at: complete.observed_at };
  assert.equal(assessEngineIndex({ url, engine: 'google', evidence }).status, 'pass');
  assert.equal(assessEngineIndex({ url: other, engine: 'google', evidence }).status, 'unknown');
  assert.equal(assessEngineIndex({ url, engine: 'naver', evidence }).status, 'unknown');
  assert.equal(assessEngineIndex({ url, engine: 'naver', evidence: {
    ...evidence, origin: 'naver-site-diagnostic-total', state: 'not_indexed',
  } }).status, 'unknown');
  const notIndexed = { ...evidence, state: 'not_indexed' };
  assert.equal(assessEngineIndex({ url, engine: 'google', expected: true, evidence: notIndexed }).status, 'confirmed_issue');
  assert.equal(assessEngineIndex({ url, engine: 'google', evidence: notIndexed }).status, 'unknown');
  assert.equal(assessEngineIndex({ url, engine: 'google', evidence: {
    ...evidence, observed_at: 'not-a-date',
  } }).status, 'unknown');
});

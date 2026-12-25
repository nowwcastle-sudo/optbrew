import test from 'node:test';
import assert from 'node:assert/strict';
import { detectEntryGate } from '../src/gate.mjs';

const page = html => ({ url: 'https://shop.example/', html });

test('a bot check or a login form as the first screen is a gate; a shop with a small login box is not', () => {
  // A hosting bot check: no text, no links, a script that sets a cookie and reloads.
  const bot = page('<html><body><script src="/cupid.js"></script><script>document.cookie="CUPID=1";location.href="/?ckattempt=1";</script></body></html>');
  assert.equal(detectEntryGate(bot)?.kind, 'bot_check');
  // A staff login screen drawn by script: the rendered page shows a password field and little else.
  const shell = page('<html><body><div class="spinner"></div><script src="/app.js"></script></body></html>');
  const login = { rendered_text: '관리자 대시보드에 로그인하세요 아이디 비밀번호 로그인', rendered_links: [], password_inputs: 1 };
  assert.equal(detectEntryGate(shell, login)?.kind, 'login');
  // A normal shop home with a login box in the side bar stays a normal page.
  const links = Array.from({ length: 30 }, (_, n) => '<a href="/item/' + n + '">상품 ' + n + '</a>').join('');
  const shop = page('<html><body><h1>꽃집</h1><p>' + '오늘 들어온 꽃을 소개합니다. '.repeat(40) + '</p>' + links +
    '<form><input name="id"><input type="password" name="pw"></form></body></html>');
  assert.equal(detectEntryGate(shop), null);
  assert.equal(detectEntryGate(shell, { rendered_text: '메뉴 소개 '.repeat(200), rendered_links: Array(40).fill('https://shop.example/a'), password_inputs: 1 }), null);
});

test('a gate or a partial (--only) run does not show the score as the site score', async () => {
  const { renderTerminalSummary } = await import('../src/report/terminal.mjs');
  const base = { mode: 'audit', target: { url: 'https://shop.example/' }, pages: [{ url: 'https://shop.example/' }], clusters: [],
    ship_readiness: 'ready', planes: { plane1_technical: { score: 90.7, coverage: 100 } } };
  const full = renderTerminalSummary(base, { lang: 'ko' });
  assert.match(full, /기술 점수 90\.7/);
  const login = renderTerminalSummary({ ...base, entry_gate: { kind: 'login', url: 'https://shop.example/' } }, { lang: 'ko' });
  assert.match(login.split('\n')[0], /검사 못 함\(첫 화면이 로그인 창\)/);
  assert.doesNotMatch(login, /90\.7|기술 점수/);
  // The printed command must paste into a shell as is: no <placeholder> that bash reads as a redirect.
  assert.doesNotMatch(login, /</);
  const partial = renderTerminalSummary({ ...base, comparison_profile: { lens: 'ai' } }, { lang: 'ko' });
  assert.doesNotMatch(partial, /기술 점수/);
  assert.match(partial, /일부 검사/);
});

test('a gate reaches fixes.md and compare, and printed commands start the way optbrew was started', async () => {
  const { renderFixesMarkdown, renderCompareMarkdown } = await import('../src/report/md.mjs');
  const { compareReports } = await import('../src/diff.mjs');
  const { cliCommand } = await import('../src/cli-name.mjs');
  const gate = { kind: 'bot_check', url: 'https://clinic.example/' };
  const base = { target: { url: 'https://clinic.example/', class: 'public' }, normalized_urls: ['https://clinic.example/'], plane1_score: 74, clusters: [], pages: [] };
  const gatedFixes = renderFixesMarkdown({ ...base, entry_gate: gate }, { lang: 'ko' });
  assert.match(gatedFixes, /User-Agent/);
  assert.doesNotMatch(gatedFixes, /--only/);
  const diff = compareReports(base, { ...base, entry_gate: gate });
  assert.match(renderCompareMarkdown(diff, { lang: 'ko' }), /사이트가 나아졌는지 알려 주지 않습니다/);
  assert.equal(compareReports(base, base).entry_gate, undefined);
  assert.equal(cliCommand({ npm_command: 'exec' }), 'npx optbrew');
  assert.equal(cliCommand({}), 'optbrew');
});

test('contact paths: counts ways to get in touch and names inquiry pages kept out of search', async () => {
  const { contactPathsOf } = await import('../src/contact.mjs');
  const page = (url, body) => ({ url, status: 200, content_type: 'text/html', html: '<html><body>' + body + '</body></html>' });
  const contact = contactPathsOf([
    page('https://care.example/', '<a href="tel:0315531288">전화</a> <a href="/inquiry">상담 문의</a>'),
    page('https://care.example/about', '<p>소개</p>'),
  ], ['https://care.example/inquiry?about=day', 'https://care.example/flyer']);
  assert.deepEqual(contact.counts, { phone: 1, inquiry: 1, form: 0 });
  assert.deepEqual(contact.hidden_from_search, ['/inquiry']);
});

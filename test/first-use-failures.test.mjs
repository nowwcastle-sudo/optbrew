import assert from 'node:assert/strict';
import test from 'node:test';
import { networkFailureText } from '../src/network-failure.mjs';
import { fileErrorMessage } from '../lib/cli.mjs';
import { renderSkippedNote } from '../src/report/terminal.mjs';

// The first runs of a new user fail for ordinary reasons; each must say why and what to do, in Korean.
test('first-use failures say the reason and the next step: typo, offline, unwritable folder, no Chrome', async () => {
  const online = async () => true;
  const offline = async () => false;
  assert.match(await networkFailureText('ENOTFOUND', 'https://youthdc.comm/', true, { reachable: online }), /^주소 youthdc\.comm을\(를\) 찾지 못했습니다\. 철자/);
  assert.match(await networkFailureText('ENOTFOUND', 'https://youthdc.com/', true, { reachable: offline }), /^인터넷에 연결되어 있지 않은 것 같습니다/);
  assert.equal(await networkFailureText('robots_disallowed', 'https://a.test/', true, { reachable: online }), null);
  const denied = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM', path: '/sys/out' });
  assert.match(fileErrorMessage(denied, 'ko'), /^이 폴더에 결과를 저장할 수 없습니다: \/sys\/out \(EPERM\)\. .*--out/);
  assert.equal(fileErrorMessage(new Error('other'), 'ko'), null);
  assert.match(renderSkippedNote({ available: false, reason: 'chrome_not_found' }, 'ko'), /Chrome이나 Edge를 찾지 못해.*OPTBREW_CHROME_PATH/);
  assert.equal(renderSkippedNote({ available: false, reason: 'disabled' }, 'ko'), null);
});

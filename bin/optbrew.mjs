#!/usr/bin/env node
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 4)) {
  process.stderr.write(process.argv.includes('--lang') && process.argv[process.argv.indexOf('--lang') + 1] === 'en'
    ? 'optbrew needs Node.js 22.4 or later; this computer has ' + process.version + '. Install the LTS version from https://nodejs.org and run again.\n'
    : 'optbrew는 Node.js 22.4 이상에서 돌아갑니다. 이 컴퓨터는 ' + process.version + '입니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 하세요.\n');
  process.exit(1);
}
const { main } = await import('../lib/cli.mjs');

process.exitCode = await main(process.argv.slice(2));
setTimeout(() => {
  const held = process.getActiveResourcesInfo().filter(name => name !== 'Timeout');
  process.stderr.write('optbrew finished, but ' + (held.join(', ') || 'an open handle') + ' kept the process open; exiting.\n');
  process.exit();
}, 5_000).unref();

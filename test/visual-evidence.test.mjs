import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { renderEvidenceHtml } from '../src/report/evidence-html.mjs';

function chunk(type, bytes) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(bytes.length);
  header.write(type, 4, 4, 'ascii');
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), bytes])));
  return Buffer.concat([header, bytes, check]);
}

const base = { run_id: 'fixture-run', target: { class: 'preview' },
  diagnostic_evidence: { observations: [{ check_id: 'render-content-loss', page_index: 0, status: 'confirmed_issue' }] } };
const header = Buffer.from('00000002000000010802000000', 'hex');
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
  chunk('tEXt', Buffer.from('key\0mock-private-metadata')), chunk('IDAT', deflateSync(Buffer.from([0, 123, 45, 67, 123, 45, 67]))),
  chunk('IEND', Buffer.alloc(0))]);
const proof = { approved: true, private_pixels_reviewed: true, run_id: 'fixture-run', phase: 'before',
  environment: 'preview', check_id: 'render-content-loss', page_index: 0,
  width: 2, height: 1, original_sha256: createHash('sha256').update(png).digest('hex') };
test('a reviewed crop of the exact observed issue can appear offline without source metadata', () => {
  const html = renderEvidenceHtml(base, { visuals: [{ bytes: png, proof }] });
  const image = /src="data:image\/png;base64,([^"]+)"/.exec(html);
  assert.ok(image);
  assert.doesNotMatch(Buffer.from(image[1], 'base64').toString('latin1'), /mock-private-metadata|tEXt/);
  assert.match(html, /Before/);
  assert.doesNotMatch(html, /<script|https?:\/\//);
});
test('absent review, changed bytes or unpaired observation never add an image', () => {
  for (const bad of [
    { bytes: png, proof: { ...proof, private_pixels_reviewed: false } },
    { bytes: Buffer.concat([png, Buffer.from('extra')]), proof },
    { bytes: png, proof: { ...proof, page_index: 1 } },
    { bytes: png, proof: { ...proof, environment: 'production' } },
  ]) assert.doesNotMatch(renderEvidenceHtml(base, { visuals: [bad] }), /<img/);
});

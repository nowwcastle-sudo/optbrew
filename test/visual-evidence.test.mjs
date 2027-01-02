import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { VIEWER_SCRIPT, renderReportHtml } from '../src/report/html.mjs';
import { approvedVisualCrop } from '../src/report/visual-crops.mjs';

function chunk(type, bytes) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(bytes.length);
  header.write(type, 4, 4, 'ascii');
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), bytes])));
  return Buffer.concat([header, bytes, check]);
}

function viewerHarness(html) {
  const data = html.match(/<script id="optbrew-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.attributes = {}; this.className = ''; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    addEventListener(name, action) { this.events[name] = action; }
    focus() {}
  }
  const root = new Element('div');
  const document = {
    documentElement: new Element('html'),
    createElement: name => new Element(name),
    getElementById: name => name === 'optbrew-data' ? { textContent: data } : root,
  };
  runInNewContext(VIEWER_SCRIPT, { document, URL, navigator: { clipboard: { writeText: async () => {} } } });
  const descendants = node => [node, ...node.children.flatMap(child => typeof child === 'object' && child ? descendants(child) : [])];
  return { parsed: JSON.parse(data), nodes: () => descendants(root) };
}

const base = { run_id: 'fixture-run', target: { class: 'preview' },
  diagnostic_evidence: { version: 1, observations: [{ check_id: 'render-content-loss', page_index: 0, status: 'confirmed_issue' }] } };
const header = Buffer.from('00000002000000010802000000', 'hex');
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
  chunk('tEXt', Buffer.from('key\0mock-private-metadata')), chunk('IDAT', deflateSync(Buffer.from([0, 123, 45, 67, 123, 45, 67]))),
  chunk('IEND', Buffer.alloc(0))]);
const proof = { approved: true, private_pixels_reviewed: true, run_id: 'fixture-run', phase: 'before',
  environment: 'preview', check_id: 'render-content-loss', page_index: 0,
  width: 2, height: 1, original_sha256: createHash('sha256').update(png).digest('hex') };

test('a reviewed crop of the exact observed issue renders inside report.html without source metadata or evidence.html', () => {
  const html = renderReportHtml(base, { visuals: [{ bytes: png, proof }], lang: 'en' });
  assert.doesNotMatch(html, /evidence\.html/);
  const view = viewerHarness(html);
  assert.equal(view.parsed.visualCrops.length, 1);
  assert.equal(view.parsed.report.visualCrops, undefined);
  assert.doesNotMatch(Buffer.from(view.parsed.visualCrops[0].png, 'base64').toString('latin1'), /mock-private-metadata|tEXt/);
  const img = view.nodes().find(node => node.tag === 'img' && node.className === 'evidence-img');
  assert.ok(img);
  assert.match(img.src, /^data:image\/png;base64,/);
  const figcaption = view.nodes().find(node => node.tag === 'figcaption');
  assert.equal(figcaption?.textContent, 'Before');
});

test('absent review, changed bytes or unpaired observation never add an image', () => {
  for (const bad of [
    { bytes: png, proof: { ...proof, private_pixels_reviewed: false } },
    { bytes: Buffer.concat([png, Buffer.from('extra')]), proof },
    { bytes: png, proof: { ...proof, page_index: 1 } },
    { bytes: png, proof: { ...proof, environment: 'production' } },
  ]) {
    const html = renderReportHtml(base, { visuals: [bad], lang: 'en' });
    const view = viewerHarness(html);
    assert.deepEqual(view.parsed.visualCrops, []);
    assert.equal(view.nodes().some(node => node.tag === 'img'), false);
  }
});

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const context = { run_id: proof.run_id, environment: proof.environment, observations: base.diagnostic_evidence.observations };
function rawChunk(type, bytes) {
  const typeBytes = Buffer.isBuffer(type) ? type : Buffer.from(type, 'ascii');
  const size = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(Buffer.concat([typeBytes, bytes])));
  return Buffer.concat([size, typeBytes, bytes, check]);
}
function image({ bitDepth = 8, colorType = 2, rows = Buffer.from([0, 123, 45, 67]), width = 1, height = 1,
  chunks = [], idatType = 'IDAT', tail = Buffer.alloc(0), splitAt, level = 6 } = {}) {
  const h = Buffer.alloc(13);
  h.writeUInt32BE(width, 0);
  h.writeUInt32BE(height, 4);
  h[8] = bitDepth;
  h[9] = colorType;
  const z = Buffer.concat([deflateSync(rows, { level }), tail]);
  const idat = splitAt === undefined ? [rawChunk(idatType, z)] :
    [rawChunk(idatType, z.subarray(0, splitAt)), rawChunk(idatType, z.subarray(splitAt))];
  return Buffer.concat([pngSignature, rawChunk('IHDR', h), ...chunks, ...idat, rawChunk('IEND', Buffer.alloc(0))]);
}
function crop(bytes, extra = {}, ctx = context) {
  return approvedVisualCrop({ bytes, proof: {
    ...proof, width: 1, height: 1, original_sha256: createHash('sha256').update(bytes).digest('hex'), ...extra,
  } }, ctx);
}
function readCanonical(bytes) {
  const found = [];
  for (let offset = 8; offset < bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const end = offset + 12 + size;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const content = bytes.subarray(offset + 8, end - 4);
    assert.equal(crc32(bytes.subarray(offset + 4, end - 4)), bytes.readUInt32BE(end - 4), type);
    found.push({ type, content });
    offset = end;
  }
  return found;
}

test('rejects bytes hidden after the complete compressed image, including concatenated streams', () => {
  const marker = Buffer.from('SYNTHETIC_HIDDEN_MARKER');
  for (const tail of [marker, deflateSync(marker)]) {
    assert.equal(crop(image({ tail })), null);
  }
});

test('rejects RGBA rather than preserving hidden transparent RGB or claiming unsupported alpha was reviewed', () => {
  for (const alpha of [0, 127, 255]) {
    assert.equal(crop(image({ colorType: 6, rows: Buffer.from([0, 65, 66, 67, alpha]) })), null);
  }
});

test('rejects non-ASCII and reserved-bit-invalid chunk types even when CRC is correct', () => {
  const alias = Buffer.from([0xc9, 0x44, 0x41, 0x54]);
  assert.equal(crop(image({ idatType: alias })), null);
  assert.equal(crop(image({ chunks: [rawChunk('tExt', Buffer.from('x'))] })), null);
});

test('refuses color interpretation metadata instead of changing the reviewed appearance', () => {
  const gamma = Buffer.alloc(4);
  gamma.writeUInt32BE(100000);
  assert.equal(crop(image({ chunks: [rawChunk('gAMA', gamma)] })), null);
  for (const type of ['iCCP', 'cICP', 'cHRM', 'sBIT', 'bKGD', 'sRGB', 'pHYs', 'eXIf', 'mDCV', 'cLLI', 'aaAa']) {
    assert.equal(crop(image({ chunks: [rawChunk(type, Buffer.from([1]))] })), null, type);
  }
});

test('rejects absent or malformed IDs, including a matching empty binding', () => {
  const bytes = image();
  for (const run_id of ['', ' ', 'bad id', undefined]) {
    assert.equal(crop(bytes, { run_id }, { ...context, run_id }), null);
  }
  for (const check_id of ['', ' ', 'bad check', undefined]) {
    assert.equal(crop(bytes, { check_id }, { ...context, observations: [{ page_index: 0, check_id, status: 'confirmed_issue' }] }), null);
  }
});

test('missing, null, mismatched, duplicate or ambiguous evidence fails closed without throwing', () => {
  const bytes = image();
  assert.equal(approvedVisualCrop(null, context), null);
  assert.equal(approvedVisualCrop({ bytes, proof: null }, context), null);
  assert.equal(approvedVisualCrop({ bytes, proof }, null), null);
  for (const observations of [null, {}, [null], [{ check_id: proof.check_id, page_index: 0 }], [],
    [context.observations[0], context.observations[0]], [context.observations[0], { ...context.observations[0], status: 'pass' }]]) {
    assert.equal(crop(bytes, {}, { ...context, observations }), null);
  }
  assert.equal(viewerHarness(renderReportHtml(base, { visuals: [null], lang: 'en' })).nodes().some(node => node.tag === 'img'), false);
  assert.equal(viewerHarness(renderReportHtml({ ...base, diagnostic_evidence: { version: 1, observations: [null] } }, { visuals: [{ bytes: png, proof }], lang: 'en' })).nodes().some(node => node.tag === 'img'), false);
});

test('canonical opaque RGB output preserves pixels across every PNG filter and strips text metadata', () => {
  const rows = Buffer.from([
    0, 10, 20, 30, 40, 50, 60,
    1, 10, 20, 30, 30, 30, 30,
    2, 0, 0, 0, 0, 0, 0,
    3, 5, 10, 15, 15, 15, 15,
    4, 0, 0, 0, 0, 0, 0,
  ]);
  const bytes = image({ width: 2, height: 5, rows,
    chunks: [rawChunk('tEXt', Buffer.from('key\0mock-private-metadata'))], splitAt: 4, level: 0 });
  const approved = crop(bytes, { width: 2, height: 5 });
  assert.ok(approved);
  const canonical = Buffer.from(approved.png, 'base64');
  const chunks = readCanonical(canonical);
  assert.deepEqual(chunks.map(row => row.type), ['IHDR', 'IDAT', 'IEND']);
  const expected = Buffer.concat(Array.from({ length: 5 }, () => Buffer.from([0, 10, 20, 30, 40, 50, 60])));
  assert.deepEqual(inflateSync(chunks[1].content), expected);
  const alternate = image({ width: 2, height: 5, rows: expected, level: 9 });
  assert.deepEqual(crop(alternate, { width: 2, height: 5 }).png, approved.png);
});

test('only the unique observation with the approved before or after status and matching environment permits a crop', () => {
  const bytes = image();
  assert.ok(crop(bytes, { phase: 'after' }, { ...context, observations: [{ ...context.observations[0], status: 'pass' }] }));
  assert.equal(crop(bytes, { phase: 'after' }), null);
  assert.equal(crop(bytes, {}, { ...context, observations: [{ ...context.observations[0], environment: 'production' }] }), null);
  assert.equal(crop(bytes, {}, { ...context, observations: [, context.observations[0]] }), null);
});

test('refuses malformed PNG structure, unsupported bit depth, scanline filters and dimensions', () => {
  const valid = image();
  const crc = Buffer.from(valid);
  crc[29] ^= 1;
  for (const bytes of [
    crc, Buffer.concat([valid, Buffer.from('trailing')]), valid.subarray(0, valid.length - 1),
    image({ bitDepth: 16 }), image({ rows: Buffer.from([5, 10, 20, 30]) }),
    image({ rows: Buffer.from([0, 10, 20, 30, 40]) }),
  ]) assert.equal(crop(bytes), null);
  assert.equal(crop(image({ width: 1281 }), { width: 1281 }), null);
  assert.equal(crop(image({ height: 721 }), { height: 721 }), null);
});

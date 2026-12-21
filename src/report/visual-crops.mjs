import { createHash } from 'node:crypto';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const MAX_BYTES = 262144;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const runId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value);
const checkId = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);
const pageIndex = value => Number.isSafeInteger(value) && value >= 0;
const statuses = new Set(['confirmed_issue', 'pass', 'partial', 'unknown', 'not_applicable', 'intentional_exclusion', 'not_run']);
const strippedMetadata = new Set(['tEXt', 'zTXt', 'iTXt']);
const upper = byte => byte >= 65 && byte <= 90;
const letter = byte => upper(byte) || (byte >= 97 && byte <= 122);

function chunk(type, content) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(content.length);
  head.write(type, 4, 4, 'ascii');
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), content])));
  return Buffer.concat([head, content, checksum]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
}

// Decode to the actual opaque RGB pixels, using a single canonical filter (None).
// Rewriting both filter choices and zlib bytes prevents preserving unreviewed
// compression data while retaining the same decoded pixels.
function canonicalScanlines(filtered, stride, height) {
  const output = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row++) {
    const start = row * stride;
    const filter = filtered[start];
    if (filter > 4) return null;
    for (let column = 1; column < stride; column++) {
      const offset = start + column;
      const left = column > 3 ? output[offset - 3] : 0;
      const up = row ? output[offset - stride] : 0;
      const diagonal = row && column > 3 ? output[offset - stride - 3] : 0;
      const predictor = filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) :
        filter === 4 ? paeth(left, up, diagonal) : 0;
      output[offset] = (filtered[offset] + predictor) & 255;
    }
  }
  return output;
}

/**
 * Receives a human-reviewed crop from the trusted visual review path. This cannot
 * determine whether pixels disclose personal data; without that separate attestation
 * no image is returned. Only an 8-bit, noninterlaced, opaque RGB PNG with no ambiguous
 * rendering metadata is accepted. Unsupported crops require re-export and a new review
 * of the resulting bytes, not reuse of the old approval.
 */
export function approvedVisualCrop(input, context) {
  if (!record(input) || !record(context) || !record(input.proof)) return null;
  const { bytes, proof } = input;
  const { run_id, environment, observations } = context;
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES || bytes.length < 45 ||
      !bytes.subarray(0, 8).equals(PNG) || proof.approved !== true || proof.private_pixels_reviewed !== true ||
      !runId(run_id) || proof.run_id !== run_id || proof.environment !== environment ||
      !['preview', 'production', 'synthetic'].includes(environment) ||
      !['before', 'after'].includes(proof.phase) || !pageIndex(proof.page_index) || !checkId(proof.check_id) ||
      !Array.isArray(observations) || createHash('sha256').update(bytes).digest('hex') !== proof.original_sha256) return null;
  const matches = [];
  for (const row of observations) {
    if (!record(row) || !checkId(row.check_id) || (row.page_index !== null && !pageIndex(row.page_index)) ||
        !statuses.has(row.status)) return null;
    if (row.page_index === proof.page_index && row.check_id === proof.check_id) matches.push(row);
  }
  if (matches.length !== 1 || matches[0].status !== (proof.phase === 'before' ? 'confirmed_issue' : 'pass') ||
      (matches[0].environment !== undefined && matches[0].environment !== environment)) return null;

  const image = [];
  let header, width, height;
  let finished = false, closedImage = false, hasTime = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const end = offset + 12 + size;
    if (end > bytes.length) return null;
    const name = bytes.subarray(offset + 4, offset + 8);
    // Buffer's ASCII decoder masks the high bit, so validate raw bytes instead.
    if (!name.every(letter) || !upper(name[2]) ||
        crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return null;
    const type = name.toString('ascii');
    const content = bytes.subarray(offset + 8, end - 4);
    if (type === 'IHDR') {
      if (offset !== 8 || size !== 13) return null;
      width = content.readUInt32BE(0);
      height = content.readUInt32BE(4);
      if (width < 1 || height < 1 || width > 1280 || height > 720 || width !== proof.width || height !== proof.height ||
          content[8] !== 8 || content[9] !== 2 || content[10] || content[11] || content[12]) return null;
      header = content;
    } else if (!header) return null;
    else if (type === 'IDAT') {
      if (closedImage) return null;
      image.push(content);
    } else if (type === 'IEND') {
      if (size || !image.length || end !== bytes.length) return null;
      finished = true;
      break;
    } else {
      // Text and time cannot affect appearance and are discarded. Reject every
      // other extension rather than stripping unknown color, alpha, orientation,
      // palette, animation, pixel-aspect or rendering semantics.
      if (type === 'tIME') {
        if (hasTime || size !== 7) return null;
        hasTime = true;
      } else if (!strippedMetadata.has(type)) return null;
      if (image.length) closedImage = true;
    }
    offset = end;
  }
  if (!finished) return null;
  const stride = 1 + width * 3;
  const limit = stride * height;
  let sanitized;
  try {
    const compressed = Buffer.concat(image);
    const { buffer: unpacked, engine } = inflateSync(compressed, { info: true, maxOutputLength: limit });
    if (engine.bytesWritten !== compressed.length || unpacked.length !== limit) return null;
    const scanlines = canonicalScanlines(unpacked, stride, height);
    if (!scanlines) return null;
    sanitized = Buffer.concat([PNG, chunk('IHDR', header),
      chunk('IDAT', deflateSync(scanlines, { level: 9, maxOutputLength: MAX_BYTES })), chunk('IEND', Buffer.alloc(0))]);
    if (sanitized.length > MAX_BYTES) return null;
  } catch { return null; }
  return {
    phase: proof.phase, page_index: proof.page_index, check_id: proof.check_id, width, height,
    png: sanitized.toString('base64'),
  };
}

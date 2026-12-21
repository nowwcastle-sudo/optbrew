import { createHash } from 'node:crypto';
import { crc32, inflateSync } from 'node:zlib';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const MAX_BYTES = 262144;

/**
 * Receives a human-reviewed crop from the trusted visual review path. This cannot
 * determine whether pixels disclose personal data; without that separate attestation
 * no image is returned. It refuses ambiguous PNG structure and strips metadata.
 */
export function approvedVisualCrop({ bytes, proof } = {}, { run_id, environment, observations = [] } = {}) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES || bytes.length < 45 ||
      !bytes.subarray(0, 8).equals(PNG) || proof?.approved !== true || proof.private_pixels_reviewed !== true ||
      typeof run_id !== 'string' || proof.run_id !== run_id || proof.environment !== environment ||
      !['preview', 'production', 'synthetic'].includes(environment) ||
      !['before', 'after'].includes(proof.phase) ||
      !Number.isInteger(proof.page_index) || proof.page_index < 0 ||
      !observations.some(row => row.page_index === proof.page_index && row.check_id === proof.check_id &&
        (proof.phase === 'before' ? row.status === 'confirmed_issue' : row.status === 'pass')) ||
      createHash('sha256').update(bytes).digest('hex') !== proof.original_sha256) return null;
  const kept = [PNG];
  const image = [];
  let width, height, components;
  let finished = false;
  let closedImage = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const end = offset + 12 + size;
    if (end > bytes.length) return null;
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (!/^[a-zA-Z]{4}$/.test(type) || crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return null;
    const content = bytes.subarray(offset + 8, end - 4);
    if (type === 'IHDR') {
      if (offset !== 8 || size !== 13) return null;
      width = content.readUInt32BE(0);
      height = content.readUInt32BE(4);
      components = content[9] === 2 ? 3 : content[9] === 6 ? 4 : 0;
      if (width < 1 || height < 1 || width > 1280 || height > 720 || width !== proof.width || height !== proof.height ||
          !components || content[8] !== 8 || content[10] || content[11] || content[12]) return null;
      kept.push(bytes.subarray(offset, end));
    } else if (!width) return null;
    else if (type === 'IDAT') {
      if (closedImage) return null;
      image.push(content);
      kept.push(bytes.subarray(offset, end));
    } else if (type === 'IEND') {
      if (size || !image.length || end !== bytes.length) return null;
      kept.push(bytes.subarray(offset, end));
      finished = true;
      break;
    } else {
      if (type[0] === type[0].toUpperCase() || type === 'acTL' || type === 'tRNS') return null;
      if (image.length) closedImage = true;
    }
    offset = end;
  }
  if (!finished) return null;
  const stride = 1 + width * components;
  const limit = stride * height;
  try {
    const unpacked = inflateSync(Buffer.concat(image), { maxOutputLength: limit });
    if (unpacked.length !== limit) return null;
    for (let offset = 0; offset < limit; offset += stride) {
      if (unpacked[offset] > 4) return null;
    }
  } catch { return null; }
  return {
    phase: proof.phase, page_index: proof.page_index, check_id: proof.check_id, width, height,
    png: Buffer.concat(kept).toString('base64'),
  };
}

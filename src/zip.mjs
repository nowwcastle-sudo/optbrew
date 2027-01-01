import { crc32, inflateRawSync } from 'node:zlib';

export function parseZipEntries(buffer, { maxEntries = Infinity, maxTotalBytes = Infinity, filter, requireFileMode = false } = {}) {
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1 || buffer.readUInt16LE(eocdOffset + 4) !== 0) throw new Error('Invalid ZIP: missing EOCD');
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (totalEntries > maxEntries || buffer.readUInt16LE(eocdOffset + 8) !== totalEntries || cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP: bad central directory');
  }
  let cursor = cdOffset;
  let decodedBytes = 0;
  const entries = [];
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > eocdOffset || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP: bad central header');
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compSize = buffer.readUInt32LE(cursor + 20);
    const uncompSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const extAttr = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
    if (nextCursor > eocdOffset) throw new Error('Invalid ZIP: truncated central entry');
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor = nextCursor;
    if (requireFileMode) {
      const mode = (extAttr >>> 16) & 0o170000;
      if (name.endsWith('/') || (mode !== 0 && mode !== 0o100000)) throw new Error('non-file ZIP member: ' + name);
    }
    if (filter && !filter(name)) continue;
    if ((flags & 1) || localOffset + 30 > cdOffset || buffer.readUInt32LE(localOffset) !== 0x04034b50 ||
        buffer.readUInt16LE(localOffset + 8) !== method || decodedBytes + uncompSize > maxTotalBytes) {
      throw new Error('Invalid ZIP: bad local header');
    }
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    if (dataStart + compSize > cdOffset) throw new Error('Invalid ZIP: member out of bounds');
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    const maxOut = Number.isFinite(maxTotalBytes) ? { maxOutputLength: Math.max(1, uncompSize) } : undefined;
    const data = method === 0 ? Buffer.from(compressed)
      : method === 8 ? inflateRawSync(compressed, maxOut)
      : (() => { throw new Error('Unsupported ZIP compression method: ' + method); })();
    if (data.length !== uncompSize || (crc32(data) >>> 0) !== expectedCrc) throw new Error('ZIP CRC mismatch: ' + name);
    decodedBytes += data.length;
    entries.push([name, data]);
  }
  return entries;
}

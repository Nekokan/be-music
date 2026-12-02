const BI_RLE8 = 1;
const BI_RLE4 = 2;
const BMP_FILE_HEADER_SIZE = 14;
const BMP_INFO_HEADER_SIZE = 40;
// A small RLE stream can describe a large bitmap. Bound the decoded allocation to 64 Mi pixels.
const MAX_BMP_PIXEL_COUNT = 64 * 1024 * 1024;

/**
 * Decode a Windows RLE4 or RLE8 BMP to opaque, top-down RGBA8.
 * Return undefined for other formats and throw for malformed RLE BMP data.
 */
export function decodeRleBMPToRGBA8(
  bytes: Uint8Array,
): { width: number; height: number; data: Uint8Array<ArrayBuffer> } | undefined {
  if (bytes.length < BMP_FILE_HEADER_SIZE + BMP_INFO_HEADER_SIZE || bytes[0] !== 0x42 || bytes[1] !== 0x4d)
    return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint32(14, true);
  const compression = view.getUint32(30, true);
  if (headerSize < BMP_INFO_HEADER_SIZE || (compression !== BI_RLE8 && compression !== BI_RLE4)) return undefined;

  const width = view.getInt32(18, true);
  const height = view.getInt32(22, true);
  const isRLE4 = compression === BI_RLE4;
  const bitsPerPixel = isRLE4 ? 4 : 8;
  if (
    view.getUint16(26, true) !== 1 ||
    view.getUint16(28, true) !== bitsPerPixel ||
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_BMP_PIXEL_COUNT
  )
    throw new Error('invalid RLE BMP dimensions or bit depth');

  const paletteOffset = BMP_FILE_HEADER_SIZE + headerSize;
  const maxPaletteEntries = 1 << bitsPerPixel;
  const paletteEntries = view.getUint32(46, true) || maxPaletteEntries;
  const pixelOffset = view.getUint32(10, true);
  const compressedSize = view.getUint32(34, true);
  const pixelEnd = compressedSize === 0 ? bytes.length : pixelOffset + compressedSize;
  if (
    paletteEntries > maxPaletteEntries ||
    paletteOffset + paletteEntries * 4 > pixelOffset ||
    pixelOffset >= pixelEnd ||
    pixelEnd > bytes.length
  )
    throw new Error('invalid RLE BMP palette or pixel data offset');

  const indices = decodeRleBMPIndices(bytes.subarray(pixelOffset, pixelEnd), width, height, isRLE4);
  const data = new Uint8Array(indices.length * 4);
  for (let pixel = 0; pixel < indices.length; pixel += 1) {
    const index = indices[pixel]!;
    if (index >= paletteEntries) throw new Error('invalid RLE BMP palette index');
    const colorOffset = paletteOffset + index * 4;
    const outputOffset = pixel * 4;
    data[outputOffset] = bytes[colorOffset + 2]!;
    data[outputOffset + 1] = bytes[colorOffset + 1]!;
    data[outputOffset + 2] = bytes[colorOffset]!;
    data[outputOffset + 3] = 255;
  }
  return { width, height, data };
}

function decodeRleBMPIndices(bytes: Uint8Array, width: number, height: number, isRLE4: boolean): Uint8Array {
  // End-of-line, delta and end-of-bitmap commands can leave pixels at palette index zero.
  const indices = new Uint8Array(width * height);
  let x = 0;
  let y = height - 1;
  let offset = 0;
  while (offset + 1 < bytes.length) {
    const count = bytes[offset++]!;
    const value = bytes[offset++]!;
    if (count === 0) {
      if (value === 1) return indices;
      if (value === 0) {
        if (y < 0) throw new Error('invalid RLE BMP row');
        x = 0;
        y -= 1;
        continue;
      }
      if (value === 2) {
        if (offset + 2 > bytes.length) throw new Error('truncated RLE BMP delta');
        x += bytes[offset++]!;
        y -= bytes[offset++]!;
        if (x > width || y < 0) throw new Error('invalid RLE BMP delta');
        continue;
      }
    }

    const pixels = count || value;
    if (x + pixels > width || y < 0) throw new Error('RLE BMP run exceeds image dimensions');
    const outputOffset = y * width + x;
    if (count > 0) {
      for (let index = 0; index < count; index += 1) {
        indices[outputOffset + index] = isRLE4 ? readBMPNibble(value, index) : value;
      }
    } else {
      const literalBytes = isRLE4 ? Math.ceil(pixels / 2) : pixels;
      const paddedBytes = literalBytes + (literalBytes % 2);
      if (offset + paddedBytes > bytes.length) throw new Error('truncated RLE BMP absolute run');
      for (let index = 0; index < pixels; index += 1) {
        indices[outputOffset + index] = isRLE4
          ? readBMPNibble(bytes[offset + Math.floor(index / 2)]!, index)
          : bytes[offset + index]!;
      }
      offset += paddedBytes;
    }
    x += pixels;
  }
  throw new Error('missing RLE BMP end-of-bitmap command');
}

function readBMPNibble(byte: number, index: number): number {
  return index % 2 === 0 ? byte >> 4 : byte & 0x0f;
}

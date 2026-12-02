import { expect, test } from 'vite-plus/test';
import { decodeRleBMPToRGBA8 } from './bmp.ts';

const palette = [
  [9, 8, 7, 255],
  [255, 0, 0, 255],
  [0, 255, 0, 255],
  [0, 0, 255, 255],
];

function makeBMP(width: number, height: number, bitsPerPixel: 4 | 8, commands: number[]): Uint8Array {
  const pixelOffset = 54 + palette.length * 4;
  const bytes = new Uint8Array(pixelOffset + commands.length);
  const view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]);
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, pixelOffset, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bitsPerPixel, true);
  view.setUint32(30, bitsPerPixel === 8 ? 1 : 2, true);
  view.setUint32(34, commands.length, true);
  view.setUint32(46, palette.length, true);
  for (const [index, [r, g, b]] of palette.entries()) bytes.set([b!, g!, r!, 127], 54 + index * 4);
  bytes.set(commands, pixelOffset);
  return bytes;
}

test('decodes RLE8 runs and odd-length literals, filling skipped pixels with palette index zero', () => {
  const bytes = makeBMP(6, 4, 8, [
    2,
    1,
    0,
    3,
    2,
    3,
    1,
    0,
    1,
    2,
    0,
    0, // bottom row
    0,
    2,
    2,
    1,
    2,
    3,
    0,
    0, // move up a row and right two pixels, then draw
    1,
    2,
    0,
    1, // top row and end of bitmap
  ]);
  const input = new Uint8Array(bytes.length + 5);
  input.set(bytes, 5);
  const image = decodeRleBMPToRGBA8(input.subarray(5));
  expect(image).toEqual({
    width: 6,
    height: 4,
    data: Uint8Array.from(
      [2, 0, 0, 0, 0, 0, 0, 0, 3, 3, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 3, 1, 2].flatMap((index) => palette[index]!),
    ),
  });
});

test('decodes RLE4 alternating runs and word-aligned literals with an unused final nibble', () => {
  const bytes = makeBMP(8, 2, 4, [
    3,
    0x12,
    0,
    5,
    0x32,
    0x10,
    0x3f,
    0,
    0,
    0, // bottom row
    8,
    0x30,
    0,
    1, // top row and end of bitmap
  ]);
  new DataView(bytes.buffer).setUint32(34, 0, true);
  expect(decodeRleBMPToRGBA8(bytes)).toEqual({
    width: 8,
    height: 2,
    data: Uint8Array.from([3, 0, 3, 0, 3, 0, 3, 0, 1, 2, 1, 3, 2, 1, 0, 3].flatMap((index) => palette[index]!)),
  });
});

test('leaves uncompressed BMPs and other formats to the caller', () => {
  const bytes = makeBMP(2, 1, 8, [0, 1]);
  new DataView(bytes.buffer).setUint32(30, 0, true);
  expect(decodeRleBMPToRGBA8(bytes)).toBeUndefined();
  expect(decodeRleBMPToRGBA8(new Uint8Array(bytes.length))).toBeUndefined();
});

test.each([
  [[7, 1, 0, 1], 'run exceeds image dimensions'],
  [[0, 2, 0], 'truncated RLE BMP delta'],
  [[0, 2, 0, 1, 0, 1], 'invalid RLE BMP delta'],
  [[0, 3, 1, 2, 3], 'truncated RLE BMP absolute run'],
  [[1, 4, 0, 1], 'invalid RLE BMP palette index'],
  [[1, 1], 'missing RLE BMP end-of-bitmap command'],
] as const)('rejects malformed RLE commands %j', (commands, message) => {
  expect(() => decodeRleBMPToRGBA8(makeBMP(6, 1, 8, [...commands]))).toThrow(message);
});

test('rejects palette offsets beyond the stream and unreasonable image dimensions', () => {
  const bytes = makeBMP(2, 1, 8, [0, 1]);
  const view = new DataView(bytes.buffer);
  view.setUint32(46, 5, true);
  expect(() => decodeRleBMPToRGBA8(bytes)).toThrow('invalid RLE BMP palette or pixel data offset');
  view.setInt32(18, 100_000, true);
  view.setInt32(22, 100_000, true);
  expect(() => decodeRleBMPToRGBA8(bytes)).toThrow('invalid RLE BMP dimensions or bit depth');
});

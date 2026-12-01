import { resolve } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { parseBMS } from '@be-music/chart-parser';
import { createBgaANSIRenderer, type BGAKittyImage } from './bga.ts';
import { loadFrameSource } from './bga-media.ts';
import { mapFrameSource } from './bga-frame-source.ts';

function center(image: BGAKittyImage): number[] {
  const index = (Math.floor(image.pixelHeight / 2) * image.pixelWidth + Math.floor(image.pixelWidth / 2)) * 3;
  return [...image.rgb.subarray(index, index + 3)];
}

test.each([false, true])(
  'starts an earlier video at its elapsed time, including overlays (streaming=%s)',
  async (streaming) => {
    const abort = new AbortController();
    try {
      const chart = parseBMS('#BPM 240\n#BMP01 bga-bordered.webm\n#00104:01\n#00207:01\n#00404:01');
      const renderer = (await createBgaANSIRenderer(chart, {
        baseDir: resolve('test/fixtures'),
        width: 32,
        height: 16,
        videoBGAStreaming: streaming,
        startAtSeconds: 2,
        signal: abort.signal,
      }))!;
      // The old base video is green at 1.75, then the layer starts red at 2. Both turn green before 3.
      expect(center(renderer.getKittyImage(1.75))[1]).toBeGreaterThan(200);
      expect(center(renderer.getKittyImage(2))[0]).toBeGreaterThan(200);
      expect(center(renderer.getKittyImage(2.75))[1]).toBeGreaterThan(200);
      expect(renderer.getANSILines(2.75)!.join('')).toContain('[48;2;');
    } finally {
      abort.abort();
    }
  },
  15_000,
);

test('preparing a mapped video finishes at EOF even when the requested position is later', async () => {
  const abort = new AbortController();
  try {
    const source = await loadFrameSource(
      resolve('test/fixtures/bga-bordered.webm'),
      'base',
      32,
      16,
      'nearest',
      true,
      abort.signal,
    );
    expect(source?.kind).toBe('video');
    const mapped = mapFrameSource(source!, (frame) => frame);
    if (mapped.kind !== 'video') throw new Error('Expected a video');
    await mapped.waitForFrame!(999);
    expect(mapped.frames).toHaveLength(2);
    abort.abort();
    await expect(mapped.waitForFrame!(1)).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    abort.abort();
  }
}, 15_000);

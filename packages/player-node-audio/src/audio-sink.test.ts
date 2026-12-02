import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import {
  createBrowserAudioSink,
  createNodeAudioSink,
  type WebAudioBufferLike,
  type WebAudioContextLike,
} from './audio-sink.ts';

const { loadOptionalNodeModuleMock } = vi.hoisted(() => ({ loadOptionalNodeModuleMock: vi.fn() }));
vi.mock('@be-music/shared-utils/optional-node-module', () => ({ loadOptionalNodeModule: loadOptionalNodeModuleMock }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function createMockContext(currentTimeRef: { value: number }) {
  const starts: number[] = [];
  const suspend = vi.fn(async () => undefined);
  const resume = vi.fn(async () => undefined);

  const context: WebAudioContextLike = {
    get currentTime() {
      return currentTimeRef.value;
    },
    destination: {},
    createBuffer: (_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => ({
      buffer: null,
      connect: () => undefined,
      start: (when = 0) => {
        starts.push(when);
      },
    }),
    suspend,
    resume,
  };

  return {
    context,
    starts,
    suspend,
    resume,
  };
}

describe('audio-sink', () => {
  test('tracks output and scheduled clock state across buffered writes', () => {
    const currentTimeRef = { value: 1.25 };
    const { context, starts } = createMockContext(currentTimeRef);
    const sink = createBrowserAudioSink(context, {
      sampleRate: 1_000,
      channels: 2,
      samplesPerFrame: 256,
      mode: 'manual',
    });

    expect(sink.getClockState()).toEqual({
      outputSeconds: 1.25,
      scheduledSeconds: 1.25,
    });

    const chunk = new Uint8Array(new Int16Array(8).buffer);
    sink.write(chunk);

    expect(starts).toEqual([1.25]);
    expect(sink.getClockState()).toEqual({
      outputSeconds: 1.25,
      scheduledSeconds: 1.254,
    });

    currentTimeRef.value = 1.252;
    expect(sink.getClockState()).toEqual({
      outputSeconds: 1.252,
      scheduledSeconds: 1.254,
    });

    currentTimeRef.value = 1.3;
    expect(sink.getClockState()).toEqual({
      outputSeconds: 1.3,
      scheduledSeconds: 1.3,
    });
  });

  test('forwards suspend and resume to the audio context', async () => {
    const currentTimeRef = { value: 0 };
    const { context, suspend, resume } = createMockContext(currentTimeRef);
    const sink = createBrowserAudioSink(context, {
      sampleRate: 44_100,
      channels: 2,
      samplesPerFrame: 256,
      mode: 'auto',
    });

    await sink.suspend();
    await sink.resume();

    expect(suspend).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledTimes(1);
  });
  test('uses one persistent ScriptProcessor stream for Bun when available', async () => {
    vi.stubGlobal('Bun', {});
    const currentTimeRef = { value: 2 };
    let processor:
      | {
          connect: ReturnType<typeof vi.fn>;
          disconnect: ReturnType<typeof vi.fn>;
          onaudioprocess: ((event: { outputBuffer: WebAudioBufferLike }) => void) | null;
        }
      | undefined;
    const close = vi.fn(async () => undefined);
    const createBufferSource = vi.fn();

    class MockAudioContext {
      get currentTime() {
        return currentTimeRef.value;
      }
      destination = {};
      createBuffer = vi.fn();
      createBufferSource = createBufferSource;
      createScriptProcessor = vi.fn(() => {
        processor = {
          connect: vi.fn(),
          disconnect: vi.fn(),
          onaudioprocess: null,
        };
        return processor;
      });
      close = close;
    }

    loadOptionalNodeModuleMock.mockResolvedValueOnce({ AudioContext: MockAudioContext });
    const sink = await createNodeAudioSink({
      sampleRate: 44_100,
      channels: 2,
      samplesPerFrame: 1_024,
      mode: 'manual',
    });
    const pcm = new Int16Array(1_024 * 2);
    pcm[0] = 8_192;
    pcm[1] = -8_192;

    expect(sink?.label).toBe('node-webaudio-script-stream');
    expect(sink?.write(new Uint8Array(pcm.buffer))).toBe(true);
    expect(createBufferSource).not.toHaveBeenCalled();
    expect(sink?.getClockState().scheduledSeconds).toBeCloseTo(2 + 1_024 / 44_100);

    const outputChannels = [new Float32Array(1_024), new Float32Array(1_024)];
    processor?.onaudioprocess?.({
      outputBuffer: {
        getChannelData: (channel) => outputChannels[channel]!,
      },
    });
    expect(outputChannels[0]![0]).toBe(0.25);
    expect(outputChannels[1]![0]).toBe(-0.25);
    expect(sink?.getClockState().scheduledSeconds).toBe(2);

    outputChannels.forEach((channel) => channel.fill(1));
    processor?.onaudioprocess?.({ outputBuffer: { getChannelData: (channel) => outputChannels[channel]! } });
    expect(outputChannels.every((channel) => channel.every((sample) => sample === 0))).toBe(true);

    // Drive the ring past its capacity repeatedly without allocating native sources.
    for (let index = 0; index < 40; index += 1) {
      sink?.write(new Uint8Array(pcm.buffer));
      processor?.onaudioprocess?.({ outputBuffer: { getChannelData: (channel) => outputChannels[channel]! } });
      expect(outputChannels[0]![0]).toBe(0.25);
      expect(outputChannels[1]![0]).toBe(-0.25);
    }
    expect(createBufferSource).not.toHaveBeenCalled();
    const onError = vi.fn();
    sink?.onError(onError);
    expect(sink?.write(new Uint8Array(44_100 * 4))).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    await sink?.end();
    sink?.destroy();
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(processor?.disconnect).toHaveBeenCalledTimes(1);
  });

  test.each([
    [256, 2048],
    [300, 2048],
    [Number.NaN, 2048],
    [32768, 16384],
  ])('selects a supported native buffer size for %s requested frames', async (requested, expected) => {
    vi.stubGlobal('Bun', {});
    const createScriptProcessor = vi.fn(() => ({ connect: vi.fn(), onaudioprocess: null }));
    const { context } = createMockContext({ value: 0 });
    loadOptionalNodeModuleMock.mockResolvedValueOnce({
      AudioContext: class {
        constructor() {
          return { ...context, createScriptProcessor };
        }
      },
    });
    const sink = await createNodeAudioSink({
      sampleRate: 44100,
      channels: 1,
      samplesPerFrame: requested,
      mode: 'auto',
    });
    expect(createScriptProcessor).toHaveBeenCalledWith(expected, 1, 1);
    sink?.destroy();
  });

  test('keeps scheduled audio buffers outside Bun', async () => {
    const { context, starts } = createMockContext({ value: 0 });
    const createScriptProcessor = vi.fn();
    loadOptionalNodeModuleMock.mockResolvedValueOnce({
      AudioContext: class {
        constructor() {
          return { ...context, createScriptProcessor };
        }
      },
    });
    const sink = await createNodeAudioSink({ sampleRate: 44100, channels: 2, samplesPerFrame: 256, mode: 'auto' });
    sink?.write(new Uint8Array(new Int16Array(512).buffer));
    expect(createScriptProcessor).not.toHaveBeenCalled();
    expect(starts).toHaveLength(1);
    sink?.destroy();
  });
});

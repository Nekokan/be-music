import { afterEach, expect, test, vi } from 'vite-plus/test';
import { resolveChart } from '@be-music/chart-model';
import { createEmptyJSON, type BeMusicEvent, type BeMusicJSON } from '@be-music/chart-source';
import { renderSingleSample } from '@be-music/audio-sample';
import { createNodeAudioSink } from './audio-sink.ts';
import { createNodeAudioSession } from './session.ts';

vi.mock('@be-music/audio-sample', () => ({ renderSingleSample: vi.fn() }));
vi.mock('./audio-sink.ts', () => ({ createNodeAudioSink: vi.fn() }));
afterEach(() => vi.useRealTimers());

async function setup(json: BeMusicJSON, speed = 1) {
  vi.useFakeTimers();
  const sampleRate = 44_100;
  const samples = Float32Array.from({ length: sampleRate * 2 }, (_, index) => index / (sampleRate * 4));
  vi.mocked(renderSingleSample).mockResolvedValue({
    sampleRate,
    left: samples,
    right: samples,
    durationSeconds: 2,
    peak: 0.5,
  });
  const chunks: Buffer[] = [];
  vi.mocked(createNodeAudioSink).mockResolvedValue({
    runtime: 'node',
    engine: 'webaudio',
    label: 'test',
    write: (chunk) => {
      chunks.push(Buffer.from(chunk));
      return true;
    },
    waitWritable: async () => undefined,
    end: async () => undefined,
    destroy: () => undefined,
    onError: () => undefined,
    getClockState: () => ({ outputSeconds: 0, scheduledSeconds: 0 }),
    suspend: async () => undefined,
    resume: async () => undefined,
  });
  const session = (await createNodeAudioSession({
    json,
    resolvedChart: resolveChart(json),
    mode: 'auto',
    options: { speed, compressor: false, limiter: false },
  }))!;
  return {
    session,
    firstSample: async () => {
      session.start();
      await vi.advanceTimersByTimeAsync(0);
      return chunks[0]!.readInt16LE(0) / 32767;
    },
    dispose: async () => {
      const done = session.dispose();
      await vi.advanceTimersByTimeAsync(400);
      await done;
    },
  };
}

function chart() {
  const json = createEmptyJSON('bms');
  json.resources.wav = { '01': 'long.wav' };
  json.events = [{ measure: 0, channel: '01', position: [0, 1], value: '01' }];
  return json;
}

test.each([
  [1, 1],
  [2, 1],
  [1, 0.123456],
])('resumes ringing audio at speed %s and offset %s', async (speed, offset) => {
  const json = chart();
  const audio = await setup(json, speed);
  try {
    audio.session.triggerEventAt!(json.events[0]!, offset);
    expect(audio.session.getActiveAudioVoiceCount!()).toBe(1);
    expect(await audio.firstSample()).toBeCloseTo(offset / 4, 4);
  } finally {
    await audio.dispose();
  }
});

test('does not restart a sample that ended before the seek target', async () => {
  const json = chart();
  const audio = await setup(json);
  try {
    audio.session.triggerEventAt!(json.events[0]!, 2);
    expect(audio.session.getActiveAudioVoiceCount!()).toBe(0);
    expect(await audio.firstSample()).toBe(0);
  } finally {
    await audio.dispose();
  }
});

test('keeps the most recent BMS WAV trigger when keysounds and BGM are restored out of order', async () => {
  const json = chart();
  json.events.unshift({ measure: 0, channel: '11', position: [0, 1], value: '01' });
  const audio = await setup(json);
  try {
    audio.session.seek!(1);
    audio.session.triggerEventAt!(json.events[1]!, 0.25);
    audio.session.triggerEventAt!(json.events[0]!, 1);
    expect(audio.session.getActiveAudioVoiceCount!()).toBe(1);
    expect(await audio.firstSample()).toBeCloseTo(0.25 / 4, 4);
  } finally {
    await audio.dispose();
  }
});

test('applies the note playback rate to the elapsed offset', async () => {
  const json = chart();
  json.sourceFormat = 'lrx';
  json.events[0]!.lrx = { frequency: 22_050, offsetMs: 250 };
  const audio = await setup(json);
  try {
    audio.session.triggerEventAt!(json.events[0]!, 1);
    expect(await audio.firstSample()).toBeCloseTo(0.75 / 4, 4);
  } finally {
    await audio.dispose();
  }
});

test('seeking clears voices and restores dynamic gains before restarting sounds', async () => {
  const json = chart();
  const audio = await setup(json);
  try {
    audio.session.triggerEvent!(json.events[0]!);
    audio.session.triggerEvent!({ measure: 0, position: [0, 1], channel: '97', value: '40' });
    audio.session.seek!(1);
    expect(audio.session.getActiveAudioVoiceCount!()).toBe(0);
    audio.session.triggerEventAt!(json.events[0]!, 1);
    expect(await audio.firstSample()).toBeCloseTo(0.25, 4);
  } finally {
    await audio.dispose();
  }
});

test.each([
  ['01', '97'],
  ['11', '98'],
])('restores channel %s and its gain while paused', async (channel, volumeChannel) => {
  const json = chart();
  json.events[0]!.channel = channel;
  const audio = await setup(json);
  try {
    audio.session.pause();
    audio.session.seek!(1);
    audio.session.triggerEvent!({ measure: 0, position: [0, 1], channel: volumeChannel, value: '80' });
    audio.session.triggerEvent!(json.events[0]!);
    expect(audio.session.getActiveAudioVoiceCount!()).toBe(0);
    audio.session.triggerEventAt!(json.events[0]!, 1);
    expect(audio.session.getActiveAudioVoiceCount!()).toBe(1);
    audio.session.resume();
    expect(await audio.firstSample()).toBeCloseTo((0.25 * 128) / 255, 4);
  } finally {
    await audio.dispose();
  }
});

test('adds a seek offset to a bmson slice without restarting its fade or extending its end', async () => {
  const json = createEmptyJSON('bmson');
  json.metadata.bpm = 120;
  json.resources.wav = { '01': 'stem.wav' };
  json.events = [
    { measure: 0, channel: '01', position: [0, 1], value: '01', bmson: { c: false } },
    { measure: 0, channel: '01', position: [1, 4], value: '01', bmson: { c: true } },
    { measure: 0, channel: '01', position: [1, 2], value: '01', bmson: { c: true } },
  ];
  const audio = await setup(json);
  try {
    audio.session.triggerEventAt!(json.events[1]!, 0.75);
    expect(audio.session.getActiveAudioVoiceCount!()).toBe(0);
    audio.session.triggerEventAt!(json.events[1]!, 0.25);
    expect(await audio.firstSample()).toBeCloseTo(0.75 / 4, 4);
  } finally {
    await audio.dispose();
  }
});

test('a fresh bmson trigger at the seek position can retrigger a resumed slice', async () => {
  const json = createEmptyJSON('bmson');
  json.metadata.bpm = 120;
  json.resources.wav = { '01': 'stem.wav' };
  const event: BeMusicEvent = { measure: 0, channel: '01', position: [0, 1], value: '01', bmson: { c: false } };
  json.events = [event];
  const audio = await setup(json);
  try {
    audio.session.triggerEventAt!(event, 0.25);
    audio.session.triggerEvent!(event);
    expect(audio.session.getActiveAudioVoiceCount!()).toBe(1);
    expect(await audio.firstSample()).toBe(0);
  } finally {
    await audio.dispose();
  }
});

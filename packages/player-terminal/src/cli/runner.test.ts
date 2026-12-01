import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { main } from './runner.ts';

const settingsHome = vi.hoisted(() => ({ directory: '' }));
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => settingsHome.directory,
}));

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'be-music-cli-test-'));
  settingsHome.directory = root;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function run(...args: string[]): Promise<{ stdout: string; exitCode: typeof process.exitCode }> {
  const originalArgv = process.argv;
  const originalExitCode = process.exitCode;
  const output: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  });
  try {
    process.argv = [process.execPath, 'bms-player', ...args];
    process.exitCode = 0;
    await main();
    return { stdout: output.join(''), exitCode: process.exitCode };
  } finally {
    process.argv = originalArgv;
    process.exitCode = originalExitCode;
    write.mockRestore();
  }
}

test('reports an unknown ruleset as an error with usage', async () => {
  const result = await run('chart.bms', '--ruleset', 'not-a-ruleset');
  expect(result.exitCode).toBe(1);
  expect(result.stdout).toContain('Unknown --ruleset "not-a-ruleset"');
  expect(result.stdout).toContain('Usage:');
});

test.skipIf(process.platform === 'win32')(
  'runs through the installed command symlink',
  async () => {
    const command = join(root, 'be-music-player');
    await symlink(fileURLToPath(new URL('../cli.ts', import.meta.url)), command);
    const { stdout } = await promisify(execFile)(process.execPath, ['--conditions=source', command, '--help']);
    expect(stdout).toContain('Usage: be-music-player');
    expect(stdout).toContain('--measure <0-999>');
  },
  15_000,
);

test('reports an empty chart library with a nonzero exit code', async () => {
  const library = join(root, 'library');
  await mkdir(library);
  await writeFile(join(library, 'readme.txt'), 'No charts yet');
  const result = await run(library);
  expect(result.exitCode).toBe(1);
  expect(result.stdout).toContain(`No chart files found in directory: ${library}`);
  expect(result.stdout).not.toContain('Selected chart:');
});

test('starts at the requested measure using resolved branches, BPM, STOP and measure length', async () => {
  const chart = join(root, 'measure.bms');
  await writeFile(
    chart,
    [
      '#TITLE Measure start',
      '#BPM 120',
      '#WAV01 key.wav',
      '#STOP01 192',
      '#00011:01',
      '#00009:0001',
      '#00002:0.5',
      '#SETRANDOM 2',
      '#IF 1',
      '#00103:3C',
      '#ELSE',
      '#00103:F0',
      '#ENDIF',
      '#ENDRANDOM',
      '#00211:01',
      '#00311:01',
    ].join('\n'),
  );
  // Measure 0: 1 s plus a 2 s STOP; measure 1: 1 s at 240 BPM. Measure 2 starts at 4 s.
  const result = await run(chart, '--measure', '2', '--speed', '4', '--no-tui', '--no-audio');
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain('EVENT time:0:04.00 kind:seek');
  expect(result.stdout).toMatch(/EX-SCORE:\s*6\s*\/\s*6/);
}, 15_000);

test('autoplays the first chart of a directory in a pipe and remembers the chart and hi-speed', async () => {
  const library = join(root, 'library');
  await mkdir(library);
  const first = join(library, 'a-first.bms');
  await writeFile(first, '#TITLE First\n#BPM 120\n#WAV01 key.wav\n#00111:0101\n');
  await writeFile(join(library, 'b-second.bms'), '#TITLE Second\n#BPM 120\n#WAV01 key.wav\n#00111:01\n');
  const result = await run(library, '--auto', '--no-tui', '--no-audio', '--high-speed', '2.5');
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain(`Selected chart: ${first}`);
  expect(result.stdout).toMatch(/EX-SCORE:\s*4\s*\/\s*4/);
  expect(result.stdout).not.toContain('b-second.bms');

  const config = JSON.parse(await readFile(join(root, '.be-music', 'player.json'), 'utf8'));
  expect(config).toMatchObject({
    playMode: 'auto',
    highSpeed: 2.5,
    lastSelectedChartFileByDirectory: { [resolve(library)]: first },
  });
}, 15_000);

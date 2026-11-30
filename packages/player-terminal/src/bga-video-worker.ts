import { parentPort, workerData } from 'node:worker_threads';
import { createAbortError, isAbortError } from '@be-music/shared-utils/core';
import { decodeVideoFramesStreamDirect, type DecodedVideoFrame } from './bga-video.ts';
import { convertImageToSourceFrame, type ANSIFrame, type FrameMode } from './bga-frame.ts';

interface VideoDecodeWorkerInitData {
  videoPath: string;
  mode: FrameMode;
  stopAfterFirstFrame: boolean;
  preserveVideoBorders: boolean;
  prebufferSeconds?: number;
}

const port = parentPort;
const initData = workerData as VideoDecodeWorkerInitData;

void bootstrap().catch((error) => {
  if (isAbortError(error)) {
    port?.close();
    process.exit(0);
    return;
  }
  postMessage({
    kind: 'error',
    name: error instanceof Error ? error.name : undefined,
    message: error instanceof Error ? error.message : String(error),
  });
  port?.close();
  throw error;
});

async function bootstrap(): Promise<void> {
  if (!port) {
    throw new Error('Video decode worker parent port is unavailable');
  }

  const abortController = new AbortController();
  let continueDecoding: (() => void) | undefined;
  let bufferLimitSeconds = initData.prebufferSeconds ?? Infinity;
  let framesSinceBufferLimit = 0;
  port.on('message', (message: { kind?: string } | null) => {
    if (message?.kind === 'abort') abortController.abort(createAbortError());
    if (message?.kind === 'abort' || message?.kind === 'continue') {
      continueDecoding?.();
      continueDecoding = undefined;
    }
  });

  try {
    const result = await decodeVideoFramesStreamDirect(
      initData.videoPath,
      (frame) => {
        const sourceFrame = convertDecodedVideoFrameToSourceFrame(frame, initData.mode, initData.preserveVideoBorders);
        framesSinceBufferLimit += 1;
        const bufferLimitReached =
          initData.prebufferSeconds !== undefined &&
          (frame.seconds >= bufferLimitSeconds || framesSinceBufferLimit >= 90);
        postMessage(
          {
            kind: 'frame',
            bufferLimitReached,
            frame: {
              seconds: frame.seconds,
              width: sourceFrame.width,
              height: sourceFrame.height,
              rgb: sourceFrame.rgb,
              opaqueMask: sourceFrame.opaqueMask,
              ...(sourceFrame.alpha ? { alpha: sourceFrame.alpha } : {}),
            },
          },
          [
            sourceFrame.rgb.buffer as ArrayBuffer,
            sourceFrame.opaqueMask.buffer as ArrayBuffer,
            ...(sourceFrame.alpha ? [sourceFrame.alpha.buffer as ArrayBuffer] : []),
          ],
        );
        if (bufferLimitReached) {
          framesSinceBufferLimit = 0;
          bufferLimitSeconds = frame.seconds + 1;
          return new Promise<void>((resolve) => {
            continueDecoding = resolve;
          });
        }
      },
      abortController.signal,
      {
        onReady: (info) => {
          postMessage({
            kind: 'ready',
            info,
          });
        },
        stopAfterFirstFrame: initData.stopAfterFirstFrame,
      },
    );

    postMessage({
      kind: 'done',
      result,
    });
    port.close();
  } catch (error) {
    postMessage({
      kind: 'error',
      name: error instanceof Error ? error.name : undefined,
      message: error instanceof Error ? error.message : String(error),
    });
    port.close();
  }
}

function postMessage(message: unknown, transferList?: ArrayBuffer[]): void {
  port?.postMessage(message, transferList ?? []);
}

function convertDecodedVideoFrameToSourceFrame(
  frame: DecodedVideoFrame,
  mode: FrameMode,
  preserveVideoBorders: boolean,
): ANSIFrame {
  return convertImageToSourceFrame(
    { width: frame.width, height: frame.height, data: frame.rgba, format: 'video' },
    mode,
    preserveVideoBorders,
  );
}

/// <reference lib="webworker" />

import { synthesizeMusic, type MusicTrack } from './audio-synthesis.ts';

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = (event: MessageEvent<{ track: MusicTrack; sampleRate: number }>) => {
  const { track, sampleRate } = event.data;
  const samples = synthesizeMusic(track, sampleRate);
  worker.postMessage(samples, [samples.buffer]);
};

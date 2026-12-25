import type { Matrix3 } from '@treblewise/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

const changes = vi.hoisted(() => ({ at: [] as number[] }));
vi.mock('@/vision/changeGate.js', async (original) => ({
  ...(await original<typeof import('@/vision/changeGate.js')>()),
  changesAt: vi.fn(async () => changes.at),
}));

import { newDarts } from '@/vision/autoscore.js';
import type { Detection, Detector } from '@/vision/detector.js';

const ID: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const frame = { jpeg: new Blob(['x']), width: 10, height: 10 };
const seen = (x: number, confidence: number): Detection => ({
  img: { x, y: 0 }, board: { x, y: 0 }, hit: { sector: 11, ring: 'single', value: 11 }, confidence,
});
const spot = seen(-80, 0.9);
const dart = seen(40, 0.6);
const detector = { detect: async () => [spot, dart] } as unknown as Detector;
const read = (previous: typeof frame | null) => newDarts(detector, frame, { toBoard: ID, toImage: ID }, [], previous);

describe('a dark spot in the sisal', () => {
  afterEach(() => (changes.at = []));

  it('is not the first dart: it was there on the empty board', async () => {
    changes.at = [0.4, 22];
    expect(await read(frame)).toEqual([dart]);
  });

  it('hides no dart that lands on it', async () => {
    changes.at = [18, 0];
    expect(await read(frame)).toEqual([spot]);
  });

  const faint = seen(100, 0.18);
  const unsure = { detect: async () => [spot, faint] } as unknown as Detector;
  const readFaint = (previous: typeof frame | null) => newDarts(unsure, frame, { toBoard: ID, toImage: ID }, [], previous);

  it('gives way to a dart the model is unsure of, where the board clearly changed', async () => {
    changes.at = [0.4, 22];
    expect(await readFaint(frame)).toEqual([faint]);
  });

  it('is not replaced by an unsure one where little changed, nor is a sure dart', async () => {
    changes.at = [0.4, 7];
    expect(await readFaint(frame)).toEqual([]);
    changes.at = [18, 22];
    expect(await readFaint(frame)).toEqual([spot]);
  });

  it('cannot be told apart without a photograph of the empty board', async () => {
    expect(await read(null)).toEqual([spot, dart]);
  });
});

import { scoreAt, type Matrix3 } from '@treblewise/core';
import { describe, expect, it, vi } from 'vitest';

import type { Calibration } from '@/storage/types.js';
import type { Detection, Detector } from '@/vision/detector.js';
import { createFusedReader, fuse, type HelperCamera } from '@/vision/fuse.js';

const ID: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const seen = (x: number, y: number, confidence: number): Detection => ({ img: { x, y }, board: { x, y }, hit: scoreAt({ x, y }), confidence });

describe('one dart seen by several cameras', () => {
  it('takes what two agree on over what one is surer of', () => {
    const [best] = fuse([[seen(-80, 0, 0.8), seen(0, 100, 0.5)], [seen(2, 104, 0.6)]], ID);
    expect(best!.board.y).toBeGreaterThan(100);
    expect(best!.board.y).toBeLessThan(104);
  });

  it('finds a dart hidden from the main camera, if the other is sure of it', () => {
    expect(fuse([[], [seen(0, 100, 0.7)]], ID)).toHaveLength(1);
    expect(fuse([[], [seen(0, 100, 0.35)]], ID)).toHaveLength(0);
  });

  it('keeps two darts one camera sees side by side apart', () => {
    expect(fuse([[seen(0, 100, 0.7), seen(5, 100, 0.7)], [seen(1, 100, 0.6)]], ID)).toHaveLength(2);
  });

  it('leaves a single camera as it was', () => {
    expect(fuse([[seen(0, 100, 0.35)]], ID)).toHaveLength(1);
  });
});

describe('the reader', () => {
  const frame = () => ({ jpeg: new Blob(['x']), width: 10, height: 10 });
  const calibration = { toImage: ID, toBoard: ID, width: 10, height: 10 } as Calibration;
  const detector = {} as Detector;

  it('compares a helper with its own photographs: the empty board first, then the last one', async () => {
    const [empty, one, two, main] = [frame(), frame(), frame(), frame()];
    const photos = [empty, one, two];
    const helper: HelperCamera = { id: 'b', calibration, requestPhoto: async () => photos.shift()! };
    const read = vi.fn(async (..._: unknown[]) => [seen(0, 100, 0.6)]);
    const reader = createFusedReader(() => [helper], () => null, read as never);
    reader.boardEmpty();
    await new Promise((resolve) => setTimeout(resolve));
    await reader.newDarts(detector, main, calibration, [], null);
    await reader.newDarts(detector, main, calibration, [{ board: { x: 0, y: 100 } }], main);
    expect(read.mock.calls[1]!.slice(1)).toEqual([one, calibration, [], empty, null]);
    expect(read.mock.calls[1]![4]).toBe(empty);
    expect(read.mock.calls[3]![4]).toBe(one);
  });

  it('goes on without a helper that does not answer', async () => {
    const helper: HelperCamera = { id: 'b', calibration, requestPhoto: async () => null };
    const reader = createFusedReader(() => [helper], () => null, (async () => [seen(0, 100, 0.4)]) as never);
    expect(await reader.newDarts(detector, frame(), calibration, [], null)).toHaveLength(1);
  });
});

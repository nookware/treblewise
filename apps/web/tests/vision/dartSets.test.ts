import { TIP_THRESHOLD, scoreAt, type Matrix3 } from '@treblewise/core';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Calibration } from '@/storage/types.js';
import { useDartSetsStore } from '@/store/dartSets.js';
import { newDarts } from '@/vision/autoscore.js';
import { compare, learn, tune, tuningFor, type DartSample, type DartSet } from '@/vision/dartSets.js';
import type { Detection, Detector } from '@/vision/detector.js';

const ID: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const AWAY: Matrix3 = [1, 0, 90, 0, 1, 0, 0, 0, 1];
const seen = (x: number, y: number, confidence = 0.6): Detection => ({ img: { x, y }, board: { x, y }, hit: scoreAt({ x, y }), confidence });
const sample = (x: number, y: number, confidence = 0.6): DartSample => ({ camera: 'a', off: { x, y }, confidence });
const steady = [sample(4, -3), sample(5, -3), sample(4, -4), sample(5, -2)];

describe('calibrating darts', () => {
  it('pairs each marked tip with the reading nearest to it, and a hidden one with none', () => {
    const samples = compare([{ x: 0, y: 100 }, { x: 8, y: 100 }, { x: -100, y: 0 }], [seen(1, 100), seen(9, 101)], 'a');
    expect(samples.map(({ off }) => off)).toEqual([{ x: -1, y: 0 }, { x: -1, y: -1 }, null]);
  });

  it('learns a miss that is always to the same side', () => {
    const { tuning, before, after } = learn(steady);
    expect(tuning.shift).toEqual({ x: 4.5, y: -3 });
    expect(after!).toBeLessThan(before! / 3);
  });

  it('moves nothing when the misses go every way, or are too few', () => {
    expect(learn([sample(5, 0), sample(-5, 0), sample(0, 5), sample(0, -5)]).tuning.shift).toEqual({ x: 0, y: 0 });
    expect(learn(steady.slice(1)).tuning).toEqual({ shift: { x: 0, y: 0 }, threshold: TIP_THRESHOLD });
  });

  it('asks for less certainty of darts it is never sure of, within limits, and not more', () => {
    expect(learn(steady.map((one) => ({ ...one, confidence: 0.25 }))).tuning.threshold).toBeCloseTo(0.2);
    expect(learn(steady.map((one) => ({ ...one, confidence: 0.11 }))).tuning.threshold).toBe(0.15);
    expect(learn(steady).tuning.threshold).toBe(TIP_THRESHOLD);
  });

  it('drops the shift once the phone stands elsewhere', () => {
    const set: DartSet = { id: 's', name: '', players: [], samples: steady, views: { a: ID } };
    expect(tuningFor(set, 'a', ID)!.shift.x).toBe(4.5);
    expect(tuningFor(set, 'a', AWAY)!.shift).toEqual({ x: 0, y: 0 });
    expect(tuningFor(set, 'b', ID)).toBeNull();
  });

  it('can turn a single into the treble it was', () => {
    const [dart] = tune([seen(0, 95)], { shift: { x: 0, y: 8 }, threshold: 0.15 }, ID);
    expect(dart).toMatchObject({ hit: { ring: 'treble', sector: 20 }, img: { x: 0, y: 103 }, confidence: 1 });
  });

  it('only settles for less certainty with a photograph to compare with', async () => {
    const detect = vi.fn(async () => [] as Detection[]);
    const frame = { jpeg: new Blob(), width: 1, height: 1 };
    const tuning = { shift: { x: 0, y: 0 }, threshold: 0.15 };
    const read = (previous: typeof frame | null) => newDarts({ detect } as unknown as Detector, frame, { toBoard: ID, toImage: ID }, [], previous, tuning);
    await read(null);
    await read(frame);
    expect(detect.mock.calls.map((call: unknown[]) => call[2])).toEqual([TIP_THRESHOLD, 0.15]);
  });
});

describe('the dart sets', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('knows whose are whose, and survives a reload', () => {
    const sets = useDartSetsStore();
    const one = sets.add('one');
    expect(sets.of('ann')?.id).toBe(one);
    const two = sets.add('two');
    expect(sets.of('ann')).toBeNull();
    sets.give(one, 'ann', true);
    sets.give(two, 'ann', true);
    sets.give(one, 'tom', true);
    setActivePinia(createPinia());
    expect(useDartSetsStore().of('ann')?.id).toBe(two);
    expect(useDartSetsStore().of('tom')?.id).toBe(one);
    expect(useDartSetsStore().of('guest')).toBeNull();
  });

  it('starts a camera over once it has moved, and leaves the others', () => {
    const sets = useDartSetsStore();
    const id = sets.add('one');
    const calibration = { toImage: ID } as Calibration;
    const other = { ...sample(1, 1), camera: 'b' };
    sets.learnFrom(id, [{ camera: 'a', calibration, samples: steady, moved: false }, { camera: 'b', calibration, samples: [other], moved: false }]);
    sets.learnFrom(id, [{ camera: 'a', calibration, samples: [sample(9, 9)], moved: true }]);
    expect(sets.sets[0]!.samples).toEqual([other, sample(9, 9)]);
  });
});

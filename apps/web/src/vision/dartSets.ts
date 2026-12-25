/**
 * Dart sets: how the model reads one person's darts.
 *
 * The model learnt from other people's darts. With some it stops a few
 * millimetres short of the tip, always to the same side as seen from one
 * phone, and of others it is less sure than it should be. A dart set is
 * calibrated by marking the real tips on a few photographs; what the model
 * made of the same darts then says how far to move its readings, and how
 * unsure it may be and still be right.
 */

import { TIP_THRESHOLD, applyHomography, scoreAt, type Matrix3, type Point } from '@treblewise/core';

import type { Detection } from './detector.js';

/** One marked dart, as one camera saw it. */
export interface DartSample {
  /** Which phone; `HERE` is this device's own camera. */
  camera: string;
  /** From the model's reading to the real tip, in board millimetres; null when the model did not see the dart. */
  off: Point | null;
  confidence: number;
}

export interface DartSet {
  id: string;
  name: string;
  /** Who throws them. */
  players: string[];
  samples: DartSample[];
  /** Per camera, where it stood: seen from elsewhere, the readings are off to another side. */
  views: Record<string, Matrix3>;
}

export interface DartTuning {
  /** Added to every reading, in board millimetres. */
  shift: Point;
  /** How sure the model has to be of a tip. */
  threshold: number;
}

/** The camera of a device playing on its own. */
export const HERE = 'here';
/** What the model is asked for while calibrating: far below what counts in a game. */
export const CALIBRATING_THRESHOLD = 0.1;
/** Fewer darts than this say nothing about the next one. */
export const ENOUGH_SAMPLES = 4;
/** A reading further from the marked tip than this is of something else. */
const REACH_MM = 25;
const LOWEST_THRESHOLD = 0.15;
/** How far the board may move in the picture, as a part of its size, before the camera stands elsewhere. */
const SAME_VIEW = 0.12;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};
const middle = (points: readonly Point[]): Point => ({ x: median(points.map(({ x }) => x)), y: median(points.map(({ y }) => y)) });
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** What the model made of darts whose tips are known, nearest pairs first. */
export function compare(tips: readonly Point[], seen: readonly Detection[], camera: string): DartSample[] {
  const pairs = tips
    .flatMap((tip, t) => seen.map((found, s) => ({ t, s, far: Math.hypot(tip.x - found.board.x, tip.y - found.board.y) })))
    .filter(({ far }) => far <= REACH_MM)
    .sort((a, b) => a.far - b.far);
  const samples: DartSample[] = tips.map(() => ({ camera, off: null, confidence: 0 }));
  const used = new Set<number>();
  for (const { t, s } of pairs) {
    if (samples[t]!.off || used.has(s)) continue;
    used.add(s);
    const { board, confidence } = seen[s]!;
    samples[t] = { camera, off: { x: tips[t]!.x - board.x, y: tips[t]!.y - board.y }, confidence };
  }
  return samples;
}

export interface Learnt {
  tuning: DartTuning;
  darts: number;
  found: number;
  /** The average miss in millimetres as the model reads, and with the shift, on darts the shift was not learnt from. */
  before: number | null;
  after: number | null;
}

/**
 * What the samples of one camera teach. The shift is only used when it would
 * have helped each dart, learnt from the others alone: a model that is off to
 * a different side every time cannot be put right by moving it.
 */
export function learn(samples: readonly DartSample[]): Learnt {
  const found = samples.flatMap(({ off, confidence }) => (off ? [{ off, confidence }] : []));
  const none = { shift: { x: 0, y: 0 }, threshold: TIP_THRESHOLD };
  if (found.length < ENOUGH_SAMPLES) return { tuning: none, darts: samples.length, found: found.length, before: null, after: null };
  const offs = found.map(({ off }) => off);
  const before = mean(offs.map(({ x, y }) => Math.hypot(x, y)));
  const shifted = mean(
    offs.map((off, index) => {
      const others = middle(offs.filter((_, other) => other !== index));
      return Math.hypot(off.x - others.x, off.y - others.y);
    }),
  );
  const helps = shifted < before * 0.9;
  const unsure = Math.min(...found.map(({ confidence }) => confidence)) * 0.8;
  return {
    tuning: {
      shift: helps ? middle(offs) : none.shift,
      threshold: Math.min(TIP_THRESHOLD, Math.max(LOWEST_THRESHOLD, unsure)),
    },
    darts: samples.length,
    found: found.length,
    before,
    after: helps ? shifted : before,
  };
}

const RIM: readonly Point[] = [{ x: 0, y: 170 }, { x: 170, y: 0 }, { x: 0, y: -170 }, { x: -170, y: 0 }];

/** Whether two calibrations (board → image) are of a camera in about the same place. */
export function sameView(a: Matrix3, b: Matrix3): boolean {
  const [one, two] = [a, b].map((toImage) => RIM.map((point) => applyHomography(toImage, point))) as [Point[], Point[]];
  const size = Math.hypot(one[0]!.x - one[2]!.x, one[0]!.y - one[2]!.y);
  return one.every((point, index) => Math.hypot(point.x - two[index]!.x, point.y - two[index]!.y) <= size * SAME_VIEW);
}

/** How to read this set through this camera, or null to read as ever. */
export function tuningFor(set: DartSet | null, camera: string, toImage: Matrix3): DartTuning | null {
  const samples = set?.samples.filter((sample) => sample.camera === camera) ?? [];
  if (samples.length === 0) return null;
  const { tuning } = learn(samples);
  const view = set!.views[camera];
  return view && sameView(view, toImage) ? tuning : { ...tuning, shift: { x: 0, y: 0 } };
}

/**
 * The model's readings with a set's tuning. Certainty is scaled so that the
 * set's own threshold counts as the usual one: whatever weighs readings after
 * this need not know which darts they are of.
 */
export function tune(seen: readonly Detection[], { shift, threshold }: DartTuning, toImage: Matrix3): Detection[] {
  return seen.map(({ board: read, confidence }) => {
    const board = { x: read.x + shift.x, y: read.y + shift.y };
    return { board, img: applyHomography(toImage, board), hit: scoreAt(board), confidence: Math.min(1, (confidence * TIP_THRESHOLD) / threshold) };
  });
}

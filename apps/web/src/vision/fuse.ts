/**
 * One dart, seen by several cameras.
 *
 * The main camera watches the board and says when something landed. Then every
 * other phone photographs it too, each is read with its own calibration, and
 * what they see is put together in board millimetres: a tip hidden from one
 * camera shows in another, and a mark one of them takes for a tip is outvoted.
 */

import { applyHomography, scoreAt, type Point } from '@treblewise/core';

import type { Calibration } from '../storage/types.js';
import { newDarts } from './autoscore.js';
import type { DartTuning } from './dartSets.js';
import type { GrabbedFrame } from './camera.js';
import type { Detection } from './detector.js';

/** Readings of two cameras this close are the same dart: each is off by a few millimetres. */
export const SAME_TIP_MM = 9;
/** A tip only one camera sees, with others looking, has to be this certain. */
export const ALONE_CONFIDENCE = 0.5;
/** How long the main camera's reading waits for another phone's photograph. */
const PHOTO_WAIT_MS = 2000;

/** What the cameras see, as one list, strongest first: agreement counts more than one camera's certainty. */
export function fuse(seen: readonly (readonly Detection[])[], toImage: Calibration['toImage']): Detection[] {
  const all = seen
    .flatMap((detections, camera) => detections.map((found) => ({ found, camera })))
    .sort((a, b) => b.found.confidence - a.found.confidence);
  const groups: { found: Detection; camera: number }[][] = [];
  for (const one of all) {
    const near = groups.find(
      (group) =>
        !group.some(({ camera }) => camera === one.camera) &&
        Math.hypot(group[0]!.found.board.x - one.found.board.x, group[0]!.found.board.y - one.found.board.y) <= SAME_TIP_MM,
    );
    if (near) near.push(one);
    else groups.push([one]);
  }
  return groups
    .filter((group) => seen.length === 1 || group.length > 1 || group[0]!.found.confidence >= ALONE_CONFIDENCE)
    .map((group) => {
      const total = group.reduce((sum, { found }) => sum + found.confidence, 0);
      const mean = (axis: keyof Point) => group.reduce((sum, { found }) => sum + found.board[axis] * found.confidence, 0) / total;
      const board = { x: mean('x'), y: mean('y') };
      return { total, dart: { board, img: applyHomography(toImage, board), hit: scoreAt(board), confidence: Math.min(1, total) } };
    })
    .sort((a, b) => b.total - a.total)
    .map(({ dart }) => dart);
}

/** Another phone looking at the same board. */
export interface HelperCamera {
  id: string;
  calibration: Calibration;
  requestPhoto(): Promise<GrabbedFrame | null>;
}

export interface FusedReader {
  newDarts: typeof newDarts;
  /** The board is empty now: the helpers photograph it, to compare a visit's first dart with. */
  boardEmpty(): void;
}

export function createFusedReader(
  helpers: () => readonly HelperCamera[],
  /** How to read the darts being thrown through a camera; null for the main one. */
  tuning: (camera: string | null, calibration: Pick<Calibration, 'toImage'>) => DartTuning | null = () => null,
  read: typeof newDarts = newDarts,
): FusedReader {
  /** Per helper: its photograph of the empty board, and the last one read, under the calibration they were taken with. */
  const kept = new Map<string, { under: string; empty: GrabbedFrame | null; last: GrabbedFrame | null }>();
  const of = (helper: HelperCamera) => {
    const under = String(helper.calibration.toImage);
    let mine = kept.get(helper.id);
    if (!mine || mine.under !== under) kept.set(helper.id, (mine = { under, empty: null, last: null }));
    return mine;
  };
  const photograph = async ({ calibration, requestPhoto }: HelperCamera): Promise<GrabbedFrame | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), PHOTO_WAIT_MS)));
    const photo = await Promise.race([requestPhoto().catch(() => null), late]);
    clearTimeout(timer);
    return photo && photo.width === calibration.width && photo.height === calibration.height ? photo : null;
  };

  return {
    async newDarts(detector, frame, calibration, inBoard, previous) {
      const looking = helpers();
      const main = () => read(detector, frame, calibration, inBoard, previous, tuning(null, calibration));
      if (looking.length === 0) return main();
      // All asked at once, so they show the same moment; read one after the other, there is one model.
      const photos = looking.map((helper) => photograph(helper));
      const seen = [await main()];
      for (const [index, helper] of looking.entries()) {
        const photo = await photos[index]!;
        if (!photo) continue;
        const mine = of(helper);
        const before = inBoard.length > 0 ? mine.last : mine.empty;
        mine.last = photo;
        try {
          seen.push(await read(detector, photo, helper.calibration, inBoard, before, tuning(helper.id, helper.calibration)));
        } catch (cause) {
          console.warn('[treblewise] could not read another phone’s photograph:', cause);
        }
      }
      const fused = fuse(seen, calibration.toImage);
      console.info(
        `[treblewise] ${seen.length} camera(s) see ${seen.map((found) => found.length).join(' / ')} new dart(s); together ${fused.length}`,
      );
      return fused;
    },

    boardEmpty() {
      for (const helper of helpers()) {
        void photograph(helper).then((photo) => {
          if (photo) of(helper).empty = photo;
        });
      }
    },
  };
}

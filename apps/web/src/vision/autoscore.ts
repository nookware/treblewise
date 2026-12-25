/**
 * The new darts in a photograph, the way the capture lab and a game both read
 * them: what the model sees, less the darts already in the board, less what
 * sits where nothing changed since the previous photograph.
 */

import { TIP_THRESHOLD, type Point } from '@treblewise/core';

import type { Calibration } from '../storage/types.js';
import type { GrabbedFrame } from './camera.js';
import { NEW_DART_CHANGE, changesAt } from './changeGate.js';
import { tune, type DartTuning } from './dartSets.js';
import type { Detection, Detector } from './detector.js';
import { proposalsBeside } from './proposals.js';

/**
 * A tip the model is only this sure of still counts when it is all there is
 * and the picture clearly changed right there: on a real board, a fifth of the
 * photographs showed a dart the model was not sure enough of (2026-12-25).
 */
export const FAINT_THRESHOLD = 0.15;
/** How much has to have changed there: twice what a sure tip needs. */
export const FAINT_CHANGE = 2 * NEW_DART_CHANGE;

/**
 * Candidates for the new dart, strongest first.
 *
 * `inBoard` are the darts already in the board, in board millimetres: each
 * claims the detection nearest to it. `previous` is a photograph of the board
 * with just those darts in it, or empty when there are none: a candidate only
 * counts where the photograph changed since (changeGate.ts). So a dark spot in
 * the sisal that the model takes for a tip is not a dart, and a real dart that
 * lands on it still is. Without one, or if the comparison
 * cannot run, every unclaimed detection is a candidate.
 *
 * `tuning` is how to read the darts being thrown (dartSets.ts). Being content
 * with less certainty is only safe with a photograph to compare with.
 *
 * Throws if the model itself fails.
 */
export async function newDarts(
  detector: Detector,
  frame: GrabbedFrame,
  calibration: Pick<Calibration, 'toBoard' | 'toImage'>,
  inBoard: readonly { board: Point }[],
  previous: GrabbedFrame | null,
  tuning: DartTuning | null = null,
): Promise<Detection[]> {
  const using = tuning && (previous ? tuning : { ...tuning, threshold: TIP_THRESHOLD });
  const sure = using?.threshold ?? TIP_THRESHOLD;
  const seen = await detector.detect(frame, calibration, previous ? Math.min(sure, FAINT_THRESHOLD) : sure);
  const candidates = proposalsBeside(using ? tune(seen, using, calibration.toImage) : seen, inBoard);
  // A tuned certainty is scaled, so that TIP_THRESHOLD is the bar for every dart.
  const certain = (all: Detection[]) => all.filter(({ confidence }) => confidence >= TIP_THRESHOLD);
  if (!previous || candidates.length === 0) return candidates;
  if (previous.width !== frame.width || previous.height !== frame.height) return certain(candidates);
  try {
    const changes = await changesAt(
      previous.jpeg,
      frame.jpeg,
      frame.width,
      frame.height,
      calibration.toImage,
      candidates.map((candidate) => candidate.board),
    );
    const changed = candidates.filter((_, index) => changes[index]! >= NEW_DART_CHANGE);
    const good = certain(changed);
    if (good.length > 0) return good;
    console.info(
      `[treblewise] no sure dart; saw ${candidates.map(({ confidence }, index) => `${Math.round(confidence * 100)}% (changed ${changes[index]!.toFixed(1)})`).join(', ')}`,
    );
    // The board did change, and this is what is there: the strongest, alone.
    return candidates.filter((_, index) => changes[index]! >= FAINT_CHANGE).slice(0, 1);
  } catch (cause) {
    // The comparison is a filter on top: without it, read as before.
    console.warn('[treblewise] could not compare with the previous photo:', cause);
    return certain(candidates);
  }
}

/** The dart sets calibrated on this device (vision/dartSets.ts), and who throws which. */

import { defineStore } from 'pinia';
import { shallowRef } from 'vue';

import type { Calibration } from '../storage/types.js';
import { randomKey } from '../pairing/relay.js';
import type { DartSample, DartSet } from '../vision/dartSets.js';

const KEPT = 'treblewise.dartSets';

function recall(): DartSet[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? '[]');
    return Array.isArray(kept) ? (kept as DartSet[]) : [];
  } catch {
    return [];
  }
}

export const useDartSetsStore = defineStore('dartSets', () => {
  const sets = shallowRef<DartSet[]>(recall());

  function keep(now: DartSet[]) {
    sets.value = now;
    try {
      localStorage.setItem(KEPT, JSON.stringify(now));
    } catch {
      // Not kept: it holds until the page is closed.
    }
  }
  const change = (id: string, how: (set: DartSet) => DartSet) => keep(sets.value.map((set) => (set.id === id ? how(set) : set)));

  function add(name: string): string {
    const id = randomKey();
    keep([...sets.value, { id, name, players: [], samples: [], views: {} }]);
    return id;
  }
  const remove = (id: string) => keep(sets.value.filter((set) => set.id !== id));

  /** Adds the darts of one photograph. A camera that has moved since starts over: what it said before is of another view. */
  function learnFrom(id: string, seen: readonly { camera: string; calibration: Calibration; samples: DartSample[]; moved: boolean }[]) {
    change(id, (set) => {
      const fresh = seen.filter(({ moved }) => moved).map(({ camera }) => camera);
      return {
        ...set,
        samples: [...set.samples.filter(({ camera }) => !fresh.includes(camera)), ...seen.flatMap(({ samples }) => samples)],
        views: { ...set.views, ...Object.fromEntries(seen.map(({ camera, calibration }) => [camera, calibration.toImage])) },
      };
    });
  }
  const startOver = (id: string) => change(id, (set) => ({ ...set, samples: [], views: {} }));

  /** A player throws one set at a time. */
  function give(id: string, player: string, on: boolean) {
    keep(
      sets.value.map((set) => {
        const others = set.players.filter((one) => one !== player);
        return { ...set, players: on && set.id === id ? [...others, player] : on || set.id === id ? others : set.players };
      }),
    );
  }

  /** The set this player throws; with nobody given one, the only set there is. */
  function of(player: string | null | undefined): DartSet | null {
    const theirs = sets.value.find((set) => player && set.players.includes(player));
    return theirs ?? (sets.value.length === 1 && sets.value[0]!.players.length === 0 ? sets.value[0]! : null);
  }

  return { sets, add, remove, learnFrom, startOver, give, of };
});

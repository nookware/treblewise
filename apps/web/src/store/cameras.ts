/**
 * The phones filming the board, when there is more than one.
 *
 * One is the main camera: the lobby's phone, which every screen shows and
 * which watches for throws. The others help read a dart (vision/fuse.ts). Each
 * phone keeps its own calibration on this computer, so any of them can be made
 * the main one, or come back another day, without finding the board again.
 */

import { defineStore } from 'pinia';
import { computed, markRaw, shallowRef, watch } from 'vue';

import type { PairState, PairingConnection } from '../pairing/session.js';
import type { Calibration } from '../storage/types.js';
import type { HelperCamera } from '../vision/fuse.js';
import { useLobbyStore, useSettingsStore } from './stores.js';

export interface PairedPhone {
  id: string;
  /** "Phone 2": the same number every time. */
  number: number;
  pairing: PairingConnection;
  stream: MediaStream;
  state: PairState;
  battery?: number | undefined;
}

const KNOWN = 'treblewise.pair.phones';
type Known = Record<string, { number: number; calibration: Calibration | null }>;

function recall(): Known {
  try {
    return (JSON.parse(localStorage.getItem(KNOWN) ?? 'null') as Known | null) ?? {};
  } catch {
    return {};
  }
}

const over = (state: PairState | null) => state === 'failed' || state === 'closed';

export const useCamerasStore = defineStore('cameras', () => {
  const lobby = useLobbyStore();
  const settings = useSettingsStore();
  const known = shallowRef<Known>(recall());
  const phones = shallowRef<PairedPhone[]>([]);
  const mainId = shallowRef<string | null>(null);

  function remember(id: string, change: Partial<Known[string]>) {
    const number = Math.max(0, ...Object.values(known.value).map((phone) => phone.number)) + 1;
    known.value = { ...known.value, [id]: { ...(known.value[id] ?? { number, calibration: null }), ...change } };
    try {
      localStorage.setItem(KNOWN, JSON.stringify(known.value));
    } catch {
      // Not kept: the board is found again next time.
    }
  }
  const change = (id: string, what: Partial<PairedPhone>) =>
    (phones.value = phones.value.map((phone) => (phone.id === id ? { ...phone, ...what } : phone)));

  /** Closes a helper, or a phone that has been replaced. */
  function close(phone: PairedPhone) {
    phone.pairing.onState = null;
    phone.pairing.onMessage = null;
    phone.pairing.close();
  }

  function help(phone: PairedPhone) {
    const gone = () => {
      const now = phones.value.find(({ id }) => id === phone.id);
      if (now?.pairing !== phone.pairing || mainId.value === phone.id) return;
      close(phone);
      phones.value = phones.value.filter(({ id }) => id !== phone.id);
    };
    phone.pairing.onState = (state) => (over(state) ? gone() : change(phone.id, { state }));
    phone.pairing.onMessage = (message) => {
      if (message.type === 'bye') gone();
      if (message.type === 'status') change(phone.id, { battery: message.battery });
    };
  }

  function makeMain(id: string) {
    const phone = phones.value.find((one) => one.id === id);
    if (!phone || (mainId.value === id && lobby.pairing === phone.pairing)) return;
    const before = phones.value.find((one) => one.id === mainId.value);
    mainId.value = id;
    lobby.setPairing(phone.pairing, phone.stream);
    settings.saveCalibration(known.value[id]?.calibration ?? null);
    if (before && before.id !== id) {
      if (over(before.state)) {
        close(before);
        phones.value = phones.value.filter((one) => one !== before);
      } else help(before);
    }
  }

  function add(id: string, pairing: PairingConnection, stream: MediaStream) {
    // The calibration from before there was more than one phone is the first one's.
    const first = Object.keys(known.value).length === 0;
    remember(id, first ? { calibration: settings.settings.calibration } : {});
    const old = phones.value.find((one) => one.id === id);
    const wasMain = mainId.value === id;
    if (old) close(old);
    const phone: PairedPhone = {
      id,
      number: known.value[id]!.number,
      pairing: markRaw(pairing),
      stream: markRaw(stream),
      state: pairing.state,
    };
    phones.value = [...phones.value.filter((one) => one !== old), phone].sort((a, b) => a.number - b.number);
    if (wasMain || lobby.pairing === null || over(lobby.pairState)) makeMain(id);
    else help(phone);
  }

  function remove(id: string) {
    const phone = phones.value.find((one) => one.id === id);
    if (!phone) return;
    if (id === mainId.value) {
      const next = phones.value.find((one) => one.id !== id && !over(one.state));
      if (!next) return lobby.clearPairing();
      makeMain(next.id);
    }
    close(phone);
    phones.value = phones.value.filter((one) => one.id !== id);
  }

  // The lobby owns the main phone's connection: what happens to it there is followed here.
  watch(
    () => lobby.pairing,
    (pairing) => {
      if (pairing) return;
      phones.value = phones.value.filter(({ id }) => id !== mainId.value);
      mainId.value = null;
    },
    { flush: 'sync' },
  );
  watch(
    () => [lobby.pairState, lobby.phone?.battery] as const,
    ([state, battery]) => {
      const id = mainId.value;
      if (!id || !state) return;
      change(id, { state, battery });
      // The main camera dropped out: one of the others that knows its board takes over.
      const next = over(state) && phones.value.find((one) => one.id !== id && one.state === 'connected' && known.value[one.id]?.calibration);
      if (next) makeMain(next.id);
    },
  );
  watch(
    () => settings.settings.calibration,
    (calibration) => mainId.value && remember(mainId.value, { calibration }),
    { flush: 'sync' },
  );
  watch(
    () => lobby.mode,
    (mode) => {
      if (mode !== 'solo') return;
      phones.value.filter(({ id }) => id !== mainId.value).forEach(close);
      phones.value = [];
      mainId.value = null;
    },
    { flush: 'sync' },
  );

  const calibrated = (id: string) => (known.value[id]?.calibration ?? null) !== null;

  /** A phone's number, connected or not. */
  const number = (id: string) => known.value[id]?.number ?? null;

  /** The phones beside the main one that can read a dart now. */
  const helpers = computed<HelperCamera[]>(() =>
    phones.value.flatMap(({ id, state, pairing }) => {
      const calibration = known.value[id]?.calibration;
      return id !== mainId.value && state === 'connected' && calibration
        ? [{ id, calibration, requestPhoto: () => pairing.requestPhoto() }]
        : [];
    }),
  );

  return { phones, mainId, helpers, calibrated, number, add, remove, makeMain };
});

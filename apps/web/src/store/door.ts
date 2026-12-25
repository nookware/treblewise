/**
 * The computer's open door for phones: as long as it plays with phones, any
 * of them can tap "Connect" and be let in, whatever screen is showing. The
 * pairing screen shows the code; the connections are the cameras' (cameras.ts).
 */

import { defineStore } from 'pinia';
import { computed, markRaw, ref, watch } from 'vue';

import { awaitAnswer, iceServers, myKey, note, randomKey } from '../pairing/relay.js';
import { PairingConnection } from '../pairing/session.js';
import { useCamerasStore } from './cameras.js';
import { useLobbyStore } from './stores.js';

export type DoorStep = 'offer' | 'connecting' | 'failed';

/** An offer names this computer's addresses, which change: a fresh one now and then. */
const FRESH_MS = 5 * 60_000;
/** After a failure nobody is looking at. */
const AGAIN_MS = 3000;
/** One tab at a time: two would keep replacing each other's offer. */
const LOCK = 'treblewise-door';

export const useDoorStore = defineStore('door', () => {
  const lobby = useLobbyStore();
  const cameras = useCamerasStore();
  const step = ref<DoorStep>('offer');
  const error = ref<string | null>(null);
  /** The pairing screen is open. */
  const shown = ref(false);
  const key = myKey();
  let connection: PairingConnection | null = null;
  let waiting: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Ends what no phone has answered yet; one that has is the cameras' to keep. */
  function close() {
    clearTimeout(timer);
    waiting?.abort();
    waiting = null;
    connection?.close();
    connection = null;
  }

  /** Until no other tab has the door open; the one showing the code takes it. */
  function alone(signal: AbortSignal, take: boolean): Promise<void> {
    if (!navigator.locks) return Promise.resolve();
    return new Promise((ours) => {
      navigator.locks
        .request(LOCK, take ? { steal: true } : { signal }, () => {
          ours();
          return new Promise<void>((done) => (signal.aborted ? done() : signal.addEventListener('abort', () => done(), { once: true })));
        })
        .catch(() => {
          ours();
          // Taken by another tab: in line behind it.
          if (!signal.aborted) void open(false);
        });
    });
  }

  async function open(take = shown.value) {
    close();
    error.value = null;
    step.value = 'offer';
    const mine = new AbortController();
    waiting = mine;
    const failed = () => {
      if (mine.signal.aborted) return;
      step.value = 'failed';
      if (!shown.value) timer = setTimeout(() => void open(), AGAIN_MS);
    };
    try {
      await alone(mine.signal, take);
      if (mine.signal.aborted) return;
      const hosted = await PairingConnection.host(await iceServers(key));
      const hosting = markRaw(hosted.connection);
      if (mine.signal.aborted) return hosting.close();
      connection = hosting;
      timer = setTimeout(() => step.value === 'offer' && void open(), FRESH_MS);

      let video: MediaStream | null = null;
      let phone = '';
      // Both are needed, and either can come first.
      const paired = () => {
        if (!video || hosting.state !== 'connected' || connection !== hosting) return;
        connection = null; // the cameras keep it from here
        cameras.add(phone, hosting, video);
        void open(); // for the next one
      };
      hosting.onStream = (stream) => {
        video = markRaw(stream);
        paired();
      };
      hosting.onState = (state) => {
        if (state === 'connected') paired();
        if (state !== 'failed') return;
        void hosting.describe().then((text) => note(key, text));
        failed();
      };

      const answer = await awaitAnswer(key, { id: randomKey(), sdp: hosted.sdp }, mine.signal);
      if (!answer || mine.signal.aborted) return;
      step.value = 'connecting';
      phone = answer.phone;
      await hosting.acceptSdp(answer.sdp);
    } catch (cause) {
      if (!mine.signal.aborted) error.value = cause instanceof Error ? cause.message : String(cause);
      failed();
    }
  }

  const wanted = computed(() => shown.value || lobby.session === 'paired');
  watch(wanted, (now) => (now ? void open() : close()), { immediate: true });
  // Opening the pairing screen takes the door from another tab, and tries again after a failure.
  watch(shown, (now, before) => {
    if (now && !before && step.value !== 'connecting') void open();
    if (!now && wanted.value && step.value === 'failed') void open();
  });

  return { step, error, shown, key, open: () => open() };
});

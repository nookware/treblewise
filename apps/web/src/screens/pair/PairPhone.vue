<!--
  The phone's side of pairing: be a camera, and nothing else.

  No inference, no scoring, no bright screen. The laptop's code is a link to
  this page, so the phone's own camera app reads it, and the computer is then
  remembered. Nothing connects by itself: every connection starts with a tap
  on "Connect", and when one ends it stays ended until the next.
-->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import QrScanner from '../../components/QrScanner.vue';
import ScreenShell from '../../components/ui/ScreenShell.vue';
import { useStrings } from '../../i18n/index.js';
import { awaitOffer, iceServers, keyFrom, knownComputer, note, phoneId, rememberComputer, sendAnswer } from '../../pairing/relay.js';
import { PairingConnection, type SendingStats } from '../../pairing/session.js';
import { filming } from '../../pwa/update.js';
import { PATHS } from '../../router/paths.js';
import { grabJpeg, keepAwake, startCamera, stopCamera } from '../../vision/camera.js';
import { exposureOf, setExposure } from '../../vision/exposure.js';

type Step = 'scan' | 'accept' | 'waiting' | 'connecting' | 'live' | 'ended' | 'failed';

/** A dropped connection often mends itself; after this long the phone starts over. */
const MEND_MS = 8000;
/** An answer that leads to no connection in this time is given up. */
const CONNECT_MS = 20_000;

const t = useStrings();
const route = useRoute();
const router = useRouter();

const step = ref<Step>('waiting');
const error = ref<string | null>(null);
const battery = ref<number | null>(null);
const video = ref<HTMLVideoElement | null>(null);

let connection: PairingConnection | null = null;
let stream: MediaStream | null = null;
let wakeLock: WakeLockSentinel | null = null;
/** Set while this page is trying to be a camera, for the computer with this key. */
let session: AbortController | null = null;
let computer: string | null = null;
watch(step, (now) => (filming.value = now === 'waiting' || now === 'connecting' || now === 'live'));
onBeforeUnmount(() => (filming.value = false));
/** Says how the phone is doing now, rather than at the next report; set while live. */
let reportNow: (() => void) | null = null;

function teardown() {
  session?.abort();
  session = null;
  connection?.close();
  connection = null;
  stopCamera(stream);
  stream = null;
  void wakeLock?.release().catch(() => undefined);
  wakeLock = null;
}
onBeforeUnmount(teardown);

/** Resolves when this connection is over, one way or another. */
function untilOver(joined: PairingConnection, key: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const tell = () => joined.describe().then((text) => note(key, text));
    // Said first: once it is closed there is nothing left to say.
    const lost = () => void tell().finally(over);
    let timer = setTimeout(lost, CONNECT_MS);
    function over() {
      clearTimeout(timer);
      signal.removeEventListener('abort', over);
      joined.onState = null;
      joined.onMessage = null;
      resolve();
    }
    signal.addEventListener('abort', over, { once: true });
    joined.onState = (state) => {
      if (state === 'connected') {
        clearTimeout(timer);
        step.value = 'live';
        setTimeout(() => void tell(), 2000);
      } else if (state === 'failed') lost();
      else if (state === 'closed') over();
      else if (step.value === 'live') {
        clearTimeout(timer);
        timer = setTimeout(lost, MEND_MS);
      }
    };
    // The laptop sets the camera's brightness (vision/exposure.ts); the phone
    // says where it ended up, which is how the laptop's control knows.
    joined.onMessage = (message) => {
      if (message.type === 'bye') return over();
      if (message.type !== 'exposure' || typeof message.value !== 'number') return;
      void setExposure(stream?.getVideoTracks()[0], message.value).then(() => reportNow?.());
    };
  });
}

async function beCamera(key: string) {
  teardown();
  const mine = new AbortController();
  session = mine;
  computer = key;
  error.value = null;
  step.value = 'waiting';
  try {
    const media = await startCamera();
    if (mine.signal.aborted) return stopCamera(media);
    stream = media;
    await nextTick();
    const element = video.value;
    if (element) {
      element.srcObject = media;
      element.playsInline = true;
      element.muted = true;
      await element.play().catch(() => undefined);
    }
    const lock = await keepAwake();
    if (mine.signal.aborted) return void lock?.release().catch(() => undefined);
    wakeLock = lock;

    // Again only when the computer went, or another phone was first, before this one had answered.
    while (!mine.signal.aborted) {
      step.value = 'waiting';
      const offer = await awaitOffer(key, mine.signal);
      if (!offer || mine.signal.aborted) return;
      step.value = 'connecting';
      const joined = await PairingConnection.joinSdp(offer.sdp, media, await iceServers(key));
      if (mine.signal.aborted) return joined.connection.close();
      connection = joined.connection;
      // The photographs that get labelled come from here, at the camera's full
      // size, not from the video the laptop sees (see pairing/photo.ts).
      connection.onPhotoRequest = async () => (video.value ? grabJpeg(video.value, 0.92) : null);
      const over = untilOver(connection, key, mine.signal);
      if (await sendAnswer(key, { id: offer.id, sdp: joined.sdp, phone: phoneId() })) {
        rememberComputer(key);
        await over;
        if (mine.signal.aborted) return;
        const was = step.value as Step;
        teardown();
        error.value = was === 'live' ? null : t.camera.noConnection;
        step.value = 'ended';
        return;
      }
      connection.close();
      connection = null;
    }
  } catch (cause) {
    if (mine.signal.aborted) return;
    teardown();
    error.value = cause instanceof Error ? cause.message : String(cause);
    step.value = 'failed';
  }
}

/** Asks first: opening the page, or a link to it, does not turn a camera on. */
function ask(key: string) {
  teardown();
  rememberComputer(key); // a reload into a new version must not lose a scanned one
  computer = key;
  error.value = null;
  step.value = 'accept';
}

function accept() {
  if (computer) void beCamera(computer);
}

/** A scanned link, on opening the page or while it is open already. */
function fromLink(hash: string): boolean {
  const key = keyFrom(hash);
  if (!key) return false;
  // Out of the address bar, and out of what gets shared from it.
  void router.replace({ path: route.path });
  ask(key);
  return true;
}

onMounted(() => {
  if (fromLink(route.hash)) return;
  const key = knownComputer();
  if (key) ask(key);
  else step.value = 'scan';
});
watch(() => route.hash, fromLink);

function onCode(text: string) {
  const key = keyFrom(text);
  if (key) return void beCamera(key);
  error.value = null;
  step.value = 'failed';
}

// Tell the laptop how the phone is doing, so the hub can warn before the
// battery dies mid-match.
watch(step, (now, _, onCleanup) => {
  if (now !== 'live') return;
  let cancelled = false;
  const report = async () => {
    const withBattery = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
    const info = await withBattery.getBattery?.().catch(() => null);
    if (cancelled) return;
    if (info) battery.value = Math.round(info.level * 100);
    const camera = stream?.getVideoTracks()[0];
    const track = camera?.getSettings();
    const exposure = exposureOf(camera);
    sent = (await connection?.sendingStats().catch(() => null)) ?? null;
    if (cancelled) return;
    connection?.send({
      type: 'status',
      ...(info ? { battery: Math.round(info.level * 100), charging: info.charging } : {}),
      ...(track?.width ? { width: track.width, height: track.height } : {}),
      ...(sent ? { sending: sent } : {}),
      ...(exposure ? { exposure } : {}),
    });
  };
  reportNow = () => void report();
  // The video as it is sent is said again whenever it changes, so the laptop
  // can tell a board misbehaving from the video shrinking under it.
  let sent: SendingStats | null = null;
  const watchSending = async () => {
    const now = await connection?.sendingStats().catch(() => null);
    if (cancelled || !now) return;
    // The estimate is said again when it moves by a fifth: it is what the
    // laptop's connection light is judged on, and it changes all the time.
    const estimateMoved =
      (now.estimateKbps === undefined) !== (sent?.estimateKbps === undefined) ||
      Math.abs((now.estimateKbps ?? 0) - (sent?.estimateKbps ?? 0)) > 0.2 * (sent?.estimateKbps ?? 0);
    if (now.width !== sent?.width || now.height !== sent?.height || now.limitation !== sent?.limitation || estimateMoved) {
      void report();
    }
  };
  void report();
  const timer = setInterval(() => void report(), 30_000);
  const sending = setInterval(() => void watchSending(), 2_000);
  onCleanup(() => {
    cancelled = true;
    reportNow = null;
    clearInterval(timer);
    clearInterval(sending);
  });
});

function retry() {
  if (computer) void beCamera(computer);
  else step.value = 'scan';
}

function otherComputer() {
  teardown();
  step.value = 'scan';
}

function back() {
  teardown();
  void router.push(PATHS.pair);
}
</script>

<template>
  <ScreenShell
    :class="{ 'screen-dim': step === 'live' }"
    name="camera-role"
    :title="t.camera.title"
    :lead="step === 'live' ? t.camera.liveSubtitle : t.camera.subtitle"
    :back-label="step === 'live' ? t.camera.stop : t.camera.back"
    :on-back="back"
  >
    <QrScanner v-if="step === 'scan'" facing="environment" :hint="t.camera.scanHint" @code="onCode" />

    <template v-if="step === 'accept'">
      <p class="pair-instruction">{{ t.camera.acceptAsk }}</p>
      <button type="button" class="btn-primary btn-lg" @click="accept">{{ t.camera.accept }}</button>
      <button type="button" class="btn-quiet" @click="otherComputer">{{ t.camera.otherComputer }}</button>
    </template>

    <template v-if="step === 'ended'">
      <p class="pair-instruction" role="status">{{ error ?? t.camera.ended }}</p>
      <button type="button" class="btn-primary btn-lg" @click="accept">{{ t.camera.connectAgain }}</button>
    </template>

    <template v-if="step === 'waiting' || step === 'connecting'">
      <p class="pair-instruction" role="status">
        {{ step === 'waiting' ? t.camera.lookingForComputer : t.pair.connecting }}
      </p>
      <button type="button" class="btn-quiet" @click="computer && ask(computer)">{{ t.camera.cancel }}</button>
    </template>

    <template v-if="step === 'failed'">
      <p class="warning">{{ error ?? t.camera.failed }}</p>
      <div class="controls">
        <button type="button" class="btn-primary" @click="retry">{{ t.camera.retry }}</button>
      </div>
    </template>

    <div :class="step === 'live' ? 'camera-live' : 'camera-live camera-live-hidden'">
      <span class="status status-ok" role="status">
        <span class="status-dot" aria-hidden="true" />
        {{ t.camera.connected }}<template v-if="battery !== null"> · {{ t.camera.battery }} {{ battery }}%</template>
      </span>
      <video ref="video" class="camera-role-preview" playsinline muted />
      <p class="hint">{{ t.camera.keepHere }}</p>
    </div>
  </ScreenShell>
</template>

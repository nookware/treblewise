<!--
  The laptop's side of pairing: show one code, and wait.

  The code is a link that opens the phone's side. The site's own server passes
  the connection details on (pairing/relay.ts); after that the video is a
  direct connection across the network.
-->
<script setup lang="ts">
import { computed, markRaw, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import QrCode from '../../components/QrCode.vue';
import ScreenShell from '../../components/ui/ScreenShell.vue';
import { useStrings } from '../../i18n/index.js';
import { awaitAnswer, iceServers, myKey, note, pairLink, randomKey } from '../../pairing/relay.js';
import { PairingConnection } from '../../pairing/session.js';
import { PATHS } from '../../router/paths.js';
import { useCamerasStore, type PairedPhone } from '../../store/cameras.js';
import { useLobbyStore } from '../../store/stores.js';

type Step = 'offer' | 'connecting' | 'failed';

const t = useStrings();
const router = useRouter();
const lobby = useLobbyStore();
const cameras = useCamerasStore();

const step = ref<Step>('offer');
const error = ref<string | null>(null);
const key = myKey();
const link = pairLink(key, router.resolve(PATHS.pairPhone).href);
let connection: PairingConnection | null = null;
let waiting: AbortController | null = null;

/** Which of t.pair.steps is being done. */
const stepAt = computed(() => (step.value === 'offer' ? 0 : 1));

const enterLobby = () => {
  lobby.enter('paired');
  void router.push(PATHS.lobby);
};

/** Ends what no phone has answered yet; one that has is the cameras' to keep. */
function drop() {
  waiting?.abort();
  waiting = null;
  connection?.close();
  connection = null;
}

async function start() {
  drop();
  error.value = null;
  step.value = 'offer';
  const mine = new AbortController();
  waiting = mine;
  try {
    const hosted = await PairingConnection.host(await iceServers(key));
    const hosting = markRaw(hosted.connection);
    if (mine.signal.aborted) return hosting.close();
    connection = hosting;

    let video: MediaStream | null = null;
    let phone = '';
    // Both are needed, and either can come first.
    const paired = () => {
      if (!video || hosting.state !== 'connected' || connection !== hosting) return;
      const first = cameras.phones.length === 0;
      connection = null; // the cameras keep it from here
      cameras.add(phone, hosting, video);
      // The first one is what the lobby waits for; after that, another may follow.
      if (first) enterLobby();
      else void start();
    };
    hosting.onStream = (stream) => {
      video = markRaw(stream);
      paired();
    };
    hosting.onState = (state) => {
      if (state === 'connected') paired();
      if (state !== 'failed') return;
      step.value = 'failed';
      void hosting.describe().then((text) => note(key, text));
    };

    const answer = await awaitAnswer(key, { id: randomKey(), sdp: hosted.sdp }, mine.signal);
    if (!answer || mine.signal.aborted) return;
    step.value = 'connecting';
    phone = answer.phone;
    await hosting.acceptSdp(answer.sdp);
  } catch (cause) {
    if (mine.signal.aborted) return;
    error.value = cause instanceof Error ? cause.message : String(cause);
    step.value = 'failed';
  }
}

onMounted(() => void start());

/** Looks at the board through this phone: it becomes the main camera, and its board is found. */
function setUp(phone: PairedPhone) {
  cameras.makeMain(phone.id);
  void router.push(`${PATHS.camera}?find=1`);
}
onBeforeUnmount(drop);

const back = () => (lobby.pairing ? enterLobby() : void router.push(PATHS.pair));
</script>

<template>
  <ScreenShell
    name="pair"
    :title="t.pair.title"
    :lead="t.pair.subtitle"
    :back-label="lobby.pairing ? t.lobby.back : t.pair.back"
    :on-back="back"
  >
    <div class="pair-layout">
      <div>
      <section v-if="cameras.phones.length" class="pair-phones" :aria-label="t.pair.phones">
        <h2>{{ t.pair.phones }}</h2>
        <ul>
          <li v-for="phone in cameras.phones" :key="phone.id" class="row pair-phone">
            <span :class="['status', phone.state === 'connected' ? 'status-ok' : 'status-bad']">
              <span class="status-dot" aria-hidden="true" />{{ t.pair.phoneName(phone.number) }}
            </span>
            <span class="hint">
              {{ phone.id === cameras.mainId ? t.pair.mainCamera : cameras.calibrated(phone.id) ? t.pair.helping : t.pair.notSetUp }}{{ phone.battery !== undefined ? ` · ${phone.battery}%` : '' }}
            </span>
            <span class="controls">
              <button type="button" :class="['btn-sm', { 'btn-primary': !cameras.calibrated(phone.id) }]" @click="setUp(phone)">{{ cameras.calibrated(phone.id) ? t.pair.setUpAgain : t.pair.setUp }}</button>
              <button v-if="cameras.calibrated(phone.id) && phone.id !== cameras.mainId" type="button" class="btn-sm" @click="cameras.makeMain(phone.id)">{{ t.pair.makeMain }}</button>
              <button type="button" class="btn-quiet btn-sm" @click="cameras.remove(phone.id)">{{ t.pair.disconnect }}</button>
            </span>
          </li>
        </ul>
        <p class="hint">{{ t.pair.phonesHelp }}</p>
        <button type="button" class="btn-primary" @click="enterLobby">{{ t.lobby.back }}</button>
      </section>
      <ol v-else class="steps">
        <li
          v-for="(line, index) in t.pair.steps"
          :key="line"
          :class="{ 'step-now': index === stepAt, 'step-done': index < stepAt }"
        >
          <span class="step-n" aria-hidden="true">{{ index < stepAt ? '✓' : index + 1 }}</span>
          <span>{{ line }}</span>
        </li>
      </ol>
      </div>

      <div class="pair-stage">
        <template v-if="step === 'offer'">
          <p class="pair-instruction">{{ cameras.phones.length ? t.pair.addPhone : t.pair.showToPhone }}</p>
          <QrCode :text="link" :label="t.pair.qrLabelHub" />
          <p class="hint" role="status">{{ t.pair.waitingForPhone }}</p>
        </template>

        <p v-if="step === 'connecting'" class="pair-instruction" role="status">{{ t.pair.connecting }}</p>

        <template v-if="step === 'failed'">
          <p class="warning">{{ error ?? t.pair.failed }}</p>
          <button type="button" class="btn-primary" @click="start">{{ t.pair.retry }}</button>
        </template>
      </div>
    </div>
  </ScreenShell>
</template>

<style scoped>
.pair-phones ul {
  list-style: none;
  margin: 0 0 1rem;
  padding: 0;
}
.pair-phone {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  padding: 0.6rem 0;
}
.pair-phone .controls {
  margin-left: auto;
}
</style>

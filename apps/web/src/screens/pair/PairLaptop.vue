<!--
  The laptop's side of pairing: show one code. Who
  waits for the phones, here and on every other screen, is store/door.ts.

  The code is a link that opens the phone's side. The site's own server passes
  the connection details on (pairing/relay.ts); after that the video is a
  direct connection across the network.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';

import QrCode from '../../components/QrCode.vue';
import ScreenShell from '../../components/ui/ScreenShell.vue';
import { useStrings } from '../../i18n/index.js';
import { pairLink } from '../../pairing/relay.js';
import { PATHS } from '../../router/paths.js';
import { useCamerasStore, type PairedPhone } from '../../store/cameras.js';
import { useDoorStore } from '../../store/door.js';
import { useLobbyStore } from '../../store/stores.js';

const t = useStrings();
const router = useRouter();
const lobby = useLobbyStore();
const cameras = useCamerasStore();
const door = useDoorStore();

const link = pairLink(door.key, router.resolve(PATHS.pairPhone).href);

/** Which of t.pair.steps is being done. */
const stepAt = computed(() => (door.step === 'offer' ? 0 : 1));

const enterLobby = () => {
  lobby.enter('paired');
  void router.push(PATHS.lobby);
};

onMounted(() => (door.shown = true));
onBeforeUnmount(() => (door.shown = false));
// The first one is what the lobby waits for; the door stays open for more.
watch(
  () => cameras.phones.length,
  (now, before) => {
    if (before === 0 && now > 0) enterLobby();
  },
);

/** Looks at the board through this phone: it becomes the main camera, and its board is found. */
function setUp(phone: PairedPhone) {
  cameras.makeMain(phone.id);
  void router.push(`${PATHS.camera}?find=1`);
}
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
        <template v-if="door.step === 'offer'">
          <p class="pair-instruction">{{ cameras.phones.length ? t.pair.addPhone : t.pair.showToPhone }}</p>
          <QrCode :text="link" :label="t.pair.qrLabelHub" />
          <p class="hint" role="status">{{ t.pair.waitingForPhone }}</p>
        </template>

        <p v-if="door.step === 'connecting'" class="pair-instruction" role="status">{{ t.pair.connecting }}</p>

        <template v-if="door.step === 'failed'">
          <p class="warning">{{ door.error ?? t.pair.failed }}</p>
          <button type="button" class="btn-primary" @click="door.open">{{ t.pair.retry }}</button>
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

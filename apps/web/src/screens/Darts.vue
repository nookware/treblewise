<!--
  Calibrating a set of darts: stick them in, photograph the board, tap the
  real tips. Every phone that films the board photographs it at that moment,
  and one tap serves them all, since a tip is in one place on the board.
  What is learnt from it is in vision/dartSets.ts.
-->
<script setup lang="ts">
import { boardRegion, type Point } from '@treblewise/core';
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import { useRouter } from 'vue-router';

import PhotoStage from '../components/PhotoStage.vue';
import ScreenShell from '../components/ui/ScreenShell.vue';
import { useCamera } from '../composables/useCamera.js';
import { useExposure } from '../composables/useExposure.js';
import { useStrings } from '../i18n/index.js';
import { PATHS } from '../router/paths.js';
import { readDart, type LabelledDart } from '../storage/frames.js';
import type { Calibration } from '../storage/types.js';
import { useCamerasStore } from '../store/cameras.js';
import { useDartSetsStore } from '../store/dartSets.js';
import { useLobbyStore, usePlayersStore, useSettingsStore } from '../store/stores.js';
import type { GrabbedFrame } from '../vision/camera.js';
import { squareAround } from '../vision/crop.js';
import { CALIBRATING_THRESHOLD, compare, ENOUGH_SAMPLES, HERE, learn, sameView } from '../vision/dartSets.js';
import { loadDetector } from '../vision/detector.js';

/** One visit's worth: more stand in each other's way. */
const MOST = 3;

const t = useStrings();
const router = useRouter();
const settings = useSettingsStore();
const lobby = useLobbyStore();
const cameras = useCamerasStore();
const darts = useDartSetsStore();
const players = usePlayersStore();

const calibration = computed(() => settings.settings.calibration);
const openId = ref<string | null>(null);
const open = computed(() => darts.sets.find(({ id }) => id === openId.value) ?? null);
const name = ref('');
const problem = ref<string | null>(null);
const busy = ref(false);

interface Shot {
  camera: string;
  calibration: Calibration;
  photo: GrabbedFrame;
}
/** The main camera's photograph first: that is the one marked. */
const shots = shallowRef<Shot[]>([]);
const url = ref<string | null>(null);
const marks = shallowRef<LabelledDart[]>([]);
const main = computed(() => shots.value[0] ?? null);
const crop = computed(() => {
  const shot = main.value;
  const region = shot && boardRegion(shot.calibration.toImage, shot.photo);
  return region ? squareAround(region, shot.photo) : null;
});

const camera = useCamera({
  active: () => open.value !== null && calibration.value !== null,
  captureOnSettle: false,
  stream: () => (lobby.mode === 'paired' ? lobby.remoteStream : null),
  grab: () => {
    const pairing = lobby.pairing;
    return lobby.mode === 'paired' && pairing ? () => pairing.requestPhoto() : null;
  },
  paused: () => main.value !== null,
  exposure: () => settings.settings.exposure,
});
useExposure(camera);
const attachVideo = (element: unknown) => {
  camera.video.value = element as HTMLVideoElement | null;
};

function create() {
  if (!name.value.trim()) return;
  openId.value = darts.add(name.value.trim());
  name.value = '';
}

function putAway() {
  if (url.value) URL.revokeObjectURL(url.value);
  url.value = null;
  shots.value = [];
  marks.value = [];
}
onBeforeUnmount(putAway);

async function photograph() {
  const now = calibration.value;
  if (!now || busy.value) return;
  busy.value = true;
  problem.value = null;
  try {
    const [first, ...others] = await Promise.all([
      camera.capture(),
      ...cameras.helpers.map(async (helper) => ({ helper, photo: await helper.requestPhoto().catch(() => null) })),
    ]);
    if (!first) problem.value = t.darts.noPhoto;
    else if (first.width !== now.width || first.height !== now.height) problem.value = t.darts.otherSize;
    else {
      shots.value = [
        { camera: cameras.mainId ?? HERE, calibration: now, photo: first },
        ...others.flatMap(({ helper, photo }) =>
          photo?.width === helper.calibration.width && photo.height === helper.calibration.height
            ? [{ camera: helper.id, calibration: helper.calibration, photo }]
            : [],
        ),
      ];
      url.value = URL.createObjectURL(first.jpeg);
    }
  } finally {
    busy.value = false;
  }
}

const mark = (point: Point) => readDart(main.value!.calibration, point);
function tap(point: Point) {
  if (marks.value.length < MOST) marks.value = [...marks.value, mark(point)];
}
function move(index: number, point: Point) {
  marks.value = marks.value.map((one, at) => (at === index ? mark(point) : one));
}

async function save() {
  const set = open.value;
  if (!set || marks.value.length === 0 || busy.value) return;
  busy.value = true;
  problem.value = null;
  try {
    const detector = await loadDetector();
    if (!detector) {
      problem.value = t.darts.noModel;
      return;
    }
    const tips = marks.value.map(({ board }) => board);
    const seen = [];
    for (const { camera: id, calibration: view, photo } of shots.value) {
      const before = set.views[id];
      seen.push({
        camera: id,
        calibration: view,
        samples: compare(tips, await detector.detect(photo, view, CALIBRATING_THRESHOLD), id),
        moved: before !== undefined && !sameView(before, view.toImage),
      });
    }
    darts.learnFrom(set.id, seen);
    putAway();
  } catch (cause) {
    problem.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

const cameraName = (id: string) => {
  const number = cameras.number(id);
  return number ? t.pair.phoneName(number) : t.darts.thisCamera;
};
/** What each camera has learnt about the open set. */
const results = computed(() => {
  const samples = open.value?.samples ?? [];
  return [...new Set(samples.map((one) => one.camera))].map((id) => ({
    id,
    name: cameraName(id),
    ...learn(samples.filter((one) => one.camera === id)),
  }));
});

function back() {
  problem.value = null;
  if (main.value) putAway();
  else openId.value = null;
}
</script>

<template>
  <ScreenShell name="darts" :title="open ? open.name : t.darts.title" :lead="open ? t.darts.how : t.darts.lead" :on-back="open ? back : undefined">
    <template v-if="!open">
      <ul v-if="darts.sets.length" class="dart-sets">
        <li v-for="set in darts.sets" :key="set.id" class="row dart-set">
          <span>{{ set.name }}</span>
          <span class="hint">{{ t.darts.count(new Set(set.samples.map((one) => one.camera)).size, set.samples.length) }}</span>
          <button type="button" class="btn-sm" @click="openId = set.id">{{ t.darts.open }}</button>
        </li>
      </ul>
      <form class="controls" @submit.prevent="create">
        <input v-model="name" type="text" maxlength="30" :aria-label="t.darts.name" :placeholder="t.darts.namePlaceholder" />
        <button type="submit" class="btn-primary" :disabled="!name.trim()">{{ t.darts.add }}</button>
      </form>
    </template>

    <template v-else-if="!calibration">
      <p class="warning">{{ t.darts.noBoard }}</p>
      <button type="button" class="btn-primary" @click="router.push(`${PATHS.camera}?find=1`)">{{ t.lobby.calibrate }}</button>
    </template>

    <template v-else>
      <p v-if="problem ?? camera.error.value" class="warning" role="alert">{{ problem ?? camera.error.value }}</p>

      <div v-show="!main" class="dart-live">
        <video :ref="attachVideo" playsinline muted />
      </div>
      <template v-if="main && url">
        <p class="hint" role="status">{{ t.darts.mark }}</p>
        <PhotoStage
          class="review-board"
          :url="url"
          :width="main.photo.width"
          :height="main.photo.height"
          :crop="crop"
          :darts="marks.map((one, index) => ({ img: one.img, label: String(index + 1), kind: 'new' as const }))"
          :on-dart-move="move"
          :on-tap="tap"
        />
      </template>

      <div class="controls">
        <template v-if="main">
          <button type="button" class="btn-primary" :disabled="busy || marks.length === 0" @click="save">{{ busy ? t.darts.reading : t.darts.save }}</button>
          <button type="button" :disabled="busy || marks.length === 0" @click="marks = marks.slice(0, -1)">{{ t.darts.undo }}</button>
          <button type="button" class="btn-quiet" :disabled="busy" @click="putAway">{{ t.darts.again }}</button>
        </template>
        <button v-else type="button" class="btn-primary btn-lg" :disabled="busy || !camera.ready.value" @click="photograph">{{ t.darts.photograph }}</button>
      </div>

      <template v-if="!main">
        <section v-if="results.length" :aria-label="t.darts.results">
          <h2>{{ t.darts.results }}</h2>
          <p v-for="one in results" :key="one.id">
            <b>{{ one.name }}:</b> {{ t.darts.found(one.found, one.darts) }}
            {{ one.before === null || one.after === null ? t.darts.more(ENOUGH_SAMPLES) : one.after < one.before ? t.darts.better(one.before.toFixed(1), one.after.toFixed(1)) : t.darts.same(one.before.toFixed(1)) }}
          </p>
        </section>

        <fieldset v-if="players.profiles.length" class="dart-players">
          <legend>{{ t.darts.who }}</legend>
          <label v-for="player in players.profiles" :key="player.id">
            <input type="checkbox" :checked="open.players.includes(player.id)" @change="darts.give(open.id, player.id, ($event.target as HTMLInputElement).checked)" />
            {{ player.name }}
          </label>
        </fieldset>

        <div class="controls">
          <button v-if="open.samples.length" type="button" class="btn-quiet btn-sm" @click="darts.startOver(open.id)">{{ t.darts.startOver }}</button>
          <button type="button" class="btn-quiet btn-sm" @click="darts.remove(open.id); openId = null">{{ t.darts.remove }}</button>
        </div>
      </template>
    </template>
  </ScreenShell>
</template>

<style scoped>
.dart-sets {
  list-style: none;
  margin: 0 0 1rem;
  padding: 0;
}
.dart-set {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  padding: 0.6rem 0;
}
.dart-set button {
  margin-left: auto;
}
.dart-live video {
  display: block;
  width: 100%;
  max-height: 50dvh;
  object-fit: contain;
}
.dart-players {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1.25rem;
}
</style>

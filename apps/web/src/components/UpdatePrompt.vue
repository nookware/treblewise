<!--
  "A new version is ready": a page just opened moves to it by itself; any other
  shows this, and Reload goes to it. A match in progress resumes there
  (src/pwa/update.ts); Later leaves it until the next visit.
-->
<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRoute } from 'vue-router';

import { useStrings } from '../i18n/index.js';
import { applyUpdate, filming, justOpened, updateReady } from '../pwa/update.js';
import { useLobbyStore } from '../store/stores.js';

const t = useStrings();
const later = ref(false);
const route = useRoute();
const lobby = useLobbyStore();
watch(updateReady, (ready) => {
  if (ready && justOpened() && !filming.value && !lobby.pairing && route.name !== 'game') applyUpdate();
});
</script>

<template>
  <div v-if="updateReady && !later" class="toast update-prompt" role="status">
    <span>{{ t.pwa.updateReady }}</span>
    <button type="button" class="btn-primary btn-sm" @click="applyUpdate">{{ t.pwa.reload }}</button>
    <button type="button" class="btn-quiet btn-sm" @click="later = true">{{ t.pwa.later }}</button>
  </div>
</template>

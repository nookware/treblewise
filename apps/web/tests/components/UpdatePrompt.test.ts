import { fireEvent, render, screen } from '@testing-library/vue';
import { createPinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';

const pwa = vi.hoisted(() => ({ applyUpdate: vi.fn(), updateReady: null as unknown as { value: boolean }, filming: { value: false }, justOpened: vi.fn(() => false) }));
vi.mock('@/pwa/update.js', () => {
  pwa.updateReady = ref(false);
  return pwa;
});

import UpdatePrompt from '@/components/UpdatePrompt.vue';

const show = async (name = 'lobby') => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', name, component: { template: '<i/>' } }] });
  await router.push('/');
  return render(UpdatePrompt, { global: { plugins: [createPinia(), router] } });
};

describe('the update prompt', () => {
  beforeEach(() => {
    pwa.applyUpdate.mockClear();
    pwa.updateReady.value = pwa.filming.value = false;
    pwa.justOpened.mockReturnValue(false);
  });

  it('moves by itself when the page was only just opened, but not in a match or while filming', async () => {
    pwa.justOpened.mockReturnValue(true);
    const inMatch = await show('game');
    pwa.updateReady.value = true;
    await screen.findByText(/a new version is ready/i);
    inMatch.unmount();
    pwa.updateReady.value = false;
    pwa.filming.value = true;
    await show();
    pwa.updateReady.value = true;
    await screen.findByText(/a new version is ready/i);
    expect(pwa.applyUpdate).not.toHaveBeenCalled();

    pwa.updateReady.value = pwa.filming.value = false;
    await Promise.resolve();
    pwa.updateReady.value = true;
    await vi.waitFor(() => expect(pwa.applyUpdate).toHaveBeenCalledOnce());
  });

  it('says nothing until a new version is waiting, then lets the player choose when', async () => {
    await show();
    expect(screen.queryByText(/a new version is ready/i)).toBeNull();

    pwa.updateReady.value = true;
    expect(await screen.findByText(/a new version is ready/i)).toBeDefined();
    // Nothing happens by itself: only Reload moves to it.
    expect(pwa.applyUpdate).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: /reload/i }));
    expect(pwa.applyUpdate).toHaveBeenCalledOnce();
  });

  it('goes away on Later, leaving the new version waiting', async () => {
    pwa.updateReady.value = true;
    await show();
    await fireEvent.click(screen.getByRole('button', { name: /later/i }));
    expect(screen.queryByText(/a new version is ready/i)).toBeNull();
  });
});

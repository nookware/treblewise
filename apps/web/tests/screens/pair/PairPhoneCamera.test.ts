import { cleanup, render } from '@testing-library/vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

vi.mock('@/pairing/qr.js', async (original) => ({
  ...(await original<typeof import('@/pairing/qr.js')>()),
  scanFrame: vi.fn(async () => 'https://x.test/pair/phone#k=AAAAAAAAAAAAAAAAAAAAAA'),
}));
const join = vi.hoisted(() => vi.fn());
vi.mock('@/pairing/session.js', () => ({ PairingConnection: { joinSdp: join } }));

import PairPhone from '@/screens/pair/PairPhone.vue';

/** A camera that, like many phones', can be open only once at a time. */
let open = 0;
let calls = 0;
let refuse = 0;
async function getUserMedia() {
  calls += 1;
  if (open > 0 || (calls > 1 && refuse-- > 0)) throw new DOMException('Could not start video source', 'NotReadableError');
  open += 1;
  let live = true;
  const track = { kind: 'video', stop: () => { if (live) { live = false; open -= 1; } }, getSettings: () => ({}) };
  return { getTracks: () => [track], getVideoTracks: () => [track] };
}

describe('the phone, from scanning to being the camera', () => {
  beforeEach(() => {
    open = calls = refuse = 0;
    join.mockReset().mockResolvedValue({ connection: { close: vi.fn() }, sdp: 'v=0' });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    localStorage.clear();
    let answered = false;
    vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => {
      if (init?.method === 'PUT') answered = true;
      else if (!answered) return new Response(JSON.stringify({ id: 'one', sdp: 'v=0' }));
      return new Response(null, { status: 204 });
    });
    HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  });
  afterEach(cleanup);

  const show = () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:all(.*)*', component: { template: '<i/>' } }] });
    return render(PairPhone, { global: { plugins: [createPinia(), router] } });
  };

  it('lets go of the camera it scanned with before opening it for the board', async () => {
    const { queryByText } = show();
    await vi.waitFor(() => expect(calls).toBeGreaterThan(1));
    await vi.waitFor(() => expect(join).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(queryByText(/could not start video source/i)).toBeNull();
    expect(calls).toBe(2);
    expect(open).toBe(1);
  });

  it('tries again when the camera is slow to be let go', async () => {
    refuse = 1;
    show();
    await vi.waitFor(() => expect(join).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(open).toBe(1);
  });
});

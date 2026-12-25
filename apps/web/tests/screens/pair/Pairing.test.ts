/**
 * The two ends of pairing over the site's server, with the radio taken out:
 * the real handshake is checked between browsers.
 */
import { fireEvent, screen, waitFor } from '@testing-library/vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useLobbyStore } from '@/store/stores.js';
import { renderAt } from '../../support/renderAt.js';

const KEY = 'AAAAAAAAAAAAAAAAAAAAAA';
const fake = vi.hoisted(() => ({
  state: 'waiting',
  close: (() => undefined) as () => void,
  acceptSdp: async (_: string): Promise<void> => undefined,
  send: () => undefined,
  linkStats: async () => ({}),
  sendingStats: async () => null,
  onStream: null as ((stream: MediaStream) => void) | null,
  onState: null as ((state: string) => void) | null,
  onMessage: null as ((message: { type: string }) => void) | null,
}));
const startCamera = vi.hoisted(() => vi.fn());

vi.mock('@/pairing/session.js', () => ({
  PairingConnection: {
    host: async () => ({ connection: fake, code: '', sdp: 'v=0 offer' }),
    joinSdp: async () => ({ connection: fake, sdp: 'v=0 answer' }),
  },
}));
vi.mock('@/components/QrScanner.vue', () => ({ default: { template: '<p>pretend scanner</p>' } }));
vi.mock('@/vision/camera.js', async (original) => ({
  ...(await original<typeof import('@/vision/camera.js')>()),
  startCamera,
  stopCamera: () => undefined,
  keepAwake: async () => null,
}));
HTMLMediaElement.prototype.play = async () => undefined;

/** The relay, as selfhost/relay.py keeps it. */
let offer: { id: string; sdp: string } | null;
let answer: { id: string; sdp: string } | null;

beforeEach(() => {
  localStorage.clear();
  offer = answer = null;
  fake.state = 'waiting';
  fake.close = vi.fn();
  fake.acceptSdp = vi.fn(async () => undefined);
  startCamera.mockReset().mockResolvedValue({ getVideoTracks: () => [{ getSettings: () => ({}) }], getTracks: () => [] });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith('/signal/')) return new Response(null, { status: 404 });
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { id: string; sdp: string };
      if (url.endsWith('/offer')) offer = body;
      else answer = body;
      return new Response(null, { status: 204 });
    }
    const found = url.endsWith('/offer') ? (answer ? null : offer) : answer;
    return found ? new Response(JSON.stringify(found)) : new Response(null, { status: 204 });
  });
});

describe('the computer half of pairing', () => {
  it('shows a code at once, and connects when the phone answers', async () => {
    await renderAt('/pair/laptop');
    expect(await screen.findByRole('img', { name: /pairing code/i })).toBeDefined();
    await waitFor(() => expect(offer?.sdp).toBe('v=0 offer'));
    answer = { id: offer!.id, sdp: 'v=0 answer' };
    await waitFor(() => expect(fake.acceptSdp).toHaveBeenCalledWith('v=0 answer'), { timeout: 4000 });
  });

  it('keeps the connection it has just handed to the lobby', async () => {
    const { router } = await renderAt('/pair/laptop');
    await waitFor(() => expect(offer).not.toBeNull());
    // The video can come before the connection stands: only then is it handed over.
    fake.state = 'connecting';
    fake.onStream!({} as MediaStream);
    expect(useLobbyStore().pairing).toBeNull();
    fake.state = 'connected';
    fake.onState!('connected');
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/lobby'));
    expect(fake.close).not.toHaveBeenCalled();
    expect(useLobbyStore().pairing).toBe(fake);
  });

  it('still closes a handshake that was abandoned half way', async () => {
    const { router } = await renderAt('/pair/laptop');
    await waitFor(() => expect(offer).not.toBeNull());
    await router.push('/');
    await vi.waitFor(() => expect(fake.close).toHaveBeenCalled());
  });
});

describe('the phone half of pairing', () => {
  it('asks before a scanned link turns the camera on, then answers', async () => {
    offer = { id: 'one', sdp: 'v=0 offer' };
    const { router } = await renderAt(`/pair/phone#k=${KEY}`);
    const accept = await screen.findByRole('button', { name: 'Connect' });
    expect(startCamera).not.toHaveBeenCalled();
    expect(router.currentRoute.value.hash).toBe('');

    await fireEvent.click(accept);
    await waitFor(() => expect(answer).toMatchObject({ id: 'one', sdp: 'v=0 answer', phone: expect.any(String) }));
    fake.onState!('connected');
    expect(await screen.findByText(/leave the phone where it is/i)).toBeDefined();
  });

  it('connects only on a tap, a known computer too, and stays ended once it is', async () => {
    localStorage.setItem('treblewise.pair.computer', KEY);
    offer = { id: 'one', sdp: 'v=0 offer' };
    await renderAt('/pair/phone');
    const connect = await screen.findByRole('button', { name: 'Connect' });
    expect(startCamera).not.toHaveBeenCalled();
    await fireEvent.click(connect);
    await waitFor(() => expect(answer?.id).toBe('one'));
    fake.onState!('connected');

    offer = { id: 'two', sdp: 'v=0 offer' };
    answer = null;
    fake.onMessage!({ type: 'bye' });
    await fireEvent.click(await screen.findByRole('button', { name: 'Connect again' }));
    await waitFor(() => expect(answer?.id).toBe('two'), { timeout: 4000 });
  });

  it('offers the scanner to a phone that knows no computer', async () => {
    await renderAt('/pair/phone');
    expect(await screen.findByText('pretend scanner')).toBeDefined();
  });
});

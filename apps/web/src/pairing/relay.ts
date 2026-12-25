/**
 * Pairing over this site's own server (selfhost/relay.py), in place of codes
 * shown back and forth.
 *
 * The laptop has a key of its own, made once and kept. Its QR code is a link
 * with that key in it; the phone keeps the key too, so after the first time
 * the two find each other with nothing to scan. The server only passes on the
 * connection details: the video goes straight from one to the other.
 */

const MINE = 'treblewise.pair.mine';
const THEIRS = 'treblewise.pair.computer';
const PHONE = 'treblewise.pair.phone';
const KEY = /^[A-Za-z0-9_-]{22}$/;
const EVERY_MS = 1000;

export interface Offer {
  id: string;
  sdp: string;
}

export interface Answer extends Offer {
  /** Which phone it is from. */
  phone: string;
}

const read = (name: string): string | null => {
  try {
    const key = localStorage.getItem(name);
    return key && KEY.test(key) ? key : null;
  } catch {
    return null;
  }
};
const write = (name: string, key: string) => {
  try {
    localStorage.setItem(name, key);
  } catch {
    // Not kept: then it is scanned again next time.
  }
};

export function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function keptKey(name: string): string {
  const kept = read(name);
  if (kept) return kept;
  const key = randomKey();
  write(name, key);
  return key;
}

/** This computer's key: the same one every time. */
export const myKey = () => keptKey(MINE);

/** This phone's name to a computer, so its calibration is found again. */
export const phoneId = () => keptKey(PHONE);

/** The computer this phone was last paired with. */
export const knownComputer = () => read(THEIRS);
export const rememberComputer = (key: string) => write(THEIRS, key);

/** What the QR code says. After the `#`, so the key is not in any server's log of pages. */
export const pairLink = (key: string, page: string) => `${new URL(page, location.origin).href}#k=${key}`;

/** The key in such a link, or in just its `#…`; null for anything else. */
export function keyFrom(text: string): string | null {
  const key = /#k=([^&\s]+)$/.exec(text.trim())?.[1];
  return key && KEY.test(key) ? key : null;
}

const url = (key: string, what: string) => `/signal/${key}/${what}`;

const pause = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, EVERY_MS);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

const put = (key: string, what: 'offer' | 'answer', body: Offer | Answer) =>
  fetch(url(key, what), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, build: __BUILD__ }) });

/** What to fall back on when the two cannot reach each other directly; nothing when the server has none. */
export async function iceServers(key: string): Promise<RTCIceServer[]> {
  try {
    const response = await fetch(url(key, 'ice'), { cache: 'no-store' });
    return response.status === 200 ? ((await response.json()) as RTCIceServer[]) : [];
  } catch {
    return [];
  }
}

/** Tells the server's log how connecting went. */
export function note(key: string, text: string): void {
  void fetch(url(key, 'note'), { method: 'PUT', body: JSON.stringify({ text }), keepalive: true }).catch(() => undefined);
}

/** The laptop: leaves its offer and waits for the phone's answer. Null once given up. */
export async function awaitAnswer(key: string, offer: Offer, signal: AbortSignal): Promise<Omit<Answer, 'id'> | null> {
  let left = false;
  while (!signal.aborted) {
    try {
      if (!left) left = (await put(key, 'offer', offer)).ok;
      else {
        const response = await fetch(`${url(key, 'answer')}?id=${encodeURIComponent(offer.id)}`, { cache: 'no-store', signal });
        if (response.status === 200) return (await response.json()) as Omit<Answer, 'id'>;
        // The server restarted, and knows nothing of it.
        if (response.status === 404) left = false;
      }
    } catch {
      // Out of reach for a moment: tried again.
    }
    if (!signal.aborted) await pause(signal);
  }
  return null;
}

/** The phone: waits for the laptop to be there. Null once given up. */
export async function awaitOffer(key: string, signal: AbortSignal): Promise<Offer | null> {
  while (!signal.aborted) {
    try {
      const response = await fetch(url(key, 'offer'), { cache: 'no-store', signal });
      if (response.status === 200) return (await response.json()) as Offer;
    } catch {
      // As above.
    }
    if (!signal.aborted) await pause(signal);
  }
  return null;
}

/** The phone's answer; false when the laptop has gone, or another phone was first. */
export const sendAnswer = async (key: string, answer: Answer) => (await put(key, 'answer', answer)).ok;

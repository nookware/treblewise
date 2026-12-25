import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type { PairState, PairingConnection } from '@/pairing/session.js';
import type { Calibration } from '@/storage/types.js';
import { useCamerasStore } from '@/store/cameras.js';
import { useLobbyStore, useSettingsStore } from '@/store/stores.js';

const phone = () => ({
  state: 'connected' as PairState,
  close: vi.fn(),
  linkStats: async () => ({}),
  requestPhoto: vi.fn(async () => null),
  onState: null as ((state: PairState) => void) | null,
  onMessage: null as unknown,
});
const stream = () => ({}) as MediaStream;
const calibration = (ts: number) => ({ ts, width: 1, height: 1, toImage: [] }) as unknown as Calibration;
const add = (id: string, one: ReturnType<typeof phone>) => useCamerasStore().add(id, one as unknown as PairingConnection, stream());

describe('several phones', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('makes the first the main camera, and the others help once they have found the board', () => {
    const cameras = useCamerasStore();
    const settings = useSettingsStore();
    const [a, b] = [phone(), phone()];
    add('a', a);
    settings.saveCalibration(calibration(1));
    add('b', b);
    expect(cameras.mainId).toBe('a');
    expect(useLobbyStore().pairing).toBe(a);
    expect(cameras.helpers).toHaveLength(0);

    cameras.makeMain('b');
    expect(settings.settings.calibration).toBeNull();
    expect(cameras.helpers.map(({ id }) => id)).toEqual(['a']);
    settings.saveCalibration(calibration(2));
    cameras.makeMain('a');
    expect(settings.settings.calibration?.ts).toBe(1);
    expect(cameras.helpers[0]).toMatchObject({ id: 'b', calibration: { ts: 2 } });
    expect(a.close).not.toHaveBeenCalled();
    expect(b.close).not.toHaveBeenCalled();
  });

  it('hands over to a helper when the main camera drops out', async () => {
    const cameras = useCamerasStore();
    const [a, b] = [phone(), phone()];
    add('a', a);
    add('b', b);
    cameras.makeMain('b');
    useSettingsStore().saveCalibration(calibration(2));
    cameras.makeMain('a');
    a.onState!('failed');
    await nextTick();
    expect(cameras.mainId).toBe('b');
    expect(useLobbyStore().pairing).toBe(b);
    expect(cameras.phones.map(({ id }) => id)).toEqual(['b']);
  });

  it('replaces a phone that connects again, and closes them all when the lobby is left', () => {
    const cameras = useCamerasStore();
    const [old, again, other] = [phone(), phone(), phone()];
    add('a', old);
    add('b', other);
    add('a', again);
    expect(old.close).toHaveBeenCalled();
    expect(cameras.phones.map(({ id, number }) => [id, number])).toEqual([['a', 1], ['b', 2]]);
    expect(useLobbyStore().pairing).toBe(again);
    useLobbyStore().leave();
    expect(again.close).toHaveBeenCalled();
    expect(other.close).toHaveBeenCalled();
    expect(cameras.phones).toHaveLength(0);
  });
});

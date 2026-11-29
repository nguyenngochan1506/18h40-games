import type { GameTablePresence } from '../generated/protocol';

export function createTablePresence() {
  const entries = new Map<number, GameTablePresence>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());
  return {
    get: (player: number) => entries.get(player),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(player: number, presence: GameTablePresence) {
      if (presence.payload === null) {
        if (entries.delete(player)) notify();
      } else {
        entries.set(player, presence);
        notify();
      }
    },
    retain(online: ReadonlySet<number>) {
      let changed = false;
      for (const player of entries.keys()) {
        if (!online.has(player)) {
          entries.delete(player);
          changed = true;
        }
      }
      if (changed) notify();
    },
    clear() {
      if (!entries.size) return;
      entries.clear();
      notify();
    },
  };
}

export type TablePresence = ReturnType<typeof createTablePresence>;

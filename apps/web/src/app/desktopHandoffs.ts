import { PROTOCOL_VERSION } from '../generated/protocol';
import type { ClientMessage, DesktopUpdateOutcome, ServerMessage } from '../generated/protocol';
import { isValidRoomCode } from '../shared/lib/roomRoute';
import type { Session } from '../shared/lib/session';

export type DesktopHandoff = Session & { id: string; target: string; cancelled?: boolean };
const prefix = '18h40.desktop-update.';
const hexId = /^[a-f0-9]{32}$/;
const version = /^\d+\.\d+\.\d+$/;

export function readDesktopHandoffs(): DesktopHandoff[] {
  const handoffs: DesktopHandoff[] = [];
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      try {
        const record: DesktopHandoff | null = JSON.parse(storage.getItem(key) ?? 'null');
        if (record && typeof record.id === 'string' && hexId.test(record.id) && key === prefix + record.id
          && typeof record.roomCode === 'string' && isValidRoomCode(record.roomCode)
          && typeof record.token === 'string' && hexId.test(record.token)
          && typeof record.target === 'string' && version.test(record.target)
          && (record.cancelled === undefined || record.cancelled === true)) handoffs.push(record);
      } catch { /* Ignore incomplete or invalid local records. */ }
    }
  } catch { /* The room remains usable without local storage. */ }
  return handoffs;
}

export function saveDesktopHandoff(record: DesktopHandoff): boolean {
  try {
    window.localStorage.setItem(prefix + record.id, JSON.stringify(record));
    return true;
  } catch { return false; }
}

export function forgetDesktopHandoff(record: DesktopHandoff) {
  try { window.localStorage.removeItem(prefix + record.id); }
  catch { /* A later confirmed finish can remove the record. */ }
}

export function createDesktopHandoffRecovery() {
  let nonce = 0;
  const tasks = new Map<string, { record: DesktopHandoff; outcome: DesktopUpdateOutcome; nonce: number; socket?: WebSocket }>();
  return {
    get pending() { return tasks.size > 0; },
    add(record: DesktopHandoff, outcome: DesktopUpdateOutcome) {
      if (tasks.get(record.id)?.outcome.type === 'cancelled') return;
      tasks.set(record.id, { record, outcome, nonce: nonce = (nonce + 1) >>> 0 });
    },
    flush(socket: WebSocket | null) {
      if (socket?.readyState !== WebSocket.OPEN) return;
      for (const task of tasks.values()) {
        if (task.socket === socket) continue;
        const { record, outcome, nonce } = task;
        const message: ClientMessage = {
          v: PROTOCOL_VERSION, type: 'finish_desktop_update', nonce, room_code: record.roomCode,
          token: record.token, desktop_update_id: record.id, target_version: record.target, outcome,
        };
        try {
          socket.send(JSON.stringify(message));
          task.socket = socket;
        } catch {
          socket.close();
          break;
        }
      }
    },
    receive(socket: WebSocket, message: Extract<ServerMessage, { type: 'desktop_update_finished' }>) {
      for (const [id, task] of tasks) {
        if (task.socket !== socket || task.nonce !== message.nonce) continue;
        tasks.delete(id);
        if (message.status === 'finished' || message.status === 'no_membership') forgetDesktopHandoff(task.record);
        return;
      }
    },
  };
}

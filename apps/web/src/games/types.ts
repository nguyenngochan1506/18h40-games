import type { ComponentType, ReactNode } from 'react';
import type { GameAction, GameKind, GameSettings, GameTablePresence, RoomView } from '../generated/protocol.ts';
import type { GameSyncState } from '../shared/gameSync.ts';
import type { TablePresence } from '../shared/tablePresence';
import type { MemberVoice } from '../shared/MemberList.tsx';

export type GameBoardProps = {
  tablePresence?: TablePresence; publishTablePresence?: (presence: GameTablePresence) => boolean;
  room: RoomView; sync: GameSyncState; disabled: boolean; pending: boolean; requestVersion: number;
  actionError: string | null; actionErrorCode: string | null; fxEnabled: boolean; roomMenu: ReactNode; roomTools?: ReactNode; voice?: MemberVoice;
  consume: (through: number) => void; sendAction: (action: GameAction) => void;
  endGame: () => void; leaveRoom: () => void; hostSkip: () => void;
};
export type GameSettingsProps = { settings: GameSettings; players: number; maxPlayers: number; editable: boolean; onChange: (settings: GameSettings) => void };
export type GameWaitingScene = {
  backdrop: string;
  seat: (index: number, capacity: number, playerCount: number) => { x: number; y: number; actorHeight: number; view: string; flip: boolean };
  actor: (index: number, view: string) => string;
  className?: string;
};
export type GameClient = { Board: ComponentType<GameBoardProps>; Settings: ComponentType<GameSettingsProps>; Root?: ComponentType<{ children: ReactNode }>; waitingScene?: GameWaitingScene };
export type GameInfo = { id: GameKind; name: string; description: string; status: 'available' | 'soon'; enabled: boolean; limits?: readonly [number, number]; icon: string | { viewBox: string; paths: readonly string[] }; lobbyBackdrop?: string; load: () => Promise<GameClient> };

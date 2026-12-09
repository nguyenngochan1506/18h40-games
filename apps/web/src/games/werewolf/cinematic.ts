import type {
  WerewolfDeathCause,
  WerewolfEventKind,
  WerewolfPlayerId,
  WerewolfRole,
} from '../../generated/protocol.ts';

export type WerewolfStandardDeathCause = Exclude<WerewolfDeathCause, 'hunter_shot'>;

export type WerewolfCinematicItem =
  | {
      id: string;
      seq: number;
      kind: 'death';
      playerId: WerewolfPlayerId;
      cause: WerewolfStandardDeathCause;
      revealedRole: WerewolfRole | null;
      durationMs: number;
    }
  | {
      id: string;
      seq: number;
      kind: 'hunter_draw';
      hunterId: WerewolfPlayerId;
      durationMs: number;
    }
  | {
      id: string;
      seq: number;
      kind: 'hunter_shoot';
      hunterId: WerewolfPlayerId | null;
      targetId: WerewolfPlayerId;
      revealedRole: WerewolfRole | null;
      durationMs: number;
    };

export const CINEMATIC_DURATIONS = {
  werewolf_attack: 2900,
  witch_poison: 3000,
  village_lynch: 2500,
  lover_heartbreak: 2500,
  hunter_draw: 2400,
  hunter_shoot: 3100,
  /** Slightly brisker death duration when immediately followed by the hunter drawing their gun. */
  deathBeforeHunterDraw: 2200,
} as const;

export function buildCinematicsFromEvents(
  seq: number,
  events: readonly WerewolfEventKind[],
  activeHunterId: WerewolfPlayerId | null,
): WerewolfCinematicItem[] {
  const items: WerewolfCinematicItem[] = [];
  let knownHunter = activeHunterId;

  const hasHunterTriggered = events.some(event => event.type === 'hunter_triggered');

  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event.type === 'hunter_triggered') {
      knownHunter = event.hunter;
      items.push({
        id: `${seq}-hunter-draw-${event.hunter}-${i}`,
        seq,
        kind: 'hunter_draw',
        hunterId: event.hunter,
        durationMs: CINEMATIC_DURATIONS.hunter_draw,
      });
      continue;
    }

    if (event.type === 'player_died') {
      if (event.cause === 'hunter_shot') {
        items.push({
          id: `${seq}-hunter-shoot-${event.player}-${i}`,
          seq,
          kind: 'hunter_shoot',
          hunterId: knownHunter,
          targetId: event.player,
          revealedRole: event.revealed_role,
          durationMs: CINEMATIC_DURATIONS.hunter_shoot,
        });
      } else {
        const isHunterWhoTriggersNext =
          hasHunterTriggered &&
          events.some(other => other.type === 'hunter_triggered' && other.hunter === event.player);
        const baseDuration = CINEMATIC_DURATIONS[event.cause];
        items.push({
          id: `${seq}-death-${event.cause}-${event.player}-${i}`,
          seq,
          kind: 'death',
          playerId: event.player,
          cause: event.cause,
          revealedRole: event.revealed_role,
          durationMs: isHunterWhoTriggersNext
            ? Math.min(baseDuration, CINEMATIC_DURATIONS.deathBeforeHunterDraw)
            : baseDuration,
        });
      }
    }
  }

  return items;
}

/**
 * Merges incoming cinematics into the pending queue.
 * If a hunter shot arrives while a hunter-draw intro is still active/queued,
 * the draw intro is dropped so the gunshot plays immediately.
 */
export function mergeCinematicQueue(
  current: readonly WerewolfCinematicItem[],
  incoming: readonly WerewolfCinematicItem[],
): WerewolfCinematicItem[] {
  if (incoming.length === 0) return [...current];
  const hasHunterShot = incoming.some(item => item.kind === 'hunter_shoot');
  const filtered = hasHunterShot
    ? current.filter(item => item.kind !== 'hunter_draw')
    : current;
  return [...filtered, ...incoming];
}

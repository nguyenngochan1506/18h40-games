import { eventsToFx, FX_CONCURRENT, scheduleFx, shouldPlayFx } from '../fx/fx.ts';
import type { FxAnchor, FxBatch, FxContext, FxCue } from '../fx/fx.ts';
import { DEAL_DURATION, dealPlan } from '../tableMotion.ts';
import type { CardId } from '../../../generated/protocol.ts';
import { tableHeight, tableSeats } from './camera.ts';

export { tableHeight } from './camera.ts';
export const equipmentRadius = 2.38;
export const pileOffset = .33;

export type SeatPosition = ReturnType<typeof tableSeats>[number];
export type ScenePoint = [number, number, number];
export type SceneCue = ReturnType<typeof scheduleFx>[number] & { key: string; beginsAt: number; playing: boolean };

export function cueTarget({ kind, to }: Pick<FxCue, 'kind' | 'to'>): FxAnchor {
  return typeof to === 'number' && (kind === 'equip' || kind === 'jail') ? `equipment-${to}` : to;
}

export function anchorPosition(anchor: FxAnchor, seats: ReadonlyMap<number, SeatPosition>, viewer: number | null): ScenePoint {
  const own = viewer === null ? undefined : seats.get(viewer);
  const center: ScenePoint = [0, tableHeight + .07, 0];
  if (anchor === 'table' || typeof anchor === 'string' && anchor.startsWith('store-')) return center;
  if (anchor === 'draw' || anchor === 'discard') {
    const x = anchor === 'draw' ? -pileOffset : pileOffset;
    const yaw = own?.angle ?? 0;
    return [x * Math.cos(yaw), tableHeight + (anchor === 'draw' ? .084 : .038), -x * Math.sin(yaw)];
  }
  if (anchor === 'hand') return own ? [own.x * .70, 1.26, own.z * .70] : center;
  const player = typeof anchor === 'number' ? anchor : Number(anchor.slice(anchor.indexOf('-') + 1));
  const seat = seats.get(player);
  if (!seat) return center;
  if (typeof anchor === 'string' && anchor.startsWith('equipment-')) {
    return [Math.sin(seat.angle) * equipmentRadius, tableHeight + .04, Math.cos(seat.angle) * equipmentRadius];
  }
  if (typeof anchor === 'string') return player === viewer
    ? [seat.x * .70, 1.68, seat.z * .70] : [seat.x * .94, 2.15, seat.z * .94];
  const radius = player === viewer ? .73 : .91;
  return [seat.x * radius, 1.38, seat.z * radius];
}

export function canPlaySceneFx(batch: FxBatch, seen: number | null, state: Parameters<typeof shouldPlayFx>[2]) {
  return (seen === null || batch.id > seen) && shouldPlayFx(batch, seen, state);
}

export function planSceneFx(batch: FxBatch, ctx: FxContext, congested: boolean) {
  const cues = eventsToFx(batch.events.filter(event => event.type !== 'store_opened'), { ...ctx, waiting: batch.waiting });
  // Equip and Jail already emit a flight to the rack; the turn ring comes from the snapshot.
  return scheduleFx(cues.filter(cue => cue.kind !== 'turn' && !(
    (cue.kind === 'equip' || cue.kind === 'jail') &&
    cues.some(flight => flight.kind === 'card' && flight.card === cue.card && flight.to === `equipment-${cue.to}`)
  )), congested);
}

export function cueProgress(cue: SceneCue, now: number) {
  return Math.min(1, Math.max(0, (now - cue.beginsAt) / cue.duration));
}

export function planOpeningDeal(players: FxContext['players'], you: number | null, hand: CardId[]): ReturnType<typeof scheduleFx> {
  const duration = DEAL_DURATION * 1000;
  return dealPlan(players, you, hand).map((flight, index) => ({
    kind: 'card', from: 'draw', to: flight.player === you ? 'hand' : flight.player,
    card: flight.card ?? undefined, start: Math.max(flight.delay * 1000, index * duration / FX_CONCURRENT), duration,
  }));
}

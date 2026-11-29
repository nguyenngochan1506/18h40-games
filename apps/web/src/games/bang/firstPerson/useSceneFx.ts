import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FxBatch, FxContext } from '../fx/fx.ts';
import type { CardId } from '../../../generated/protocol.ts';
import { shouldDeal } from '../tableMotion.ts';
import { canPlaySceneFx, planOpeningDeal, planSceneFx } from './sceneFx.ts';
import type { SceneCue } from './sceneFx.ts';

export function useSceneFx(batch: FxBatch | null, ctx: FxContext, enabled: boolean, deal: { batch: FxBatch | null; hand: CardId[] }) {
  const [activity, setActivity] = useState(() => ({
    hidden: document.hidden, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  }));
  const [cues, setCues] = useState<SceneCue[]>([]);
  const seen = useRef(batch?.id ?? null);
  const lastTime = useRef(-Infinity);
  const allowMotion = enabled && !activity.hidden && !activity.reduced;
  const opening = batch?.events.some(event => event.type === 'game_started') ? batch
    : !batch && deal.batch?.id === 0 ? deal.batch : null;
  const next = batch ?? opening;

  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setActivity({ hidden: document.hidden, reduced: media.matches });
    document.addEventListener('visibilitychange', update);
    media.addEventListener('change', update);
    update();
    return () => {
      document.removeEventListener('visibilitychange', update);
      media.removeEventListener('change', update);
    };
  }, []);

  useLayoutEffect(() => {
    setCues([]);
    if (!next) return;
    const state = { enabled, hidden: document.hidden, reduced: activity.reduced };
    // The 3D flights leave the hand and turn controls available even for the starting player.
    const play = opening ? shouldDeal(opening.events, seen.current, opening.id, { ...state, ownTurn: false })
      : canPlaySceneFx(next, seen.current, state);
    seen.current = Math.max(seen.current ?? -Infinity, next.id);
    if (!play) return;

    const now = performance.now();
    const planned = opening ? planOpeningDeal(ctx.players, ctx.you, deal.hand) : planSceneFx(next, ctx, now - lastTime.current < 400);
    const scheduled = planned.map((cue, index) => ({
      ...cue, key: `${next.id}:${index}`, beginsAt: now + cue.start, playing: cue.start === 0,
    }));
    lastTime.current = now;
    setCues(scheduled);
    const timers = scheduled.flatMap(({ start, duration, key }) => [
      ...(start ? [window.setTimeout(() => {
        setCues(current => current.map(cue => cue.key === key ? { ...cue, playing: true } : cue));
      }, start)] : []),
      window.setTimeout(() => setCues(current => current.filter(cue => cue.key !== key)), start + duration),
    ]);
    return () => timers.forEach(clearTimeout);
  }, [next?.id, ctx.you, enabled, activity.hidden, activity.reduced]);

  return { allowMotion, cues: allowMotion ? cues : [] };
}

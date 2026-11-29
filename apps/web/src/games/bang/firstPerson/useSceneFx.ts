import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FxBatch, FxContext } from '../fx/fx.ts';
import { canPlaySceneFx, planSceneFx } from './sceneFx.ts';
import type { SceneCue } from './sceneFx.ts';

export function useSceneFx(batch: FxBatch | null, ctx: FxContext, enabled: boolean) {
  const [activity, setActivity] = useState(() => ({
    hidden: document.hidden, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  }));
  const [cues, setCues] = useState<SceneCue[]>([]);
  const seen = useRef(batch?.id ?? null);
  const lastTime = useRef(-Infinity);
  const allowMotion = enabled && !activity.hidden && !activity.reduced;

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
    if (!batch) return;
    const play = canPlaySceneFx(batch, seen.current, { enabled, hidden: document.hidden, reduced: activity.reduced });
    seen.current = Math.max(seen.current ?? -Infinity, batch.id);
    if (!play) return;

    const now = performance.now();
    const scheduled = planSceneFx(batch, ctx, now - lastTime.current < 400).map((cue, index) => ({
      ...cue, key: `${batch.id}:${index}`, beginsAt: now + cue.start, playing: cue.start === 0,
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
  }, [batch?.id, ctx.you, enabled, activity.hidden, activity.reduced]);

  return { allowMotion, cues: allowMotion ? cues : [] };
}

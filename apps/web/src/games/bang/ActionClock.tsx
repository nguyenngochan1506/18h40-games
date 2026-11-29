import { useLayoutEffect, useState } from 'react';

export default function ActionClock({ deadline }: { deadline?: number }) {
  const [seconds, setSeconds] = useState<number | null>(null);

  useLayoutEffect(() => {
    if (deadline === undefined) {
      setSeconds(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const remaining = deadline - performance.now();
      const secondsLeft = Math.max(0, Math.ceil(remaining / 1000));
      setSeconds(secondsLeft);
      if (secondsLeft > 0) timer = setTimeout(tick, Math.ceil(remaining - (secondsLeft - 1) * 1000));
    };
    tick();
    return () => clearTimeout(timer);
  }, [deadline]);

  return <>
    <span className="sr-only" aria-live="polite" aria-atomic="true">{deadline !== undefined && seconds === 10 ? 'Còn 10 giây để hành động.' : ''}</span>
    {deadline !== undefined && seconds !== null && <span className={`action-clock${seconds <= 10 ? ' is-urgent' : ''}`} role="timer" aria-label="Thời gian còn lại">{seconds} giây</span>}
  </>;
}

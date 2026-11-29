import { useRef } from 'react';
import type { ReactNode, Ref } from 'react';
import { projectedTargetAt } from './projection';

export default function ProjectedTargetLayer({ ref, children }: { ref?: Ref<HTMLDivElement>; children: ReactNode }) {
  const press = useRef<{ id: number; source: Element; target: HTMLButtonElement | null } | null>(null);

  return <div className="first-person-targets" ref={ref} role="group" aria-label="Người chơi và lá bài"
    onPointerDownCapture={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      const source = (event.target as Element).closest('[data-scene-shape]');
      press.current = source ? {
        id: event.pointerId,
        source,
        target: projectedTargetAt(event.currentTarget, { x: event.clientX, y: event.clientY }),
      } : null;
    }}
    onPointerCancelCapture={event => {
      if (press.current?.id === event.pointerId) press.current = null;
    }}
    onClickCapture={event => {
      const down = press.current;
      if (!event.detail || !down) return;
      if ('pointerId' in event.nativeEvent && event.nativeEvent.pointerId !== down.id) return;
      press.current = null;
      const source = (event.target as Element).closest('[data-scene-shape]');
      if (source !== down.source || source === down.target || source.matches('.card-dragging,.card-returning')) return;

      // A native click can round coordinates at the boundary between two faces.
      event.stopPropagation();
      if (down.target && event.currentTarget.contains(down.target) && !down.target.disabled) {
        down.target.focus({ preventScroll: true });
        down.target.click();
      }
    }}>{children}</div>;
}

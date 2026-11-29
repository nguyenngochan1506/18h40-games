import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { m, useReducedMotion } from 'motion/react';
import { useGamePortal } from '../GameScope';
import { assetUrl } from '../scene/assetMap';
import { nearestProjectedTarget } from '../firstPerson/projection';
import { dropZoneAt } from './cardDrag';
import type { Point } from './cardDrag';

export type ReceiveDrag = (event: PointerEvent<HTMLElement>, file: string, receive: () => void) => void;
type DragRect = { x: number; y: number; width: number; height: number };

export function useReceiveDrag(root: RefObject<HTMLDivElement | null>, seq: number, locked: boolean) {
  const portal = useGamePortal(), reduced = useReducedMotion();
  const press = useRef<{ id: number; source: HTMLElement; from: Point; rect: DragRect; file: string; receive: () => void; moved: boolean } | null>(null);
  const recent = useRef<{ source: HTMLElement; time: number } | null>(null);
  const [ghost, setGhost] = useState<{ source: HTMLElement; rect: DragRect; file: string; x: number; y: number; over: boolean; returning?: boolean } | null>(null);
  const active = !!ghost && !ghost.returning;
  const source = ghost?.source;
  useLayoutEffect(() => {
    source?.setAttribute('data-receive-source', '');
    return () => source?.removeAttribute('data-receive-source');
  }, [source]);

  useEffect(() => {
    const cancel = () => { press.current = null; setGhost(null); };
    const inHand = (point: Point) => {
      const tray = root.current?.querySelector<HTMLElement>('[data-receive-hand]');
      return !!tray && (!!dropZoneAt(point, [{ player: null, rect: tray.getBoundingClientRect() }]) ||
        !!nearestProjectedTarget(root.current!.querySelectorAll<HTMLButtonElement>('.projected-hand-card:not([data-offscreen])'), point));
    };
    const move = (event: globalThis.PointerEvent) => {
      const drag = press.current;
      if (!drag || event.pointerId !== drag.id) return;
      const x = event.clientX - drag.from.x, y = event.clientY - drag.from.y;
      if (!drag.moved && Math.hypot(x, y) < 6) return;
      drag.moved = true;
      setGhost({ source: drag.source, rect: drag.rect, file: drag.file, x, y, over: inHand({ x: event.clientX, y: event.clientY }) });
    };
    const end = (event: globalThis.PointerEvent) => {
      const drag = press.current;
      if (!drag || event.pointerId !== drag.id) return;
      press.current = null;
      if (!drag.moved) return;
      recent.current = { source: drag.source, time: performance.now() };
      if (event.type === 'pointerup' && inHand({ x: event.clientX, y: event.clientY })) {
        setGhost(null);
        drag.receive();
      } else setGhost(value => value && { ...value, x: 0, y: 0, over: false, returning: true });
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel(); };
    cancel();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel);
      window.removeEventListener('keydown', escape);
    };
  }, [root, seq, locked]);

  const start: ReceiveDrag = (event, file, receive) => {
    if (locked || event.button !== 0 || event.pointerType === 'touch' || press.current) return;
    const source = event.currentTarget;
    const rect = source.getBoundingClientRect();
    const art = rect.width > rect.height ? { x: event.clientX - 26, y: event.clientY - 40, width: 52, height: 80 } : rect;
    press.current = { id: event.pointerId, source, from: { x: event.clientX, y: event.clientY }, rect: art, file, receive, moved: false };
  };
  const suppressClick = (event: MouseEvent) => {
    if (event.detail && recent.current?.source.contains(event.target as Node) && performance.now() - recent.current.time < 250) {
      event.preventDefault(); event.stopPropagation();
    }
  };
  return { start, suppressClick, active, over: !!ghost?.over, overlay: ghost && portal && createPortal(
    <m.img className="drag-flight receive-drag" src={assetUrl(ghost.file)} alt="" aria-hidden="true" draggable={false}
      style={{ left: ghost.rect.x, top: ghost.rect.y, width: ghost.rect.width, height: ghost.rect.height }}
      animate={{ x: ghost.x, y: ghost.y }}
      transition={ghost.returning && !reduced ? { type: 'spring', stiffness: 540, damping: 34 } : { duration: 0 }}
      onAnimationComplete={() => { if (ghost.returning) setGhost(value => value === ghost ? null : value); }} />, portal) };
}

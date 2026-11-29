import { useGamePortal } from './GameScope';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { tooltipContent, tooltipPosition } from './tablePolish';
import { DecodedImage } from '../../shared/SaloonScene';
import { projectedTargetAt } from './firstPerson/projection';

export default function GameTooltip({ root, enabled, dragging }: { root: RefObject<HTMLDivElement | null>; enabled: boolean; dragging: boolean }) {
  const portal = useGamePortal();
  const id = useId();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timers = useRef<{ show?: number; hide?: number }>({});
  const clear = () => { clearTimeout(timers.current.show); clearTimeout(timers.current.hide); };
  const hide = () => { clear(); setTarget(null); setPosition(null); };
  useEffect(() => {
    const stage = root.current;
    if (!stage || !enabled || dragging) { hide(); return; }
    let current: HTMLElement | null = null, dismissed: HTMLElement | null = null;
    let hoveredTarget: HTMLElement | null = null;
    const targetLayer = stage.querySelector('.first-person-targets');
    const find = (node: EventTarget | null) => node instanceof Element ? node.closest<HTMLElement>('[data-tip]') : null;
    const hoverTarget = (next: HTMLElement | null) => {
      if (next === hoveredTarget) return;
      if (dismissed === hoveredTarget) dismissed = null;
      hoveredTarget?.removeAttribute('data-scene-hover');
      hoveredTarget = next;
      hoveredTarget?.setAttribute('data-scene-hover', '');
    };
    const enter = (event: Event) => {
      let next = find(event.target);
      if (event.type === 'pointerover' || event.type === 'pointermove') {
        if (targetLayer && next?.matches('[data-scene-shape]')) {
          const { clientX, clientY } = event as MouseEvent;
          next = projectedTargetAt(targetLayer, { x: clientX, y: clientY });
          hoverTarget(next);
        } else if (event.type === 'pointermove') return;
        else hoverTarget(null);
        if (!next && current?.contains(document.activeElement)) return;
      }
      if (next === current || next === dismissed) return;
      clear(); setTarget(null); setPosition(null); current = next;
      if (next && !next.closest(':disabled,[inert]')) timers.current.show = window.setTimeout(() => setTarget(next), /^(card|character-card):/.test(next.dataset.tip ?? '') ? 120 : 350);
    };
    const leave = (event: Event) => {
      let from = find(event.target);
      const related = (event as MouseEvent).relatedTarget as Node | null;
      if (event.type === 'pointerout' && from?.matches('[data-scene-shape]')) {
        if (find(related)?.matches('[data-scene-shape]')) return;
        from = hoveredTarget;
        hoverTarget(null);
      }
      if (from === dismissed && !from?.contains(related)) dismissed = null;
      if (from !== current) return;
      if (event.type === 'pointerout' && current?.contains(document.activeElement)) return;
      if (current?.contains((event as MouseEvent).relatedTarget as Node | null)) return;
      const card = current?.dataset.tip?.startsWith('card:');
      current = null; dismissed = null;
      clear();
      if (card) hide(); else timers.current.hide = window.setTimeout(hide, 100);
    };
    const dismiss = () => { dismissed = current; current = null; hide(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' || event.key === 'Enter' || /^[1-9]$/.test(event.key)) dismiss(); };
    stage.addEventListener('pointerover', enter); stage.addEventListener('pointerout', leave);
    targetLayer?.addEventListener('pointermove', enter);
    stage.addEventListener('focusin', enter); stage.addEventListener('focusout', leave);
    stage.addEventListener('pointerdown', dismiss, true); document.addEventListener('keydown', key, true);
    stage.addEventListener('click', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      clear(); stage.removeEventListener('pointerover', enter); stage.removeEventListener('pointerout', leave);
      targetLayer?.removeEventListener('pointermove', enter); hoverTarget(null);
      stage.removeEventListener('focusin', enter); stage.removeEventListener('focusout', leave);
      stage.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('keydown', key, true);
      stage.removeEventListener('click', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [enabled, dragging]);
  const content = target ? tooltipContent(target.dataset.tip ?? '') : null;
  useLayoutEffect(() => {
    if (!target || !content || !tip.current) return;
    const measure = () => {
      if (!tip.current || !target.isConnected) return;
      tip.current.style.removeProperty('--preview-image-height');
      const tray = content.image ? root.current!.querySelector<HTMLElement>('.own-hand') : null;
      const own = tray?.contains(target);
      const previewHeight = own ? tray!.getBoundingClientRect().top - 24 : innerHeight - 24;
      const art = tip.current.querySelector<HTMLElement>('.preview-art');
      if (art) {
        const excess = tip.current.getBoundingClientRect().height - previewHeight;
        if (excess > 0) tip.current.style.setProperty('--preview-image-height', `${Math.max(100, art.getBoundingClientRect().height - excess)}px`);
      }
      const blocked = [...root.current!.querySelectorAll<HTMLElement>(content.image ? '.decision-overlay,.card-detail,.own-hand' : '.decision-overlay,.card-detail')].filter(el => el.getClientRects().length && !el.closest('[inert]')).map(el => el.getBoundingClientRect());
      const rect = target.getBoundingClientRect();
      const anchor = own ? { left: rect.left, width: rect.width, top: tray!.getBoundingClientRect().top, height: 0 } : rect;
      const next = tooltipPosition(anchor, tip.current.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, blocked);
      if (!next) { setTarget(null); return; }
      setPosition(next);
    };
    measure();
    const stage = root.current!;
    stage.addEventListener('scroll', measure, true);
    const previous = target.getAttribute('aria-describedby');
    target.setAttribute('aria-describedby', [previous, id].filter(Boolean).join(' '));
    return () => { stage.removeEventListener('scroll', measure, true); if (previous) target.setAttribute('aria-describedby', previous); else target.removeAttribute('aria-describedby'); };
  }, [target, id]);
  if (!content || !target || !portal) return null;
  return createPortal(<div ref={tip} id={id} role="tooltip" className={`game-tooltip${content.image ? ' card-preview' : ''}`} style={position ? { ...position, visibility: 'visible' } : { left: 0, top: 0, visibility: 'hidden' }} onPointerEnter={content.image ? undefined : clear} onPointerLeave={content.image ? undefined : hide}>
    {content.image && <div className="preview-art"><DecodedImage key={content.image} src={content.image} loading="eager" />{target.dataset.tip?.startsWith('card:') && <span className={`preview-rank${target.querySelector('.red-suit') ? ' red-suit' : ''}`} aria-hidden="true">{target.querySelector('.card-face')?.textContent}</span>}</div>}
    <strong>{content.title}</strong><p>{content.text}</p>
    {content.image && target.dataset.tipStatus && <small>{target.dataset.tipStatus}</small>}
  </div>, portal);
}

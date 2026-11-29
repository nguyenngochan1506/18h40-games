const wheelPanels = '.game-wait,.turn-banner,.action-clock,.decision-overlay,.card-detail,.player-hud,.own-identity,.table-center.has-store';

export function listenForLeanWheel(viewport: HTMLElement, changeLean: (delta: number) => void) {
  const board = viewport.closest('.board-scene');
  const wheel = (event: WheelEvent) => {
    if (!event.deltaY || event.ctrlKey || (event.target as Element | null)?.closest?.('.projected-hand-card')) return;
    // Some panels let pointer events through while still covering the scene.
    const { clientX, clientY } = event;
    for (const panel of board?.querySelectorAll(wheelPanels) ?? []) {
      const rect = panel.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && clientX >= rect.left && clientX < rect.right &&
          clientY >= rect.top && clientY < rect.bottom && panel.ownerDocument.defaultView?.getComputedStyle(panel).visibility !== 'hidden') return;
    }
    event.preventDefault();
    const scale = event.deltaMode === 1 ? .035 : event.deltaMode === 2 ? .6 : .001;
    changeLean(-event.deltaY * scale);
  };
  viewport.addEventListener('wheel', wheel, { passive: false });
  return () => viewport.removeEventListener('wheel', wheel);
}

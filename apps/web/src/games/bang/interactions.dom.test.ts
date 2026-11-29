import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement, useCallback, useRef, useState } from 'react';
import type { Action, DecisionKind, GameAction, ServerMessage } from '../../generated/protocol.ts';
import type { FxBatch } from './fx/fx.ts';
import type { useCardDrag as DragHook } from './drag/useCardDrag.tsx';
import type GameBoardComponent from './Board.tsx';
import { emptyDraft, type ActionDraft } from './actions.ts';
import type { GameClient } from '../types.ts';
import type { BangSnapshot } from './types.ts';
import { PROTOCOL_VERSION } from '../../generated/protocol.ts';
import { consumeFrames, initialGameState, receiveGameState } from '../../shared/gameSync.ts';
import { createRequestTracker } from '../../shared/lib/request.ts';
import { demoGame, demoRoom } from './demo/demo.ts';

const dom = new Window({ url: 'http://localhost/', width: 375, height: 812, settings: { enableImageFileLoading: false, enableCSSFileLoading: false, disableJavaScriptFileLoading: true } });
// Drive Motion's JS animation path with the test clock instead of Happy DOM's separate WAAPI clock.
Reflect.deleteProperty(dom.Element.prototype, 'animate');
const globals = { window: dom, innerWidth: dom.innerWidth, innerHeight: dom.innerHeight, document: dom.document, navigator: dom.navigator, HTMLElement: dom.HTMLElement, HTMLImageElement: dom.HTMLImageElement, SVGElement: dom.SVGElement, Element: dom.Element, Node: dom.Node, Image: dom.Image, Event: dom.Event, MouseEvent: dom.MouseEvent, KeyboardEvent: dom.KeyboardEvent, getComputedStyle: dom.getComputedStyle.bind(dom), matchMedia: dom.matchMedia.bind(dom), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 16), cancelAnimationFrame: (id: number) => clearTimeout(id), IS_REACT_ACT_ENVIRONMENT: true };
const previous = Object.getOwnPropertyDescriptors(globalThis);
for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
const { createRoot } = await import('react-dom/client');
const vite = await createServer({ root: fileURLToPath(new URL('../../..', import.meta.url)), configFile: false, plugins: [{
  name: 'observe-real-drag-hook', enforce: 'pre',
  transform(source, id) {
    if (!id.endsWith('/drag/useCardDrag.tsx')) return;
    // Observe real Client/Board/hook wiring without replacing any production behavior.
    return source.replace('return { dragging, over, flight, props, overlay };', 'globalThis.__bangDragProbe?.({ controller: { dragging, over, flight, props, overlay }, game, requestVersion, locked }); return { dragging, over, flight, props, overlay };');
  },
}], optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
let useCardDrag: typeof DragHook, GameBoard: typeof GameBoardComponent, ClientBoard: GameClient['Board'];
try {
  useCardDrag = (await vite.ssrLoadModule('/src/games/bang/drag/useCardDrag.tsx')).useCardDrag;
  await vite.ssrLoadModule('/src/games/bang/StorePool.tsx');
  GameBoard = (await vite.ssrLoadModule('/src/games/bang/Board.tsx')).default;
  ClientBoard = (await vite.ssrLoadModule('/src/games/bang/Client.tsx')).client.Board;
  await vite.waitForRequestsIdle();
} catch (error) { await vite.close(); throw error; }
after(async () => {
  await vite.close();
  await dom.happyDOM.close();
  for (const name of Object.keys(globals)) { if (previous[name]) Object.defineProperty(globalThis, name, previous[name]); else Reflect.deleteProperty(globalThis, name); }
});

async function host(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  t.mock.method(performance, 'now', () => Date.now());
  t.mock.method(window, 'setTimeout', (callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => setTimeout(callback, delay, ...args) as unknown as number);
  t.mock.method(window, 'clearTimeout', (id: number | undefined) => clearTimeout(id));
  t.mock.method(dom.HTMLImageElement.prototype, 'decode', async () => {});
  const errors = t.mock.method(console, 'error'), warnings = t.mock.method(console, 'warn');
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); assert.equal(errors.mock.callCount(), 0, errors.mock.calls.map(call => String(call.arguments)).join('\n')); assert.equal(warnings.mock.callCount(), 0, warnings.mock.calls.map(call => String(call.arguments)).join('\n')); });
  return { container, root, async settle() { for (let i = 0; i < 25; i++) await act(async () => { t.mock.timers.tick(20); await Promise.resolve(); }); } };
}

const cases: { name: string; card: number; kind: DecisionKind; calamity?: boolean }[] = [
  { name: 'BANG! answering Duel', card: 1, kind: { type: 'duel' } },
  { name: 'BANG! answering Indians', card: 1, kind: { type: 'attack_response', kind: 'indians', remaining: 1, checks_left: 0 } },
  { name: 'Calamity Missed! answering Duel', card: 26, kind: { type: 'duel' }, calamity: true },
  { name: 'Calamity Missed! answering Indians', card: 26, kind: { type: 'attack_response', kind: 'indians', remaining: 1, checks_left: 0 }, calamity: true },
];
for (const [index, scenario] of cases.entries()) test(`useCardDrag sends ${scenario.name} once from the table zone with the current pending_id`, async t => {
  const { container, root } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  game.view.view.hand = [scenario.card];
  game.view.view.table.waiting = { player: 0, pending_id: 40 + index, kind: scenario.kind };
  if (scenario.calamity) game.view.view.table.players[0].character = 'calamity_janet';
  let drag: ReturnType<typeof DragHook>;
  const sent: Action[] = [];
  function Harness() {
    const stage = useRef<HTMLDivElement>(null);
    drag = useCardDrag({ root: stage, game, draft: emptyDraft, locked: false, ready: true, desktop: true, requestVersion: 0, error: null, setDraft() {}, clearDetail() {}, send: action => sent.push(action) });
    return createElement('div', { ref: stage }, createElement('div', { className: 'table-center' }), createElement('button', { 'data-scene-player': 1 }));
  }
  await act(async () => root.render(createElement(Harness)));
  t.mock.method(container.querySelector('.table-center')!, 'getBoundingClientRect', () => ({ x: 400, y: 250, width: 200, height: 150 }));
  t.mock.method(container.querySelector('[data-scene-player]')!, 'getBoundingClientRect', () => ({ x: 100, y: 100, width: 100, height: 150 }));
  const home = { x: 600, y: 600, width: 64, height: 100 };
  await act(() => drag.props(scenario.card).start(home));
  assert.equal(drag!.dragging, scenario.card);
  await act(() => drag.props(scenario.card).move({ x: 150, y: 150 }));
  assert.equal(drag!.over, null, 'Response must not expose player drop zones');
  await act(() => drag.props(scenario.card).move({ x: 500, y: 300 }));
  assert.equal(drag!.over, 'table');
  let accepted = false;
  await act(() => { accepted = drag.props(scenario.card).end({ x: 500, y: 300 }, home); });
  assert.equal(accepted, true);
  assert.deepEqual(sent, [{ type: 'respond', pending_id: 40 + index, card: scenario.card }]);
  await act(() => { assert.equal(drag.props(scenario.card).end({ x: 500, y: 300 }, home), false); });
  assert.equal(sent.length, 1, 'Duplicate drag-end must not send a second action');
});

test('GameBoard narrow Escape closes card details and restores focus without enabling desktop shortcuts', async t => {
  const { container, root, settle } = await host(t);
  const sent: Action[] = [];
  await act(async () => root.render(createElement(GameBoard, { game: demoGame, room: demoRoom, sendAction: action => sent.push(action) })));
  await settle();
  assert.equal(container.querySelector('.cinematic'), null, '375px must use the narrow board');
  const trigger = container.querySelector<HTMLButtonElement>('.own-hand [data-card-id="1"]')!;
  await act(async () => { trigger.focus(); trigger.click(); });
  await settle();
  const close = container.querySelector<HTMLButtonElement>('.card-detail:not([inert]) .detail-close')!;
  assert.ok(close, 'Read-only BANG! opens the existing detail panel');
  await act(() => close.focus());
  assert.ok(document.activeElement === close, 'Detail close button receives focus');
  await act(() => close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await settle();
  assert.ok(!container.querySelector('.card-detail:not([inert])'), 'Escape closes the detail panel');
  assert.ok(document.activeElement === trigger, 'Escape restores focus to the card that opened the details');
  await act(() => {
    container.querySelector<HTMLElement>('.bang-board')!.focus();
    for (const key of ['2', 'Enter']) document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
  assert.equal(sent.length, 0);
  assert.equal(container.querySelector('.own-hand [aria-pressed="true"]'), null);
});

test('blind store renders only backs and clicking a slot confirms the current pending id once', async t => {
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  game.view.view.table.store_slots = 4;
  game.view.view.table.waiting = { player: 0, pending_id: 110, kind: { type: 'general_store' } };
  const sent: Action[] = [];
  await act(async () => root.render(createElement(GameBoard, { game, room: demoRoom, sendAction: action => sent.push(action) })));
  await settle();
  const pool = container.querySelector('.store-pool')!;
  assert.equal(pool.querySelectorAll('button[data-store-slot]').length, 4);
  assert.equal(pool.querySelectorAll('[data-card-id], [data-tip], .card-face, .card-name').length, 0);
  assert.ok([...pool.querySelectorAll('img')].every(img => img.alt === '' && img.getAttribute('src')?.includes('/back')));
  const slot = pool.querySelector<HTMLButtonElement>('[data-store-slot="2"]')!;
  await act(() => slot.click());
  assert.equal(slot.getAttribute('aria-pressed'), 'true');
  assert.equal(sent.length, 0);
  const confirm = [...container.querySelectorAll<HTMLButtonElement>('.game-controls button')].find(b => b.textContent?.startsWith('Lấy lá đã chọn'))!;
  assert.ok(!confirm.disabled);
  await act(() => confirm.click());
  assert.deepEqual([...sent], [{ type: 'choose_store_slot', pending_id: 110, slot: 2 }]);
  game.view.view.table.waiting.player = 1;
  await act(async () => root.render(createElement(GameBoard, { game, room: demoRoom, sendAction: action => sent.push(action) })));
  assert.ok([...container.querySelectorAll<HTMLButtonElement>('.store-slot')].every(button => button.disabled));
});

for (const kind of ['panic', 'cat_balou'] as const) test(`blind ${kind} tray hides faces, confirms a slot, resets on nonce change and stays read-only for observers`, async t => {
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  const table = game.view.view.table;
  table.waiting = { player: 0, pending_id: 120, kind: { type: 'pick_hand_slot', target: 1, kind, count: 4 } };
  const sent: Action[] = [];
  const render = async (disabled = false) => { await act(async () => root.render(createElement(GameBoard, { game, room: demoRoom, disabled, sendAction: action => sent.push(action) }))); await settle(); };
  await render();
  const pool = container.querySelector('.hand-pool')!;
  assert.match(pool.textContent!, /Chọn 1 lá úp trên tay Minh/);
  assert.equal(pool.querySelectorAll('button[data-hand-slot]').length, 4);
  assert.equal(pool.querySelectorAll('[data-card-id], [data-store-slot], [data-tip], .card-face, .card-name').length, 0);
  assert.ok([...pool.querySelectorAll('img')].every(img => img.alt === '' && img.getAttribute('src')?.includes('/back')));
  await act(() => pool.querySelector<HTMLButtonElement>('[data-hand-slot="2"]')!.click());
  assert.equal(sent.length, 0);
  assert.equal(pool.querySelector('[aria-pressed="true"]')?.getAttribute('data-hand-slot'), '2');
  const second = pool.querySelector<HTMLButtonElement>('[data-hand-slot="1"]')!;
  await act(() => {
    second.focus();
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  assert.equal(document.activeElement?.getAttribute('data-hand-slot'), '2');
  assert.equal(sent.length, 0, 'Arrow focus never sends an action');
  const confirm = () => container.querySelector<HTMLButtonElement>('.game-controls [data-primary-action]')!;
  assert.equal(confirm().disabled, false);
  await act(() => confirm().click());
  assert.deepEqual([...sent], [{ type: 'choose_hand_slot', pending_id: 120, slot: 2 }]);
  table.waiting.pending_id = 121; game.seq += 1;
  await render();
  assert.equal(container.querySelector('.hand-pool [aria-pressed="true"]'), null);
  assert.equal(confirm().disabled, true);
  await render(true);
  assert.ok([...container.querySelectorAll<HTMLButtonElement>('[data-hand-slot]')].every(button => button.disabled));
  table.waiting.player = 1;
  await render();
  assert.match(container.querySelector('.hand-pool')!.textContent!, /Minh đang chọn lá từ tay Minh/);
  assert.ok([...container.querySelectorAll<HTMLButtonElement>('[data-hand-slot]')].every(button => button.disabled));
  game.view = { perspective: 'spectator', view: table };
  await render();
  assert.ok([...container.querySelectorAll<HTMLButtonElement>('[data-hand-slot]')].every(button => button.disabled));
  assert.equal(sent.length, 1);
});

test('claimed store fan cards retain public recipients while available buttons use compact server indices', async t => {
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  const table = game.view.view.table;
  table.store_slots = 4;
  table.waiting = { player: 0, pending_id: 130, kind: { type: 'general_store' } };
  const sent: Action[] = [];
  const render = async (fxBatch: FxBatch) => { await act(async () => root.render(createElement(GameBoard, { game, room: demoRoom, fxBatch, fxEnabled: false, sendAction: action => sent.push(action) }))); await settle(); };
  await render({ id: 1, events: [{ type: 'store_opened', count: 4 }], waiting: table.waiting });
  table.store_slots = 3; game.seq++; table.waiting.pending_id = 131;
  const batch: FxBatch = { id: 2, events: [{ type: 'store_card_claimed', player: 1, slot: 1 }], waiting: table.waiting };
  await render(batch);
  const pool = container.querySelector('.store-pool')!;
  assert.equal(pool.querySelectorAll('.store-slot').length, 4);
  assert.equal(pool.querySelectorAll('[data-store-slot]').length, 3);
  const claimed = pool.querySelector<HTMLButtonElement>('.is-claimed')!;
  assert.ok(claimed.disabled);
  assert.match(claimed.getAttribute('aria-label')!, /Minh/);
  assert.equal(claimed.dataset.animationRegion, 'store-1');
  assert.equal(pool.querySelectorAll('[data-card-id],[data-tip],.card-face,.card-name').length, 0);
  await act(() => pool.querySelector<HTMLButtonElement>('[data-store-slot="1"]')!.click());
  await render(batch);
  assert.equal(pool.querySelectorAll('.is-claimed').length, 1, 'A repeated render never replays a claim');
  assert.equal(sent.length, 0);
  await act(() => container.querySelector<HTMLButtonElement>('.game-controls [data-primary-action]')!.click());
  assert.deepEqual(sent, [{ type: 'choose_store_slot', pending_id: 131, slot: 1 }]);
  table.store_slots = 2; game.seq++; table.waiting.pending_id = 132;
  await render({ id: 3, events: [{ type: 'store_card_claimed', player: 1, slot: 1 }], waiting: table.waiting });
  assert.equal(pool.querySelectorAll('.is-claimed').length, 2);
  assert.equal(pool.querySelectorAll('[data-animation-region="store-1"]').length, 1, 'Repeated demo recipients keep a unique latest flight origin');
});

for (const kind of [{ type: 'pick_hand_slot', target: 1, kind: 'panic', count: 3 }, { type: 'general_store' }] as const) test(`Sid keyboard healing takes priority over ${kind.type} slots and Escape restores the tray`, async t => {
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth'), height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  t.after(() => { if (width) Object.defineProperty(window, 'innerWidth', width); else Reflect.deleteProperty(window, 'innerWidth'); if (height) Object.defineProperty(window, 'innerHeight', height); else Reflect.deleteProperty(window, 'innerHeight'); });
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  game.view.view.hand = [1, 26, 37];
  const table = game.view.view.table;
  table.players[0].character = 'sid_ketchum'; table.players[0].health = 2; table.players[0].hand_count = 3;
  table.store_slots = kind.type === 'general_store' ? 4 : 0;
  table.waiting = { player: 0, pending_id: 501, kind };
  const sent: Action[] = [];
  await act(async () => root.render(createElement(GameBoard, { game, room: demoRoom, sendAction: action => sent.push(action) })));
  await settle();
  const board = container.querySelector<HTMLElement>('.bang-board')!;
  const key = async (key: string) => { await act(() => { board.focus(); board.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); }); await settle(); };
  const heal = () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Bỏ 2 lá để hồi máu')!;
  await act(() => heal().click()); await settle();
  assert.equal(container.querySelectorAll('.store-slot:not(:disabled)').length, 0);
  await key('1'); await key('2');
  assert.deepEqual([...container.querySelectorAll<HTMLElement>('.own-hand .hand-cards [aria-pressed="true"]')].map(e => Number(e.dataset.cardId)), [1, 26]);
  assert.equal(container.querySelector('.store-slot.is-picked'), null);
  assert.deepEqual(sent, []);
  await key('Escape');
  assert.equal(container.querySelectorAll('.own-hand .hand-cards [aria-pressed="true"]').length, 0);
  assert.ok(container.querySelector('.store-slot:not(:disabled)'));
  await key('1');
  assert.ok(container.querySelector('.store-slot.is-picked'));
  assert.deepEqual(sent, []);
  await act(() => heal().click()); await settle();
  await key('1'); await key('2'); await key('Enter');
  assert.deepEqual(sent, [{ type: 'sid_heal', pending_id: null, discard: [1, 26] }]);
});

for (const reason of ['dynamite', 'jail'] as const) for (const lucky of [false, true]) test(`${reason} instructions describe ${lucky ? 'Lucky Duke choosing from two draws' : 'one draw'}`, async t => {
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  game.view.view.table.players[0].character = lucky ? 'lucky_duke' : 'sid_ketchum';
  game.view.view.table.waiting = { player: 0, pending_id: 502, kind: { type: 'check', reason } };
  await act(async () => root.render(createElement(GameBoard, { game, room: demoRoom })));
  await settle();
  assert.ok(container.querySelector('.check-controls [role="status"]')!.textContent!.includes(lucky ? 'lật 2 lá, chọn 1 lá' : 'lật 1 lá'));
});

test('tidy equipment keeps grouped DOM order, authoritative chips, equal risk sizes and direct face selection', async t => {
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth'), height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  t.after(() => { if (width) Object.defineProperty(window, 'innerWidth', width); else Reflect.deleteProperty(window, 'innerWidth'); if (height) Object.defineProperty(window, 'innerHeight', height); else Reflect.deleteProperty(window, 'innerHeight'); });
  const { container, root, settle } = await host(t);
  const { orderedEquipment } = await import('./equipment.ts');
  const { cardCatalog } = await import('./cardCatalog.ts');
  const id = (kind: string) => cardCatalog.findIndex(card => card.kind === kind);
  const equipped = ['jail', 'scope', 'volcanic', 'dynamite', 'winchester', 'barrel', 'mustang', 'schofield'].map(id);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  const table = game.view.view.table;
  game.view.view.hand = [43, 1, 26];
  table.turn.player = 0; table.waiting = { player: 0, pending_id: null, kind: { type: 'turn' } };
  table.players[0].in_play = [...equipped]; table.players[0].weapon_range = 5; table.players[0].jail_turns_left = 0;
  table.players[1].in_play = [...equipped]; table.players[1].weapon_range = 4; table.players[1].jail_turns_left = 0;
  const sent: Action[] = [];
  await act(async () => root.render(createElement(GameBoard, { game, room: demoRoom, sendAction: action => sent.push(action) })));
  await settle();
  const own = container.querySelector('.own-hand .own-equipment')!;
  assert.ok(own);
  assert.equal(container.querySelector('.hud-jail')?.textContent, 'Bị Jail · 0 lượt');
  assert.match(container.querySelector('.hud-jail')!.getAttribute('aria-label')!, /đã chờ đủ 3 lượt/);
  assert.ok(container.querySelector('.own-character-tip.is-jailed .own-jail-cage'));
  assert.ok(container.querySelector('.own-character-tip [data-animation-anchor="0"]'));
  assert.equal(container.querySelector('.own-hand [data-animation-anchor="0"]'), null);
  assert.ok(container.querySelector('.own-hand > .quiet-controls'), 'Quiet controls share the equipment stack');
  assert.equal(own.querySelector('.equipment-heading')?.textContent, 'Trước mặt bạn · Tầm bắn 5');
  const opponent = container.querySelector('[data-player-id="1"] .equipment-rack')!;
  assert.equal(opponent.querySelector('.equipment-range')?.textContent, 'Tầm 4');
  assert.equal(opponent.querySelector<HTMLElement>('.equipment-card')!.style.width, '44px', 'Keep the E equipment minimum size');
  for (const rack of [own, opponent]) {
    assert.deepEqual([...rack.querySelectorAll<HTMLElement>('.equipment-card')].map(card => Number(card.dataset.cardId)), orderedEquipment(equipped));
    const sizes = [...rack.querySelectorAll<HTMLElement>('.equipment-card')].map(card => card.style.width);
    assert.ok(sizes.every(size => size === sizes[0]), 'Dynamite/Jail use the same width as ordinary equipment');
    assert.equal(rack.querySelector('.equipment-edges'), null, 'Risk borders stay inside their own cards');
    assert.deepEqual([...rack.querySelectorAll<HTMLElement>('.equipment-card')].map(card => card.style.zIndex), equipped.map((_, index) => String(index + 1)), 'Risk cards follow the same stacking order as every card');
  }
  assert.equal(opponent.querySelector('.jail-turns')?.textContent, '0');
  assert.match(opponent.querySelector('.equipment-jail')!.getAttribute('aria-description')!, /đã chờ đủ 3 lượt/);
  assert.ok([...container.querySelectorAll('.game-card img')].every(img => img.getAttribute('loading') === 'eager'));
  const barrel = opponent.querySelector<HTMLButtonElement>(`[data-card-id="${id('barrel')}"]`)!;
  const jail = opponent.querySelector<HTMLButtonElement>('.equipment-jail')!;
  await act(async () => { barrel.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); t.mock.timers.tick(100); });
  assert.equal(document.querySelector('.card-preview'), null, 'Preview waits 120ms');
  await act(async () => { jail.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); t.mock.timers.tick(100); });
  assert.equal(document.querySelector('.card-preview'), null, 'Moving quickly restarts the preview delay');
  await act(async () => { jail.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })); t.mock.timers.tick(200); });
  assert.equal(document.querySelector('.card-preview'), null, 'Leaving cancels the pending preview');
  await act(() => barrel.focus()); await settle();
  assert.equal(document.activeElement, barrel);
  const preview = document.querySelector('.card-preview')!;
  assert.ok(preview?.querySelector('img')?.getAttribute('src')?.includes('barile'));
  assert.equal(preview.querySelector('strong')?.textContent, 'Barrel');
  assert.equal(barrel.getAttribute('aria-describedby'), preview.id);
  await act(() => opponent.querySelector('.equipment-jail')!.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
  assert.ok(document.querySelector('.card-preview'), 'A late leave event from another card must not hide the focused preview');
  await act(() => container.querySelector('.board-scene')!.dispatchEvent(new Event('scroll', { bubbles: true })));
  assert.equal(barrel.getAttribute('aria-describedby'), preview.id, 'Focus scroll repositions the preview without removing its description');
  await act(() => container.querySelector('.bang-board')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(document.querySelector('.card-preview'), null, 'Escape also dismisses previews from the outer board shortcut target');
  await act(() => { barrel.blur(); barrel.focus(); }); await settle();
  assert.ok(document.querySelector('.card-preview'));
  await act(() => { const board = container.querySelector<HTMLElement>('.bang-board')!; board.focus(); board.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })); });
  assert.equal(container.querySelector('.own-hand .hand-cards [data-card-id="43"]')?.getAttribute('aria-pressed'), 'true', '1 selects the first hand card, not the equipment above it');
  assert.equal(document.querySelector('.card-preview'), null, 'Choosing a card dismisses its preview immediately');
  assert.match(barrel.getAttribute('aria-label')!, /^Chọn Barrel/);
  await act(() => barrel.click());
  assert.equal(barrel.getAttribute('aria-pressed'), 'true');
  await settle();
  const confirm = [...container.querySelectorAll<HTMLButtonElement>('.game-controls [data-primary-action="true"]:not(:disabled)')].find(button => !button.closest('[inert]'))!;
  assert.match(confirm.textContent!, /^Chơi/);
  await act(() => confirm.click());
  assert.deepEqual([...sent], [{ type: 'affect_card', card: 43, target: 1, selection: { in_play: id('barrel') } }]);
});

test('public equipment drops respect covering ribbons and raised faces above later cards', async t => {
  const { container, root } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  game.view.view.hand = [43];
  game.view.view.table.turn.player = 0;
  game.view.view.table.waiting = { player: 0, pending_id: null, kind: { type: 'turn' } };
  game.view.view.table.players[1].in_play = [63, 64];
  let drag: ReturnType<typeof DragHook>;
  const sent: Action[] = [];
  const drafts: ActionDraft[] = [];
  function Harness() {
    const stage = useRef<HTMLDivElement>(null);
    drag = useCardDrag({ root: stage, game, draft: emptyDraft, locked: false, ready: true, desktop: true, requestVersion: 0, error: null, setDraft: draft => drafts.push(draft), clearDetail() {}, send: action => sent.push(action) });
    return createElement('div', { ref: stage }, createElement('div', { 'data-player-id': 1 }, createElement('button', { className: 'seat-person' }), ...[63, 64].map(id => createElement('button', { className: 'equipment-card', 'data-card-id': id, key: id, style: { zIndex: id === 63 ? 40 : 2 } }, createElement('span', { className: 'card-visual' })))));
  }
  await act(async () => root.render(createElement(Harness)));
  for (const face of container.querySelectorAll('.card-visual')) t.mock.method(face, 'getBoundingClientRect', () => ({ x: 100, y: 100, width: 44, height: 70 }));
  t.mock.method(container.querySelector('.seat-person')!, 'getBoundingClientRect', () => ({ x: 100, y: 90, width: 44, height: 30 }));
  const home = { x: 400, y: 500, width: 56, height: 90 };
  await act(() => drag.props(43).start(home));
  await act(() => { assert.equal(drag.props(43).end({ x: 120, y: 110 }, home), true); });
  assert.equal(drafts.at(-1)?.target, 1);
  assert.equal(drafts.at(-1)?.selection, null);
  assert.deepEqual(sent, [], 'The covering ribbon selects its player without guessing a hidden face');
  await act(() => drag.props(43).start(home));
  await act(() => { assert.equal(drag.props(43).end({ x: 120, y: 130 }, home), true); });
  assert.deepEqual(sent, [{ type: 'affect_card', card: 43, target: 1, selection: { in_play: 63 } }]);
});

test('BANG portals and audio gesture listeners belong to the mounted game and clean up on exit', async t => {
  const fx = await host(t);
  let closed = 0;
  const previousAudio = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class {
    state = 'suspended'; destination = {};
    createGain() { return { gain: { value: 0 }, connect() {} }; }
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; closed++; }
  } });
  t.after(() => { if (previousAudio) Object.defineProperty(globalThis, 'AudioContext', previousAudio); else Reflect.deleteProperty(globalThis, 'AudioContext'); });
  const added = t.mock.method(document, 'addEventListener'), removed = t.mock.method(document, 'removeEventListener');
  await act(async () => fx.root.render(createElement(GameBoard, { game: demoGame, room: demoRoom, fxEnabled: false, ambientEnabled: false })));
  const portal = document.querySelector<HTMLElement>('[data-bang-portal]');
  assert.ok(portal);
  assert.ok(portal.classList.contains('game-bang'));
  assert.equal(fx.container.querySelector('[data-bang-root]')!.getAttribute('data-bang-root'), portal.id);
  const gesture = added.mock.calls.find(call => call.arguments[0] === 'touchend')!.arguments[1];
  await act(() => document.dispatchEvent(new Event('touchend', { bubbles: true })));
  await act(async () => fx.root.render(null));
  assert.equal(document.querySelector('[data-bang-portal]'), null);
  assert.equal(closed, 1);
  assert.ok(removed.mock.calls.some(call => call.arguments[0] === 'touchend' && call.arguments[1] === gesture));
});

for (const success of [true, false]) test(`real Client drag ${success ? 'waits for the queued success snapshot before settling the pong' : 'rolls back a real error without waiting for a snapshot'}`, async t => {
  const { container, root, settle } = await host(t);
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth'), height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  t.after(() => { if (width) Object.defineProperty(window, 'innerWidth', width); else Reflect.deleteProperty(window, 'innerWidth'); if (height) Object.defineProperty(window, 'innerHeight', height); else Reflect.deleteProperty(window, 'innerHeight'); });
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  game.view.view.hand = [1];
  game.view.view.table.waiting = { player: 0, pending_id: 404, kind: { type: 'duel' } };
  type Sample = { controller: ReturnType<typeof DragHook>; game: BangSnapshot; requestVersion: number; locked: boolean };
  let sample!: Sample;
  const phases: (string | undefined)[] = [];
  const previousProbe = Object.getOwnPropertyDescriptor(globalThis, '__bangDragProbe');
  Object.defineProperty(globalThis, '__bangDragProbe', { configurable: true, value: (next: Sample) => { sample = next; phases.push(next.controller.flight?.phase); } });
  t.after(() => { if (previousProbe) Object.defineProperty(globalThis, '__bangDragProbe', previousProbe); else Reflect.deleteProperty(globalThis, '__bangDragProbe'); });
  const connection = {};
  const requests = createRequestTracker<typeof connection>(() => assert.fail('The pong must cancel the watchdog'));
  const sent: GameAction[] = [];
  let receive!: (message: ServerMessage) => void;
  let nonce!: number;
  function Harness() {
    const [sync, setSync] = useState(() => receiveGameState(initialGameState, { v: PROTOCOL_VERSION, type: 'joined', voice_enabled: false, room_code: demoRoom.code, token: 'test', room: demoRoom, game: { ...game, view: { game: 'bang', payload: game.view } } }));
    const [pending, setPending] = useState(false), [requestVersion, setRequestVersion] = useState(0), [error, setError] = useState<string | null>(null);
    const consume = useCallback((through: number) => setSync(current => consumeFrames(current, through)), []);
    receive = message => {
      setSync(current => receiveGameState(current, message));
      if (message.type === 'error') setError(message.message);
      if (requests.finish(connection, message)) { setPending(false); setRequestVersion(version => version + 1); }
    };
    return createElement(ClientBoard, { room: demoRoom, sync, consume, pending, disabled: pending, requestVersion, actionError: error, actionErrorCode: error ? 'illegal_action' : null, fxEnabled: true, roomMenu: null,
      sendAction: action => { const started = requests.start(connection); assert.notEqual(started, null); nonce = started!; sent.push(action); setPending(true); }, endGame() {}, leaveRoom() {}, hostSkip() {} });
  }
  await act(async () => root.render(createElement(Harness))); await settle();
  assert.equal(sample.game.seq, 17); assert.equal(sample.requestVersion, 0); assert.equal(sample.locked, false);
  t.mock.method(container.querySelector('.table-center')!, 'getBoundingClientRect', () => ({ x: 400, y: 250, width: 200, height: 150 }));
  const home = { x: 600, y: 600, width: 64, height: 100 };
  await act(() => sample.controller.props(1).start(home));
  await act(() => assert.equal(sample.controller.props(1).end({ x: 500, y: 300 }, home), true));
  assert.deepEqual(sent, [{ game: 'bang', payload: { type: 'respond', pending_id: 404, card: 1 } }]);
  assert.equal(sample.controller.flight?.phase, 'pending');
  if (success) {
    const next = structuredClone(game.view);
    if (next.perspective !== 'player') throw Error('Player fixture required');
    next.view.hand = []; next.view.table.players[0].hand_count = 0;
    await act(() => {
      receive({ v: PROTOCOL_VERSION, type: 'game_update', seq: 18, update: { game: 'bang', events: [], view: next } });
      receive({ v: PROTOCOL_VERSION, type: 'pong', nonce });
    });
    assert.equal(requests.pending, false, 'The matching pong finishes the transport barrier immediately');
    assert.equal(sample.game.seq, 17, 'The rendering queue has not run its timer yet');
    assert.ok(!phases.includes('rollback'), 'Pong must not roll back a card while its success snapshot is queued');
    assert.equal(sample.controller.flight?.phase, 'pending');
    assert.equal(sample.requestVersion, 0, 'Board must not settle a barrier ahead of its queued snapshot');
    assert.equal(sample.locked, true, 'Input stays locked only for the existing queue drain');
    await act(() => t.mock.timers.tick(0));
    assert.equal(sample.game.seq, 18); assert.equal(sample.requestVersion, 1);
    assert.ok(phases.includes('accepted'), 'The drained snapshot accepts the card');
    assert.ok(!phases.includes('rollback'), 'A successful card must never fly back to the hand');
  } else {
    await act(() => receive({ v: PROTOCOL_VERSION, type: 'error', code: 'illegal_action', message: 'Hành động bị từ chối' }));
    assert.ok(phases.includes('rollback'), 'A real error rolls back even before its pong');
    assert.equal(requests.pending, true, 'An error cannot finish the transport barrier');
    await act(() => receive({ v: PROTOCOL_VERSION, type: 'pong', nonce }));
    assert.equal(requests.pending, false);
    assert.equal(sample.game.seq, 17); assert.equal(sample.requestVersion, 1);
    assert.ok(!phases.includes('accepted'), 'An error cannot accept the card');
  }
  assert.equal(sample.locked, false, 'Neither path adds an extra timer to unlock input');
});

test('BANG first-person HTML overlay can play a targeted card, respond, and end the game', async t => {
  await vite.ssrLoadModule('/src/games/bang/GameResult.tsx');
  const { container, root, settle } = await host(t);
  const initial = structuredClone(demoGame);
  assert.equal(initial.view.perspective, 'player');
  initial.view.view.table.turn.player = 0;
  initial.view.view.table.waiting = { player: 0, pending_id: null, kind: { type: 'turn' } };
  initial.view.view.table.players[1].in_play.push(66);
  initial.view.view.table.players[2].in_play.push(66);
  const sent: Action[] = [];
  let ended = false;
  const render = async (game: BangSnapshot) => {
    await act(async () => root.render(createElement(GameBoard, {
      game, room: demoRoom, sendAction: action => sent.push(action),
      endGame: () => { ended = true; }, firstPersonScene: (_enabled, targets) => createElement('div', { 'data-test-scene': '' }, targets),
    })));
    await settle();
  };
  const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
  const click = async (selector: string) => { await act(async () => button(selector).click()); await settle(); };
  const key = async (key: string) => {
    await act(() => container.querySelector('.bang-board')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    await settle();
  };
  await render(initial);
  assert.ok(container.querySelector('.first-person-board [data-test-scene]'));
  assert.equal(container.querySelector('.table-center'), null);
  assert.equal(container.querySelector('.own-hand .hand-cards'), null);
  assert.equal(button('[data-scene-target="discard"]').dataset.cardId, String(initial.view.view.table.discard_top));
  await click('[data-scene-target="discard"]');
  assert.ok(container.querySelector('.card-detail'));
  await key('Escape');
  assert.deepEqual([...container.querySelectorAll<HTMLElement>('.projected-equipment[data-card-id="66"]')].map(card => card.dataset.sceneTarget), ['card-1-66', 'card-2-66']);
  await click('.projected-hand-card[data-card-id="1"]');
  assert.equal(button('.projected-hand-card[data-card-id="1"]').getAttribute('aria-pressed'), 'true');
  assert.equal(container.querySelector('.game-arena'), null, 'projected controls replace the seat roster');
  assert.equal(button('[data-scene-player="3"]').disabled, true, 'an eliminated standee cannot be selected');
  await click('button[data-scene-player="1"][aria-label="Nhắm tới Minh trên ghế"]');
  await click('.game-controls [data-primary-action="true"]:not(:disabled)');
  assert.deepEqual(sent, [{ type: 'play', card: 1, target: 1 }]);

  await render({ ...initial, seq: initial.seq + 1 });
  await click('.projected-hand-card[data-card-id="43"]');
  await click('.projected-equipment[data-player-id="1"][data-card-id="74"]');
  await click('.game-controls [data-primary-action="true"]:not(:disabled)');
  assert.deepEqual(sent.at(-1), { type: 'affect_card', card: 43, target: 1, selection: { in_play: 74 } });

  await render({ ...demoGame, seq: initial.seq + 2 });
  await key('2');
  assert.equal(button('.projected-hand-card[data-card-id="26"]').getAttribute('aria-pressed'), 'true');
  await click('.game-controls [data-primary-action="true"]:not(:disabled)');
  assert.deepEqual(sent.at(-1), { type: 'respond', pending_id: 12, card: 26 });
  await click('button[aria-label="Mở nhật ký"]');
  assert.ok(container.querySelector('.journal-open #table-journal .game-log'));

  const table = { ...initial.view.view.table, winner: 'outlaws' } as const;
  await render({ ...demoGame, seq: initial.seq + 3, view: { perspective: 'spectator', view: table } });
  assert.equal(container.querySelector('.projected-hand-card'), null);
  await click('.game-result button.action');
  assert.equal(ended, true);
});

test('BANG first-person discard keeps the pressed hand card at a fractional overlap', async t => {
  const { container, root, settle } = await host(t);
  const { default: ProjectedTargetLayer } = await vite.ssrLoadModule('/src/games/bang/firstPerson/ProjectedTargetLayer.tsx');
  const { projectedFaces, projectedTargetAt } = await vite.ssrLoadModule('/src/games/bang/firstPerson/projection.ts');
  const game = structuredClone(demoGame);
  assert.equal(game.view.perspective, 'player');
  const hand = [1, 26, 37, 43, 51, 2, 3, 4, 5, 6, 7, 8, 9];
  game.view.view.hand = hand;
  game.view.view.table.turn.player = 0;
  game.view.view.table.waiting = { player: 0, pending_id: null, kind: { type: 'turn' } };
  const sent: Action[] = [];
  await act(async () => root.render(createElement(GameBoard, {
    game, room: demoRoom, sendAction: action => sent.push(action),
    firstPersonScene: (_enabled, targets) => createElement(ProjectedTargetLayer, null, targets),
  })));
  await settle();

  const board = container.querySelector('.bang-board')!;
  const layer = container.querySelector('.first-person-targets')!;
  const cards = [...layer.querySelectorAll<HTMLButtonElement>('.projected-hand-card')];
  const sixth = cards[5], seventh = cards[6];
  for (const [card, left, depth] of [[sixth, 640, .7], [seventh, 658.25, .4]] as const) {
    card.removeAttribute('data-offscreen');
    t.mock.method(card, 'getBoundingClientRect', () => ({ left, top: 580, width: 32, height: 70 }));
    projectedFaces.set(card, [[{ x: 0, y: 0, z: depth }, { x: 1, y: 0, z: depth }, { x: 1, y: 1, z: depth }, { x: 0, y: 1, z: depth }]]);
  }
  const key = (key: string) => act(() => board.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  const picked = () => cards.filter(card => card.getAttribute('aria-pressed') === 'true').map(card => Number(card.dataset.cardId));
  await key('Enter');
  for (const index of [1, 2, 3, 4, 5, 6]) await key(String(index));
  assert.deepEqual(picked(), hand.slice(0, 6));
  assert.equal(projectedTargetAt(layer, { x: 658.5, y: 589.5 }), seventh);
  assert.equal(projectedTargetAt(layer, { x: 658, y: 589 }), sixth);

  const press = { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: 658.5, clientY: 589.5 };
  const click = { bubbles: true, button: 0, detail: 1, pointerId: 1, pointerType: 'mouse', clientX: 658, clientY: 589 };
  const Pointer = dom.PointerEvent as unknown as typeof PointerEvent;
  const clickAtBoundary = async (card: HTMLButtonElement) => {
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      await act(() => card.dispatchEvent(new Pointer(type, type === 'click' ? click : press)));
    }
  };
  await clickAtBoundary(seventh);
  assert.deepEqual(picked(), hand.slice(0, 7));

  // The DOM's stacking order can also disagree with the depth at the pressed pixel.
  await clickAtBoundary(sixth);
  assert.deepEqual(picked(), hand.slice(0, 6));
  await key('7');
  await key('8');
  await key('9');
  await act(() => cards[9].click());
  await key('Enter');
  assert.deepEqual(sent, [{ type: 'end_turn', discard: hand.slice(0, 10) }]);
});

test('BANG first-person drag uses the standee projection at drop time', async t => {
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  assert.equal(game.view.perspective, 'player');
  game.view.view.table.turn.player = 0;
  game.view.view.table.waiting = { player: 0, pending_id: null, kind: { type: 'turn' } };
  const sent: Action[] = [];
  let drag!: ReturnType<typeof DragHook>;
  const previous = Object.getOwnPropertyDescriptor(globalThis, '__bangDragProbe');
  Object.defineProperty(globalThis, '__bangDragProbe', { configurable: true, value: ({ controller }: { controller: typeof drag }) => { drag = controller; } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, '__bangDragProbe', previous); else Reflect.deleteProperty(globalThis, '__bangDragProbe'); });
  await act(async () => root.render(createElement(GameBoard, {
    game, room: demoRoom, sendAction: (action: Action) => sent.push(action),
    firstPersonScene: (_enabled, targets) => createElement('div', null, targets),
  })));
  await settle();
  const { projectedFaces } = await vite.ssrLoadModule('/src/games/bang/firstPerson/projection.ts');
  const standee = container.querySelector<HTMLElement>('[data-scene-player="1"]')!;
  standee.removeAttribute('data-offscreen');
  projectedFaces.set(standee, [[{ x: .12, y: 0, z: .4 }, { x: 1, y: .1, z: .4 }, { x: .88, y: 1, z: .4 }, { x: 0, y: .9, z: .4 }]]);
  const home = { x: 80, y: 650, width: 48, height: 80 };
  const card = container.querySelector<HTMLElement>('.projected-hand-card[data-card-id="1"]')!;
  assert.ok(card.classList.contains('can-drag'));
  t.mock.method(card, 'getBoundingClientRect', () => home);
  let rect = { x: 100, y: 130, width: 80, height: 100 };
  t.mock.method(standee, 'getBoundingClientRect', () => ({ ...rect, left: rect.x, top: rect.y }));
  await act(() => drag.props(Number(card.dataset.cardId)).start(card.getBoundingClientRect()));
  assert.ok(standee.classList.contains('drop-ready'));
  rect = { ...rect, x: 240 };
  await act(() => drag.props(1).move({ x: 241, y: 131 }));
  assert.equal(standee.classList.contains('drop-over'), false);
  const point = { x: 270, y: 150 };
  await act(() => drag.props(1).move(point));
  assert.ok(standee.classList.contains('drop-over'));
  await act(() => { assert.ok(drag.props(1).end(point, home)); });
  assert.deepEqual(sent, [{ type: 'play', card: 1, target: 1 }]);
  const table = container.querySelector<HTMLElement>('[data-scene-target="table"]')!;
  table.removeAttribute('data-offscreen');
  t.mock.method(table, 'getBoundingClientRect', () => ({ x: 400, y: 200, width: 140, height: 100 }));
  const beer = container.querySelector<HTMLElement>('.projected-hand-card[data-card-id="37"]')!;
  assert.ok(beer.classList.contains('can-drag'));
  const tablePoint = { x: 450, y: 250 };
  await act(() => drag.props(37).start(home));
  await act(() => drag.props(37).move(tablePoint));
  assert.ok(table.classList.contains('drop-over'));
  await act(() => { assert.ok(drag.props(37).end(tablePoint, home)); });
  assert.deepEqual(sent.at(-1), { type: 'play', card: 37, target: null });
});

test('BANG first-person equipment hover follows the nearest face within one DOM target', async t => {
  const { projectedFaces } = await vite.ssrLoadModule('/src/games/bang/firstPerson/projection.ts');
  const { container, root, settle } = await host(t);
  await act(async () => root.render(createElement(GameBoard, {
    game: demoGame, room: demoRoom,
    firstPersonScene: (_enabled, targets) => createElement('div', { className: 'first-person-targets' }, targets),
  })));
  await settle();
  const barrel = container.querySelector<HTMLElement>('.projected-equipment[data-card-id="63"]')!;
  const schofield = container.querySelector<HTMLElement>('.projected-equipment[data-card-id="74"]')!;
  for (const [node, depths] of [[barrel, [.2, .8, .8, .2]], [schofield, [.45, .45, .45, .45]]] as const) {
    node.removeAttribute('data-offscreen');
    t.mock.method(node, 'getBoundingClientRect', () => ({ left: 50, top: 100, width: 100, height: 70, right: 150, bottom: 170 }));
    projectedFaces.set(node, [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
      .map((point, index) => ({ ...point, z: depths[index] }))]);
  }
  const move = async (type: string, clientX: number) => {
    await act(() => { schofield.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY: 135 })); });
    await settle();
  };
  await move('pointerover', 75);
  assert.equal(container.querySelector<HTMLElement>('[data-scene-hover]')?.dataset.cardId, '63');
  assert.equal(document.querySelector('[role="tooltip"] strong')?.textContent, 'Barrel');
  await move('pointermove', 125);
  assert.equal(container.querySelector<HTMLElement>('[data-scene-hover]')?.dataset.cardId, '74');
  assert.equal(document.querySelector('[role="tooltip"] strong')?.textContent, 'Schofield');
  await move('pointerout', 160);
  assert.equal(container.querySelector('[data-scene-hover]'), null);
  assert.equal(document.querySelector('[role="tooltip"] strong')?.textContent, undefined);
});

test('BANG spectator countdown uses receipt time, warns at ten and follows new game frames', async t => {
  const { container, root, settle } = await host(t);
  const room = { ...demoRoom, you: 'spectator' };
  const source = demoGame.view;
  const table = source.perspective === 'player' ? source.view.table : source.view;
  const view = { perspective: 'spectator', view: table } as const;
  const initial = receiveGameState(initialGameState, {
    v: PROTOCOL_VERSION, type: 'joined', voice_enabled: false, room_code: room.code, token: 'test', room,
    game: { seq: 17, seats: demoGame.seats, view: { game: 'bang', payload: view }, clock_ms: 12_000 },
  });
  let receive!: (message: ServerMessage) => void;
  function Harness() {
    const [sync, setSync] = useState(initial);
    const consume = useCallback((through: number) => setSync(current => consumeFrames(current, through)), []);
    receive = message => {
      const receivedAt = performance.now();
      setSync(current => receiveGameState(current, message, receivedAt));
    };
    return createElement(ClientBoard, { room, sync, consume, pending: false, disabled: false, requestVersion: 0, actionError: null, actionErrorCode: null, fxEnabled: false, roomMenu: null, sendAction() {}, endGame() {}, leaveRoom() {}, hostSkip() {} });
  }
  const timer = () => container.querySelector('.turn-banner-slot [role="timer"]');
  const warning = () => container.querySelector('.turn-banner-slot .sr-only[aria-live="polite"]')?.textContent;
  const tick = async (ms: number) => act(() => t.mock.timers.tick(ms));
  await tick(1000);
  await act(async () => root.render(createElement(Harness)));
  await settle();
  assert.match(container.querySelector('.turn-banner')!.textContent!, /^Hân đang/);
  assert.equal(timer()?.textContent, '11 giây');
  assert.equal(timer()?.closest('[aria-live]'), null);
  assert.equal(warning(), '');
  await tick(500);
  assert.equal(timer()?.textContent, '10 giây');
  assert.ok(timer()?.classList.contains('is-urgent'));
  assert.equal(warning(), 'Còn 10 giây để hành động.');
  await tick(1000);
  assert.equal(timer()?.textContent, '9 giây');
  assert.equal(warning(), '');
  await tick(9000);
  assert.equal(timer()?.textContent, '0 giây');
  await tick(1000);
  assert.equal(timer()?.textContent, '0 giây');

  const update: Extract<ServerMessage, { type: 'game_update' }> = { v: PROTOCOL_VERSION, type: 'game_update', seq: 18, clock_ms: 30_000, update: { game: 'bang', view, events: [] } };
  await act(() => receive(update));
  await settle();
  assert.equal(timer()?.textContent, '30 giây');
  assert.equal(timer()?.classList.contains('is-urgent'), false);
  await tick(2000);
  assert.equal(timer()?.textContent, '28 giây');
  await act(() => receive({ ...update, seq: 19 }));
  await settle();
  assert.equal(timer()?.textContent, '30 giây');
  await act(() => receive({ ...update, seq: 20, clock_ms: undefined }));
  await settle();
  assert.equal(timer(), null);
  await act(() => receive({ ...update, seq: 21 }));
  await settle();
  assert.equal(timer()?.textContent, '30 giây');
  assert.ok(table.waiting);
  const nextTable = { ...table, waiting: { ...table.waiting, player: 1 } };
  await act(() => receive({ ...update, seq: 22, clock_ms: 15_000, update: { game: 'bang', events: [], view: { ...view, view: nextTable } } }));
  await tick(0);
  assert.deepEqual([
    container.querySelector('.turn-banner')?.textContent,
    timer()?.textContent,
  ], ['Minh đang phản ứng', '15 giây']);
  await act(() => receive({ ...update, type: 'game_over', seq: 23, clock_ms: 0, update: { game: 'bang', events: [], view: { ...view, view: { ...table, waiting: null, winner: 'outlaws' } } } }));
  await settle();
  assert.equal(timer(), null);
  assert.equal(warning(), '');
});

test('BANG member list rotates from the viewer seat, keeping offline members and removing departed ones', async t => {
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth'), height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  t.after(() => { if (width) Object.defineProperty(window, 'innerWidth', width); else Reflect.deleteProperty(window, 'innerWidth'); if (height) Object.defineProperty(window, 'innerHeight', height); else Reflect.deleteProperty(window, 'innerHeight'); });
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  const table = game.view.view.table;
  game.view.view.you = 2;
  const spectator = { id: '6', nickname: 'Mai', role: 'spectator' as const, online: true };
  const room = { ...demoRoom, you: '3', members: [spectator, ...[...demoRoom.members].reverse()] };
  const render = async () => {
    await act(async () => root.render(createElement(GameBoard, { game, room, fxEnabled: false })));
    await settle();
  };
  const playerRows = () => [...container.querySelectorAll('ul[aria-label="Người chơi"] > li')];
  const names = () => playerRows().map(row => row.querySelector('.member-name')?.textContent);

  await render();
  assert.deepEqual(names(), ['Linh', 'Nam', 'An', 'Hân', 'Minh']);
  assert.equal(container.querySelector('ul[aria-label="Khán giả"] .member-name')?.textContent, 'Mai');

  room.members = room.members.filter(member => member.id !== '2');
  await render();
  assert.match(playerRows().find(row => row.querySelector('.member-name')?.textContent === 'An')!.textContent!, /Mất kết nối/);
  assert.deepEqual(names(), ['Linh', 'Nam', 'An', 'Hân']);

  room.you = spectator.id;
  game.view = { perspective: 'spectator', view: table };
  await render();
  assert.deepEqual(names(), ['Hân', 'Linh', 'Nam', 'An']);
});

// Dodge City regular cards: the UI collects the extra discard, target and blind/table choices.
const dodgeCity = (() => {
  const first = 80;
  return async () => {
    const { cardCatalog } = await import('./cardCatalog.ts');
    return (kind: string, nth = 0) => cardCatalog.map((card, index) => ({ card, index })).filter(({ card, index }) => card.kind === kind && index >= first)[nth].index;
  };
})();

async function dodgeBoard(t: TestContext, hand: number[], waiting: DecisionKind, tweak?: (table: import('../../generated/protocol.ts').SpectatorView) => void, firstPerson = false) {
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  const table = game.view.view.table;
  game.view.view.hand = hand;
  table.turn.player = 0;
  table.waiting = { player: 0, pending_id: waiting.type === 'turn' ? null : 70, kind: waiting };
  tweak?.(table);
  const sent: Action[] = [];
  await act(async () => root.render(createElement(GameBoard, { game, room: demoRoom, sendAction: action => sent.push(action),
    firstPersonScene: firstPerson ? (_enabled, targets) => createElement('div', { className: 'first-person-targets' }, targets) : undefined })));
  await settle();
  const click = async (selector: string) => {
    await act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
    await settle();
  };
  const hold = (card: number) => click(`.own-hand .hand-cards [data-card-id="${card}"], .projected-hand-card[data-card-id="${card}"]`);
  const aim = (player: number) => click(`[data-player-id="${player}"] button[aria-label^="Nhắm tới"], button[data-player-id="${player}"][aria-label^="Nhắm tới"]`);
  const blind = (player: number) => click(`[data-seat-choice="${player}"]`);
  const equipment = (player: number, card: number) => click(`[data-player-id="${player}"] .equipment-card[data-card-id="${card}"], .projected-equipment[data-player-id="${player}"][data-card-id="${card}"]`);
  const play = async () => { const panel = [...container.querySelectorAll('.game-controls')].at(-1)!; await act(() => panel.querySelector<HTMLButtonElement>('[data-primary-action="true"]:not(:disabled)')!.click()); await settle(); };
  const playDisabled = () => [...container.querySelectorAll('.game-controls')].at(-1)!.querySelector<HTMLButtonElement>('button.action:not(.secondary)')!.disabled;
  return { container, sent, hold, aim, blind, equipment, play, playDisabled, settle };
}

for (const [kind, target, firstPerson] of [['punch', 1, false], ['springfield', 2, false], ['springfield', 2, true]] as const) test(`BANG ${firstPerson ? '3D' : '2D'} ${kind} needs a target${kind === 'springfield' ? ' and an extra discard' : ''} and sends the right action`, async t => {
  const id = await dodgeCity();
  const { container, sent, hold, aim, play, playDisabled } = await dodgeBoard(t, [id(kind), 1, 26], { type: 'turn' }, undefined, firstPerson);
  await hold(id(kind));
  if (kind === 'springfield') {
    assert.match(container.querySelector('.decision-progress')!.textContent!, /Bỏ 1 lá/);
    await aim(target);
    assert.equal(playDisabled(), true, 'The extra discard is still missing');
    await hold(26);
  } else assert.equal(container.querySelector('[data-discard-choice]'), null, 'Punch costs nothing extra');
  await aim(target);
  await play();
  assert.deepEqual(sent, [kind === 'springfield' ? { type: 'play_with_discard', card: id(kind), discard: 26, target } : { type: 'play', card: id(kind), target }]);
});

test('tequila can target yourself and needs an extra discard', async t => {
  const id = await dodgeCity();
  const tequila = await dodgeBoard(t, [id('tequila'), 1, 26], { type: 'turn' });
  await tequila.hold(id('tequila'));
  await tequila.aim(0);
  await tequila.hold(1);
  await tequila.play();
  assert.deepEqual(tequila.sent, [{ type: 'play_with_discard', card: id('tequila'), discard: 1, target: 0 }]);
});

test('whisky has no target and needs an extra discard', async t => {
  const id = await dodgeCity();
  const whisky = await dodgeBoard(t, [id('whisky'), 1, 26], { type: 'turn' });
  await whisky.hold(id('whisky'));
  assert.equal(whisky.container.querySelector('button[aria-label^="Nhắm tới"]'), null, 'Whisky heals its player and has no target');
  assert.equal(whisky.playDisabled(), true);
  await whisky.hold(26);
  await whisky.play();
  assert.deepEqual(whisky.sent, [{ type: 'play_with_discard', card: id('whisky'), discard: 26, target: null }]);
});

test('a lone Dodge City extra-cost card says it needs another card', async t => {
  const id = await dodgeCity();
  const { container, hold, playDisabled } = await dodgeBoard(t, [id('whisky')], { type: 'turn' });
  await hold(id('whisky'));
  assert.match([...container.querySelectorAll('.game-controls')].at(-1)!.textContent!, /Cần thêm một lá khác/);
  assert.equal(playDisabled(), true);
});

test('rag time takes a blind hand card from another player', async t => {
  const id = await dodgeCity();
  const hand = await dodgeBoard(t, [id('rag_time'), 1], { type: 'turn' });
  await hand.hold(id('rag_time'));
  await hand.aim(1);
  await hand.hold(1);
  assert.equal(hand.playDisabled(), true, 'The taken card is still missing');
  await hand.blind(1);
  await hand.play();
  assert.deepEqual(hand.sent, [{ type: 'affect_with_discard', card: id('rag_time'), discard: 1, target: 1, selection: 'hand' }]);
});

test('rag time takes a table card, including from yourself', async t => {
  const id = await dodgeCity();
  const table = await dodgeBoard(t, [id('rag_time'), 1], { type: 'turn' });
  await table.hold(id('rag_time'));
  await table.aim(0);
  await table.hold(1);
  await table.equipment(0, 78);
  await table.play();
  assert.deepEqual(table.sent, [{ type: 'affect_with_discard', card: id('rag_time'), discard: 1, target: 0, selection: { in_play: 78 } }]);
});

for (const firstPerson of [false, true]) test(`BANG ${firstPerson ? '3D' : '2D'} Brawl opens each player's choices from progress and syncs the seat`, async t => {
  const id = await dodgeCity();
  const { container, sent, hold, equipment, play, playDisabled, settle } = await dodgeBoard(t, [id('brawl'), 1], { type: 'turn' }, table => { table.players[2].hand_count = 0; table.players[2].in_play = []; }, firstPerson);
  const step = (player: number) => container.querySelector<HTMLButtonElement>(`[data-decision-step="seat-${player}"]`)!;
  const quick = (player: number) => [...container.querySelectorAll<HTMLButtonElement>(firstPerson
    ? `button[data-quick-seat="${player}"]` : `[data-quick-seat="${player}"] button`)];
  await hold(id('brawl'));
  assert.equal(container.querySelectorAll('[data-decision-step^="seat-"]').length, 2, 'Empty and dead seats have no step');
  await hold(1);
  assert.equal(step(1).getAttribute('aria-expanded'), 'true', 'The first incomplete player opens after paying the cost');
  await act(async () => step(4).click());
  assert.deepEqual(quick(4).flatMap(card => card.dataset.cardId ? [Number(card.dataset.cardId)] : []), [65]);
  assert.equal(quick(1).length, 0);
  await act(async () => step(1).click());
  assert.equal(step(1).getAttribute('aria-current'), 'step');
  assert.deepEqual(quick(1).flatMap(card => card.dataset.cardId ? [Number(card.dataset.cardId)] : []).sort(), [63, 74]);
  const hidden = quick(1).find(card => !card.hasAttribute('data-card-id'))!;
  assert.ok(hidden);
  assert.ok(!hidden.dataset.tip && !hidden.querySelector('.card-face'));
  if (!firstPerson) assert.match(hidden.querySelector('img')!.getAttribute('src')!, /back/i);
  const visible = quick(1).find(card => card.dataset.cardId === '63')!;
  await act(async () => visible.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
  assert.ok(container.querySelector('.card-detail h3'));
  assert.equal(step(1).hasAttribute('data-done'), false);
  await act(async () => container.querySelector<HTMLButtonElement>('.card-detail .detail-close')!.click());
  await settle();
  await act(async () => hidden.click());
  assert.equal(step(1).hasAttribute('data-done'), true);
  assert.equal(step(4).getAttribute('aria-expanded'), 'true', 'The picker advances to the next player');
  assert.equal(container.querySelector('[data-seat-choice="1"]')?.getAttribute('aria-pressed'), 'true');
  assert.equal(playDisabled(), true, 'One player is still missing');
  await act(async () => step(1).click());
  assert.equal(quick(1).find(card => card.getAttribute('aria-pressed') === 'true')?.hasAttribute('data-card-id'), false, 'Reopening preserves the selected card');
  await equipment(4, 65);
  assert.equal(quick(1).length + quick(4).length, 0);
  await play();
  assert.deepEqual(sent, [{ type: 'brawl', card: id('brawl'), discard: 1, picks: [{ target: 1, selection: 'hand' }, { target: 4, selection: { in_play: 65 } }] }]);
});

test('dodge cannot be played on your turn', async t => {
  const id = await dodgeCity();
  const turn = await dodgeBoard(t, [id('dodge')], { type: 'turn' });
  assert.equal(turn.container.querySelector(`.own-hand [data-card-id="${id('dodge')}"]`)!.getAttribute('aria-pressed'), null);
});

test('dodge answers BANG! like Missed', async t => {
  const id = await dodgeCity();
  const response = await dodgeBoard(t, [id('dodge'), 1], { type: 'attack_response', kind: 'bang', remaining: 1, checks_left: 0 });
  await response.hold(id('dodge'));
  assert.match(response.container.querySelector('.game-controls')!.textContent!, /Đỡ bằng Dodge/);
  await response.play();
  assert.deepEqual(response.sent, [{ type: 'respond', pending_id: 70, card: id('dodge') }]);
});

test('calamity janet answers a Duel with dodge as a BANG!', async t => {
  const id = await dodgeCity();
  const duel = await dodgeBoard(t, [id('dodge')], { type: 'duel' }, table => { table.players[0].character = 'calamity_janet'; });
  await duel.hold(id('dodge'));
  await duel.play();
  assert.deepEqual(duel.sent, [{ type: 'respond', pending_id: 70, card: id('dodge') }]);
});

test('binocular and hideout are placed without a target and show their distance chips', async t => {
  const id = await dodgeCity();
  const { container, sent, hold, play } = await dodgeBoard(t, [id('binocular'), id('hideout')], { type: 'turn' }, table => { table.players[0].in_play = [id('binocular'), id('hideout')]; });
  assert.match(container.querySelector('.player-hud')!.textContent!, /Binocular −1/);
  assert.match(container.querySelector('.player-hud')!.textContent!, /Hideout \+1/);
  await hold(id('binocular'));
  await play();
  assert.deepEqual(sent, [{ type: 'play', card: id('binocular'), target: null }]);
});

test('without expansions the board and controls look like the base game', async t => {
  const id = await dodgeCity();
  const { container } = await dodgeBoard(t, [1, 26, 43], { type: 'turn' });
  assert.equal(container.querySelector('[data-discard-choice]'), null);
  assert.ok(!container.querySelector('.bang-board')!.className.includes('seats-8'));
  assert.equal(id('punch') >= 80, true);
});

function eightPlayerGame() {
  const game = structuredClone(demoGame);
  if (game.view.perspective !== 'player') throw Error('Player fixture required');
  const table = game.view.view.table;
  for (let id = 5; id < 8; id++) {
    game.seats.push({ player_id: id, member_id: String(id + 1), nickname: `Khách ${id}` });
    table.players.push({ id, character: 'willy_the_kid', health: 4, max_health: 4, alive: true, hand_count: 3, in_play: [66], weapon_range: 1, role: null });
  }
  table.turn.player = 0; table.waiting = { player: 0, pending_id: null, kind: { type: 'turn' } };
  return game;
}
const eightRoom = { ...demoRoom, max_players: 8, members: Array.from({ length: 8 }, (_, id) => ({ id: String(id + 1), nickname: id < 5 ? ['Hân', 'Minh', 'Linh', 'Bảo', 'Vy'][id] : `Khách ${id}`, role: 'player' as const, online: true })) };

test('an eight-player table places eight distinct seats, with the viewer at the bottom', async t => {
  const { container, root, settle } = await host(t);
  await act(async () => root.render(createElement(GameBoard, { game: eightPlayerGame(), room: eightRoom, sendAction() {} })));
  await settle();
  assert.ok(container.querySelector('.bang-board')!.classList.contains('seats-8'));
  const seats = [...container.querySelectorAll<HTMLElement>('[data-player-id]')];
  assert.equal(seats.length, 8);
  assert.equal(new Set(seats.map(seat => `${seat.style.getPropertyValue('--seat-x')},${seat.style.getPropertyValue('--seat-y')}`)).size, 8);
  assert.match(container.querySelector('.board-heading')!.textContent!, /8 người/);
});

test('the painted desktop scene seats eight with the spectator-facing order and no overlapping actors', async t => {
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth'), height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  t.after(() => { if (width) Object.defineProperty(window, 'innerWidth', width); else Reflect.deleteProperty(window, 'innerWidth'); if (height) Object.defineProperty(window, 'innerHeight', height); else Reflect.deleteProperty(window, 'innerHeight'); });
  const { container, root, settle } = await host(t);
  await act(async () => root.render(createElement(GameBoard, { game: eightPlayerGame(), room: eightRoom, sendAction() {} })));
  await settle();
  const actors = [...container.querySelectorAll<HTMLElement>('.scene-actor')];
  assert.equal(actors.length, 7, 'Every opponent has a painted actor; the viewer is drawn as the hand tray');
  assert.deepEqual(actors.map(actor => actor.dataset.sceneSlot).sort(), ['1', '2', '3', '4', '5', '6', '7']);
  const boxes = actors.map(actor => ({ left: parseFloat(actor.style.left), width: parseFloat(actor.style.width) / 1280 * 100 }));
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    const near = Math.abs(a.left - b.left) < (a.width + b.width) / 2 - 1e-6;
    const sameRow = Math.abs(parseFloat(actors[i].style.top) - parseFloat(actors[boxes.indexOf(b)].style.top)) < 50;
    assert.ok(!(near && sameRow), 'Actors on the same row never overlap horizontally');
  }
});

test('punch offers only distance-1 targets on the table, even with a long gun', async t => {
  const id = await dodgeCity();
  const neutral = (table: import('../../generated/protocol.ts').SpectatorView) => { table.players[0].character = 'bart_cassidy'; table.players[0].in_play = [id('rev_carabine')]; table.players[0].weapon_range = 4; for (const player of table.players.slice(1)) player.in_play = []; };
  const { container, hold, sent, aim, play } = await dodgeBoard(t, [id('punch'), 1], { type: 'turn' }, neutral);
  await hold(id('punch'));
  assert.equal(container.querySelector('[data-player-id="2"] button[aria-label^="Nhắm tới"]'), null, 'Player 2 is two seats away');
  assert.ok(container.querySelector('[data-player-id="1"] button[aria-label^="Nhắm tới"]'));
  await aim(1);
  await play();
  assert.deepEqual(sent, [{ type: 'play', card: id('punch'), target: 1 }]);
});

test('brawl hand-slot confirmation says the card is discarded, not taken', async t => {
  const id = await dodgeCity();
  const { container } = await dodgeBoard(t, [id('brawl')], { type: 'pick_hand_slot', target: 1, kind: 'brawl', count: 3 });
  assert.match(container.querySelector('.game-controls [data-primary-action="true"]')!.textContent!, /Buộc bỏ lá đã chọn/);
});

test('card detail shows the pack picture for a Dodge City card that shares its name with a base card', async t => {
  const id = await dodgeCity();
  const { container, settle } = await dodgeBoard(t, [id('missed')], { type: 'turn' });
  await act(async () => { container.querySelector<HTMLButtonElement>(`.own-hand [data-card-id="${id('missed')}"]`)!.click(); });
  await settle();
  assert.ok(container.querySelector('.card-detail img')?.getAttribute('src')?.includes('03_mancato'));
});

type Table = import('../../generated/protocol.ts').SpectatorView;
const neutralTable = (table: Table) => { table.players[0].character = 'bart_cassidy'; table.players[0].weapon_range = 1; table.players[0].health = 3; for (const player of table.players) player.in_play = []; table.turn.bangs_played = 0; };
const pick = (container: HTMLElement, name: string, label: RegExp) => act(() => [...container.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].find(input => label.test(input.parentElement!.textContent!))!.click());
const lastPanel = (container: HTMLElement) => [...container.querySelectorAll('.game-controls')].at(-1)!;

const openPanel = (container: HTMLElement, label: RegExp) => act(() => [...container.querySelectorAll<HTMLButtonElement>('.game-controls button')].find(button => label.test(button.textContent!))!.click());
const overlay = (container: HTMLElement) => container.querySelector('.decision-overlay')!;

test('green cards and skills open an interactive panel: the quiet overlay (pointer-events none) only holds buttons', async t => {
  const id = await dodgeCity();
  const { container, sent, settle, aim } = await dodgeBoard(t, [1], { type: 'turn' }, table => { neutralTable(table); table.players[0].character = 'chuck_wengam'; table.players[0].in_play = [id('derringer'), id('bible')]; table.players[0].green_ready = [id('derringer')]; });
  // Quiet state: the overlay ignores the mouse except for buttons, so it must hold no radio or checkbox.
  assert.ok(overlay(container).classList.contains('quiet-controls'));
  assert.equal(overlay(container).querySelectorAll('input').length, 0);
  await openPanel(container, /Lá xanh lá \(2\)/); await settle();
  assert.equal(overlay(container).classList.contains('quiet-controls'), false, 'The panel is interactive while a green card is being chosen');
  const text = lastPanel(container).textContent!;
  assert.match(text, /Derringer.*sẵn sàng dùng/);
  assert.match(text, /Bible.*vừa đặt, dùng hiệu ứng từ lượt sau/);
  const bible = [...container.querySelectorAll<HTMLInputElement>('input[name="green-card"]')].find(input => /Bible/.test(input.parentElement!.textContent!))!;
  assert.equal(bible.disabled, true);
  await pick(container, 'green-card', /Derringer/); await settle();
  const activate = () => lastPanel(container).querySelector<HTMLButtonElement>('.green-cards > button')!;
  assert.equal(activate().disabled, true, 'A target is still missing');
  await aim(1);
  assert.equal(activate().getAttribute('data-primary-action'), 'true', 'Enter goes to the selected action, not to End turn');
  assert.equal([...lastPanel(container).querySelectorAll('[data-primary-action="true"]')].some(button => /Kết thúc lượt/.test(button.textContent!)), false);
  await act(() => activate().click());
  assert.deepEqual(sent, [{ type: 'activate_green', card: id('derringer'), target: 1, selection: null }]);
});

test('Chuck Wengam, José Delgado and Doc Holyday act from the skills panel', async t => {
  const id = await dodgeCity();
  const skills = (character: 'chuck_wengam' | 'jose_delgado' | 'doc_holyday', hand: number[], extra?: (table: Table) => void) => dodgeBoard(t, hand, { type: 'turn' }, table => { neutralTable(table); table.players[0].character = character; extra?.(table); });
  const chuck = await skills('chuck_wengam', [1]);
  await openPanel(chuck.container, /Kỹ năng nhân vật/); await chuck.settle();
  await act(() => [...lastPanel(chuck.container).querySelectorAll<HTMLButtonElement>('button')].find(b => /Chuck Wengam/.test(b.textContent!))!.click());
  assert.deepEqual(chuck.sent, [{ type: 'chuck_draw' }]);
});

test('José discards a chosen blue card and the button counts the uses left', async t => {
  const id = await dodgeCity();
  const { container, sent, settle, hold } = await dodgeBoard(t, [id('barrel'), 1], { type: 'turn' }, table => { neutralTable(table); table.players[0].character = 'jose_delgado'; });
  await openPanel(container, /Kỹ năng nhân vật/); await settle();
  await hold(id('barrel'));
  const button = lastPanel(container).querySelector<HTMLButtonElement>('.skills button[data-primary-action="true"]')!;
  assert.match(button.textContent!, /còn 2 lần/);
  await act(() => button.click());
  assert.deepEqual(sent, [{ type: 'jose_delgado', card: id('barrel') }]);
});

for (const firstPerson of [false, true]) test(`BANG ${firstPerson ? '3D' : '2D'} Doc Holyday marks at most two cards and picks a target in range`, async t => {
  const { container, sent, settle, hold, aim } = await dodgeBoard(t, [1, 26, 37], { type: 'turn' }, table => { neutralTable(table); table.players[0].character = 'doc_holyday'; }, firstPerson);
  await openPanel(container, /Kỹ năng nhân vật/); await settle();
  await hold(1);
  assert.match(container.querySelector('[data-decision-step="cost"]')!.textContent!, /1\/2/);
  await hold(26);
  await hold(37);
  assert.equal(container.querySelectorAll('[data-discard-picked]').length, 2);
  assert.equal(lastPanel(container).querySelector<HTMLButtonElement>('.skills > button.action')!.disabled, true);
  await aim(1);
  await act(async () => lastPanel(container).querySelector<HTMLButtonElement>('.skills button[data-primary-action="true"]')!.click());
  await settle();
  assert.deepEqual(sent, [{ type: 'doc_holyday', cards: [1, 26], target: 1 }]);
});

test('a ready green Missed! card answers a BANG! from the response controls', async t => {
  const id = await dodgeCity();
  const { container, sent, settle } = await dodgeBoard(t, [1], { type: 'attack_response', kind: 'bang', remaining: 1, checks_left: 0 }, table => { neutralTable(table); table.players[0].in_play = [id('sombrero')]; table.players[0].green_answers = [id('sombrero')]; });
  await pick(container, 'green-answer', /Sombrero/); await settle();
  assert.match(lastPanel(container).textContent!, /Đỡ bằng Sombrero/);
  await act(() => lastPanel(container).querySelector<HTMLButtonElement>('[data-primary-action="true"]:not(:disabled)')!.click());
  assert.deepEqual(sent, [{ type: 'respond', pending_id: 70, card: id('sombrero') }]);
});

test('Vera chooses a character to copy and Vulture Sam players take from the loot', async t => {
  const id = await dodgeCity();
  const copy = await dodgeBoard(t, [1], { type: 'choose_copy' }, neutralTable);
  await pick(copy.container, 'copy-target', /Lucky Duke/); await copy.settle();
  await act(() => lastPanel(copy.container).querySelector<HTMLButtonElement>('[data-primary-action="true"]:not(:disabled)')!.click());
  assert.deepEqual(copy.sent, [{ type: 'choose_copy', pending_id: 70, target: 2 }]);
});

test('Vulture split lists the face-up loot and a random hand card', async t => {
  const id = await dodgeCity();
  const { container, sent, settle } = await dodgeBoard(t, [1], { type: 'vulture_split', victim: 1, hand_count: 2, table_count: 1 }, table => { neutralTable(table); table.loot_table = [id('barrel')]; });
  assert.match(lastPanel(container).textContent!, /ngẫu nhiên \(2 lá\)/);
  await pick(container, 'vulture-take', /Lá ngửa: Barrel/); await settle();
  await act(() => lastPanel(container).querySelector<HTMLButtonElement>('[data-primary-action="true"]:not(:disabled)')!.click());
  assert.deepEqual(sent, [{ type: 'vulture_take', pending_id: 70, selection: { in_play: id('barrel') } }]);
});

test('Pat Brennan sees both outcomes before confirming: two cards from the deck or one table card', async t => {
  const id = await dodgeCity();
  const { container, sent, settle } = await dodgeBoard(t, [], { type: 'draw_choice' }, table => { neutralTable(table); table.players[0].character = 'pat_brennan'; table.players[2].in_play = [id('barrel')]; });
  assert.match(lastPanel(container).textContent!, /rút 2 lá từ bộ rút, hoặc lấy đúng 1 lá trước mặt/);
  assert.match(lastPanel(container).querySelector('[data-primary-action="true"]')!.textContent!, /Rút 2 lá từ bộ rút/);
  await pick(container, 'draw-source', /Barrel/); await settle();
  assert.match(lastPanel(container).querySelector('[data-primary-action="true"]')!.textContent!, /Lấy 1 lá, không rút thêm/);
  await act(() => lastPanel(container).querySelector<HTMLButtonElement>('[data-primary-action="true"]:not(:disabled)')!.click());
  assert.deepEqual(sent, [{ type: 'choose_draw_source', pending_id: 70, source: { in_play: { player: 2, card: id('barrel') } } }]);
});

test('Escape closes the green-card and skills panels from the first focus and from a chosen control, returning focus to the opener', async t => {
  const id = await dodgeCity();
  const { container, settle } = await dodgeBoard(t, [id('barrel'), 1], { type: 'turn' }, table => { neutralTable(table); table.players[0].character = 'jose_delgado'; table.players[0].in_play = [id('canteen')]; table.players[0].green_ready = [id('canteen')]; });
  const escape = () => act(() => { (document.activeElement ?? container).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  for (const [label, panel, radio] of [[/Lá xanh lá/, 'green', 'green-card'], [/Kỹ năng nhân vật/, 'skills', 'jose-card']] as const) {
    await openPanel(container, label); await settle();
    assert.ok(lastPanel(container).contains(document.activeElement), `${panel}: focus moves into the opened panel without a manual focus`);
    await escape(); await settle();
    assert.ok(overlay(container).classList.contains('quiet-controls'), `${panel}: Escape from the first focus closes it`);
    assert.equal((document.activeElement as HTMLElement | null)?.getAttribute('data-open-panel'), panel, 'Focus returns to the opening button');
    await openPanel(container, label); await settle();
    const input = container.querySelector<HTMLElement>(panel === 'green' ? `input[name="${radio}"]:not(:disabled)` : '[data-discard-choice]')!;
    await act(() => { input.click(); input.focus(); }); await settle();
    assert.equal(document.activeElement, input);
    await escape(); await settle();
    assert.ok(overlay(container).classList.contains('quiet-controls'), `${panel}: Escape from a chosen control closes it`);
    assert.equal((document.activeElement as HTMLElement | null)?.getAttribute('data-open-panel'), panel);
  }
});

test('clicking a ready green card in your own rack opens the panel with it chosen; waiting cards stay inert', async t => {
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth'), height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  t.after(() => { if (width) Object.defineProperty(window, 'innerWidth', width); else Reflect.deleteProperty(window, 'innerWidth'); if (height) Object.defineProperty(window, 'innerHeight', height); else Reflect.deleteProperty(window, 'innerHeight'); });
  const id = await dodgeCity();
  const { container, sent, settle, aim } = await dodgeBoard(t, [id('barrel'), 1], { type: 'turn' }, table => { neutralTable(table); table.players[0].in_play = [id('knife'), id('canteen')]; table.players[0].green_ready = [id('knife')]; });
  const card = (kind: string) => container.querySelector<HTMLButtonElement>(`.own-equipment [data-card-id="${id(kind)}"]`);
  assert.ok(card('knife'), 'The own rack is drawn on the scene stage');
  assert.equal(card('canteen')!.hasAttribute('aria-pressed'), false, 'A card that is still waiting cannot be chosen');
  await act(() => card('knife')!.click()); await settle();
  assert.equal([...container.querySelectorAll('.decision-overlay')].at(-1)!.classList.contains('quiet-controls'), false, 'The panel is open');
  assert.equal(lastPanel(container).querySelector<HTMLInputElement>('input[name="green-card"]:checked')?.parentElement?.textContent?.includes('Knife'), true);
  await aim(1);
  await act(() => lastPanel(container).querySelector<HTMLButtonElement>('.green-cards > button')!.click());
  assert.deepEqual(sent, [{ type: 'activate_green', card: id('knife'), target: 1, selection: null }]);
});

test('Escape after opening the panel from a green card returns focus to that card', async t => {
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth'), height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  t.after(() => { if (width) Object.defineProperty(window, 'innerWidth', width); else Reflect.deleteProperty(window, 'innerWidth'); if (height) Object.defineProperty(window, 'innerHeight', height); else Reflect.deleteProperty(window, 'innerHeight'); });
  const id = await dodgeCity();
  const { container, settle } = await dodgeBoard(t, [id('barrel'), 1], { type: 'turn' }, table => { neutralTable(table); table.players[0].in_play = [id('knife')]; table.players[0].green_ready = [id('knife')]; });
  await act(() => container.querySelector<HTMLButtonElement>(`.own-equipment [data-card-id="${id('knife')}"]`)!.click()); await settle();
  await act(() => { (document.activeElement ?? container).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }); await settle();
  assert.equal((document.activeElement as HTMLElement | null)?.getAttribute('data-card-id'), String(id('knife')));
});

test('Can Can opening a hidden slot says the card is discarded, like Cat Balou and Brawl', async t => {
  const id = await dodgeCity();
  const { container } = await dodgeBoard(t, [id('brawl')], { type: 'pick_hand_slot', target: 1, kind: 'can_can', count: 3 });
  assert.match(container.querySelector('.game-controls [data-primary-action="true"]')!.textContent!, /Buộc bỏ lá đã chọn/);
});

test('Vera copying Janet answers a Duel with Dodge from the real controls', async t => {
  const id = await dodgeCity();
  const janet = await dodgeBoard(t, [id('dodge')], { type: 'duel' }, table => { table.players[0].character = 'vera_custer'; table.players[0].copied = 'calamity_janet'; });
  await janet.hold(id('dodge')); await janet.play();
  assert.deepEqual(janet.sent, [{ type: 'respond', pending_id: 70, card: id('dodge') }]);
});

test('Vera copying Elena answers a BANG! with any hand card from the real controls', async t => {
  const id = await dodgeCity();
  const beer = id('beer');
  const elena = await dodgeBoard(t, [beer], { type: 'attack_response', kind: 'bang', remaining: 1, checks_left: 0 }, table => { table.players[0].character = 'vera_custer'; table.players[0].copied = 'elena_fuente'; });
  await elena.hold(beer); await elena.play();
  assert.deepEqual(elena.sent, [{ type: 'respond', pending_id: 70, card: beer }]);
});

for (const firstPerson of [false, true]) test(`BANG ${firstPerson ? '3D' : '2D'} Elena can switch from Springfield to Missed! when responding`, async t => {
  const id = await dodgeCity();
  const springfield = id('springfield'), missed = 26;
  const { container, sent, hold, play } = await dodgeBoard(t, [springfield, missed], {
    type: 'attack_response', kind: 'bang', remaining: 1, checks_left: 0,
  }, table => {
    table.turn.player = 1;
    table.players[0].character = 'elena_fuente';
  }, firstPerson);
  const hand = firstPerson ? '.projected-hand-card' : '.own-hand .hand-cards .game-card';
  const picked = () => [...container.querySelectorAll(`${hand}.is-picked`)].map(card => card.getAttribute('data-card-id'));
  await hold(springfield);
  assert.deepEqual(picked(), [String(springfield)]);
  await hold(missed);
  await play();
  assert.deepEqual(sent, [{ type: 'respond', pending_id: 70, card: missed }]);
  assert.deepEqual(picked(), [String(missed)]);
  assert.equal(container.querySelector(`${hand}[data-discard-choice]`), null);
});

for (const kind of ['general_store', 'pick_hand_slot', 'keep_cards'] as const) {
  test(`BANG 3D ${kind} uses projected choices and sends the original action`, async t => {
    const { container, root, settle } = await host(t);
    const game = structuredClone(demoGame);
    assert.equal(game.view.perspective, 'player');
    const { table } = game.view.view;
    table.store_slots = kind === 'general_store' ? 4 : 0;
    game.view.view.choices = kind === 'keep_cards' ? [5, 33, 60] : [];
    const decision: DecisionKind = kind === 'pick_hand_slot' ? { type: kind, target: 1, kind: 'panic', count: 4 }
      : kind === 'keep_cards' ? { type: kind, keep: 2 } : { type: kind };
    table.waiting = { player: 0, pending_id: 123, kind: decision };
    const sent: Action[] = [];
    const render = async () => {
      await act(async () => root.render(createElement(GameBoard, {
        game, room: demoRoom, sendAction: action => sent.push(action),
        firstPersonScene: (_enabled, targets) => createElement('div', { className: 'first-person-targets' }, targets),
      })));
      await settle();
    };
    await render();
    const board = container.querySelector('.bang-board')!;
    const projected = () => [...container.querySelectorAll<HTMLButtonElement>('.projected-choice')];
    assert.equal(container.querySelector('.decision-pool,.store-pool'), null);
    assert.equal(projected().length, kind === 'keep_cards' ? 3 : 4);
    if (kind === 'keep_cards') assert.deepEqual(projected().map(button => Number(button.dataset.cardId)), [5, 33, 60]);
    else assert.ok(projected().every(button => !button.hasAttribute('data-card-id') && !button.dataset.tip && !button.querySelector('img,.card-face')));
    const key = (value: string) => act(() => board.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true })));
    await act(() => projected()[1].click());
    assert.equal(projected()[1].getAttribute('aria-pressed'), 'true');
    if (kind === 'keep_cards') await key('1');
    assert.deepEqual(sent, []);
    await key('Enter');
    assert.deepEqual(sent, [kind === 'keep_cards' ? { type: kind, pending_id: 123, cards: [33, 5] } :
      { type: kind === 'general_store' ? 'choose_store_slot' : 'choose_hand_slot', pending_id: 123, slot: 1 }]);
    await key('Escape');
    assert.equal(projected().some(button => button.getAttribute('aria-pressed') === 'true'), false);
    table.waiting.player = 1;
    await render();
    if (kind === 'keep_cards') {
      assert.equal(projected().length, 0);
      assert.ok([...container.querySelectorAll('.game-wait')].some(status => /chọn bài để giữ/.test(status.textContent!)));
    } else assert.ok(projected().length > 0 && projected().every(button => button.disabled && !button.hasAttribute('data-card-id')));
  });
}

test('BANG 3D character details use clicks, dismiss outside clicks and preserve target selection', async t => {
  const { container, root, settle } = await host(t);
  const game = structuredClone(demoGame);
  assert.equal(game.view.perspective, 'player');
  game.view.view.table.turn.player = 0;
  game.view.view.table.waiting = { player: 0, pending_id: null, kind: { type: 'turn' } };
  const sent: Action[] = [];
  await act(async () => root.render(createElement(GameBoard, {
    game, room: demoRoom, sendAction: action => sent.push(action),
    firstPersonScene: (_enabled, targets) => createElement('div', { className: 'first-person-targets' }, targets),
  })));
  await settle();
  const board = container.querySelector('.bang-board')!;
  const standee = container.querySelector<HTMLButtonElement>('.scene-actor[data-player-id="1"]')!;
  const own = container.querySelector<HTMLButtonElement>('button.own-character-tip')!;
  const detail = () => container.querySelector('.card-detail');
  for (const node of [standee, own]) {
    await act(() => node.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    await settle();
    assert.equal(document.querySelector('.game-tooltip'), null);
  }
  await act(async () => standee.click());
  assert.ok(detail());
  await act(() => board.dispatchEvent(new MouseEvent('pointerdown', { button: 2, bubbles: true })));
  assert.ok(detail());
  await act(async () => standee.click());
  await settle();
  assert.equal(detail(), null);
  await act(async () => own.click());
  assert.ok(detail());
  const endTurn = container.querySelector<HTMLButtonElement>('.game-controls [data-primary-action]:not(:disabled)')!;
  const click = new MouseEvent('click', { button: 0, cancelable: true, bubbles: true });
  await act(() => endTurn.dispatchEvent(click));
  await settle();
  assert.ok(click.defaultPrevented);
  assert.equal(detail(), null);
  assert.deepEqual(sent, []);
  await act(async () => standee.click());
  await act(() => board.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await settle();
  assert.equal(detail(), null);
  const bang = container.querySelector<HTMLButtonElement>('.projected-hand-card[data-card-id="1"]')!;
  await act(() => bang.click());
  await act(async () => standee.click());
  assert.equal(standee.getAttribute('aria-pressed'), 'true');
  assert.equal(detail(), null);
});

for (const [kind, firstPerson] of [['general_store', false], ['general_store', true], ['pick_hand_slot', true], ['keep_cards', false], ['keep_cards', true]] as const) {
  test(`BANG ${firstPerson ? '3D' : '2D'} ${kind} drag into hand uses the same action`, async t => {
    const { container, root, settle } = await host(t);
    const game = structuredClone(demoGame);
    assert.equal(game.view.perspective, 'player');
    const view = game.view.view;
    view.table.store_slots = kind === 'general_store' ? 4 : 0;
    view.choices = kind === 'keep_cards' ? [5, 33, 60] : [];
    view.table.waiting = { player: 0, pending_id: 91, kind: kind === 'keep_cards' ? { type: kind, keep: 2 }
      : kind === 'pick_hand_slot' ? { type: kind, target: 1, kind: 'panic', count: 4 } : { type: kind } };
    const sent: Action[] = [];
    await act(async () => root.render(createElement(GameBoard, {
      game, room: demoRoom, sendAction: action => sent.push(action),
      firstPersonScene: firstPerson ? (_enabled, targets) => createElement('div', { className: 'first-person-targets' }, targets) : undefined,
    })));
    await settle();
    const tray = container.querySelector<HTMLElement>('[data-receive-hand]')!;
    tray.getBoundingClientRect = () => new dom.DOMRect(300, 400, 330, 160);
    const cards = [...container.querySelectorAll<HTMLElement>('[data-receivable]')];
    const pointer = (target: EventTarget, type: string, x: number, y: number) => act(async () => { target.dispatchEvent(
      new dom.PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, pointerType: 'mouse', clientX: x, clientY: y }) as unknown as Event,
    ); });
    const drop = async (card: HTMLElement, x: number, y: number) => {
      card.getBoundingClientRect = () => new dom.DOMRect(65, 85, 65, 96);
      await pointer(card, 'pointerdown', 96, 130);
      await pointer(window, 'pointermove', x, y);
      const ghost = document.querySelector<HTMLImageElement>('.receive-drag')!;
      assert.ok(ghost);
      if (kind !== 'keep_cards') {
        assert.equal(card.hasAttribute('data-card-id'), false);
        assert.match(ghost.getAttribute('src')!, /back/i);
      }
      assert.equal(tray.hasAttribute('data-receive-over'), y === 470);
      await pointer(window, 'pointerup', x, y);
    };
    await drop(cards[0], 170, 220);
    assert.deepEqual(sent, []);
    await drop(cards[1], 440, 470);
    if (kind === 'keep_cards') {
      assert.deepEqual(sent, []);
      assert.equal(cards[1].getAttribute('aria-pressed'), 'true');
      await drop(cards[0], 440, 470);
      assert.deepEqual(sent, [{ type: kind, cards: [33, 5], pending_id: 91 }]);
    } else assert.deepEqual(sent, [{ type: kind === 'general_store' ? 'choose_store_slot' : 'choose_hand_slot', slot: 1, pending_id: 91 }]);
  });
}

test('BANG 3D Sid Ketchum marks at most two cards and heals after confirming', async t => {
  const { container, sent, hold, settle } = await dodgeBoard(t, [1, 26, 37], { type: 'turn' }, table => {
    table.players[0].character = 'sid_ketchum';
    table.players[0].health = 2;
  }, true);
  await openPanel(container, /Bỏ 2 lá để hồi máu/); await settle();
  await hold(1);
  assert.match(container.querySelector('.decision-progress')!.textContent!, /1\/2/);
  assert.equal(lastPanel(container).querySelector<HTMLButtonElement>('button[data-primary-action]')!.disabled, true);
  await hold(26); await hold(1); await hold(37); await hold(1);
  assert.equal(container.querySelectorAll('[data-discard-picked]').length, 2);
  assert.match(container.querySelector('.decision-progress')!.textContent!, /Bỏ 2 lá ✓/);
  await act(async () => lastPanel(container).querySelector<HTMLButtonElement>('button[data-primary-action]')!.click());
  await settle();
  assert.deepEqual(sent, [{ type: 'sid_heal', pending_id: null, discard: [26, 37] }]);
});

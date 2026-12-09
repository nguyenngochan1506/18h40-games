import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { act, createElement } from 'react';
import { createServer } from 'vite';
import { PROTOCOL_VERSION } from '../../generated/protocol.ts';
import type { GameAction, GameSettings, RoomView, WerewolfPlayerView } from '../../generated/protocol.ts';
import { initialGameState, receiveGameState } from '../../shared/gameSync.ts';
import { deckBalance, deckError, deckTotal, ROLE_ORDER, ROLES, standardRoleDeck } from './roles.ts';
import { buildCinematicsFromEvents, mergeCinematicQueue } from './cinematic.ts';

const dom = new Window({ url: 'http://localhost/' });
// Drive Motion's JS animation path instead of Happy DOM's incomplete WAAPI implementation.
Reflect.deleteProperty(dom.Element.prototype, 'animate');
const previous = Object.getOwnPropertyDescriptors(globalThis);
const globals = {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  Element: dom.Element,
  Node: dom.Node,
  SVGElement: dom.SVGElement,
  HTMLElement: dom.HTMLElement,
  HTMLDialogElement: dom.HTMLDialogElement,
  KeyboardEvent: dom.KeyboardEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
const { createRoot } = await import('react-dom/client');
const vite = await createServer({ root: fileURLToPath(new URL('../../../', import.meta.url)), configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
const { client } = await vite.ssrLoadModule('/src/games/werewolf/client.ts');

after(async () => {
  await vite.close();
  await dom.happyDOM.close();
  for (const name of Object.keys(globals)) {
    if (previous[name]) Object.defineProperty(globalThis, name, previous[name]);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const SEATS = ['An', 'Bình', 'Chi', 'Dũng', 'Em'].map((nickname, player_id) => ({
  player_id,
  member_id: `m${player_id}`,
  nickname,
}));

const BASE_ROOM: RoomView = {
  code: 'WOLF1',
  game: 'werewolf',
  settings: { game: 'werewolf', payload: { roles: standardRoleDeck(5), reveal_role_on_death: true } },
  phase: 'playing',
  host: 'm0',
  you: 'm0',
  min_players: 5,
  max_players: 16,
  members: SEATS.map(s => ({ id: s.member_id, nickname: s.nickname, role: 'player', online: true })),
};

function makePlayerView(overrides: Partial<WerewolfPlayerView> = {}): WerewolfPlayerView {
  return {
    you: 0,
    your_role: 'seer',
    your_team: 'village',
    is_wolf_pack: false,
    known_wolves: [],
    lover: null,
    cupid_lovers: null,
    seer_history: [],
    sorcerer_history: [],
    wolf_votes: [],
    witch_victim: null,
    witch_heal_available: false,
    witch_poison_available: false,
    alpha_infect_available: false,
    bodyguard_last_protected: null,
    active_night_step: 'seer',
    can_act: true,
    table: {
      players: SEATS.map(s => ({
        id: s.player_id,
        alive: true,
        role: null,
        death_cause: null,
        day_vote: null,
        is_revealed_prince: false,
        is_revealed_mayor: false,
      })),
      phase: { kind: 'night', night: 1 },
      day_number: 1,
      role_counts: standardRoleDeck(5),
      reveal_role_on_death: true,
      winner: null,
      winning_players: [],
      awaited_count: 0,
    },
    ...overrides,
  };
}

test('standardRoleDeck is valid for every player count from 5 to 16', () => {
  for (let n = 5; n <= 16; n++) {
    const deck = standardRoleDeck(n);
    assert.equal(deckTotal(deck), n);
    assert.equal(deckError(deck, n), null);
    assert.ok(Number.isFinite(deckBalance(deck)));
  }
  assert.equal(ROLE_ORDER.length, 16);
  for (const id of ROLE_ORDER) {
    assert.match(ROLES[id].image, /^\/werewolf\/cards\/[a-z_]+\.webp$/);
  }
});

test('Settings renders all 16 role cards, preserves unsaved draft across identical room snapshots, and submits valid WerewolfSettings', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const makeSettings = (): GameSettings => ({
    game: 'werewolf',
    payload: { roles: standardRoleDeck(5), reveal_role_on_death: true },
  });
  const submitted: GameSettings[] = [];
  const render = async (settings: GameSettings) => {
    await act(async () => {
      root.render(createElement(client.Settings, {
        settings,
        players: 5,
        maxPlayers: 16,
        editable: true,
        onChange: (next: GameSettings) => submitted.push(next),
      }));
    });
  };

  await render(makeSettings());
  assert.equal(container.querySelectorAll('.ww-role-option').length, 16);
  assert.equal(container.querySelectorAll('.ww-role-thumb').length, 16);

  // Edit draft (toggle reveal_role_on_death off), then re-render with a fresh identical settings object.
  const toggle = container.querySelector<HTMLInputElement>('.ww-toggle input[type="checkbox"]')!;
  assert.equal(toggle.checked, true);
  await act(() => toggle.click());
  assert.equal(toggle.checked, false);

  await render(makeSettings());
  assert.equal(toggle.checked, false, 'Unsaved draft must survive a new settings object reference with identical content');

  const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await act(() => submit.click());
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].game, 'werewolf');
  assert.equal(submitted[0].payload.reveal_role_on_death, false);
});

test('Board consumes setup frame, displays role card image, selects target and emits action', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const playerView = makePlayerView();
  let sync = receiveGameState(initialGameState, {
    v: PROTOCOL_VERSION,
    type: 'game_started',
    seq: 0,
    seats: SEATS,
    view: { game: 'werewolf', payload: { perspective: 'player', view: playerView } },
  });
  const consumed: number[] = [];
  const actions: GameAction[] = [];
  const leaveRoom = t.mock.fn();

  const renderBoard = async () => {
    await act(async () => {
      root.render(createElement(client.Board, {
        room: BASE_ROOM,
        sync,
        disabled: false,
        pending: false,
        requestVersion: 0,
        actionError: null,
        actionErrorCode: null,
        fxEnabled: false,
        roomMenu: null,
        consume: (id: number) => {
          consumed.push(id);
          sync = { ...sync, frames: sync.frames.filter(f => f.id > id) };
        },
        sendAction: (action: GameAction) => actions.push(action),
        endGame() {},
        hostSkip() {},
        leaveRoom,
      }));
    });
  };

  await renderBoard();
  await renderBoard();
  assert.ok(consumed.length >= 1, 'Board must consume frames');
  const myCardImg = container.querySelector<HTMLImageElement>('.ww-my-panel .ww-card-img');
  assert.ok(myCardImg);
  assert.equal(myCardImg.getAttribute('src'), '/werewolf/cards/seer.webp');

  // Select seat 1 (Bình) and submit seer_inspect.
  const seatButtons = container.querySelectorAll<HTMLButtonElement>('.ww-seat-card');
  assert.equal(seatButtons.length, 5);
  assert.equal(seatButtons[0].disabled, true);
  assert.equal(seatButtons[1].disabled, false);
  await act(() => seatButtons[1].click());
  const inspectBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.includes('Soi danh tính'))!;
  await act(() => inspectBtn.click());
  assert.deepEqual(actions, [{ game: 'werewolf', payload: { type: 'seer_inspect', target: 1 } }]);

  const leaveBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent === 'Rời phòng')!;
  await act(() => leaveBtn.click());
  assert.equal(leaveRoom.mock.callCount(), 1);
});

test('Board preserves selected day-vote target when another player casts a vote', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const dayView = makePlayerView({
    your_role: 'villager',
    active_night_step: null,
    can_act: true,
    table: {
      ...makePlayerView().table,
      phase: { kind: 'day_vote', day: 1 },
      awaited_count: 5,
    },
  });

  let sync = receiveGameState(initialGameState, {
    v: PROTOCOL_VERSION,
    type: 'joined',
    room_code: BASE_ROOM.code,
    token: 't',
    voice_enabled: false,
    room: BASE_ROOM,
    game: {
      seq: 3,
      seats: SEATS,
      view: { game: 'werewolf', payload: { perspective: 'player', view: dayView } },
    },
  });
  const actions: GameAction[] = [];

  const renderBoard = async () => {
    await act(async () => {
      root.render(createElement(client.Board, {
        room: BASE_ROOM,
        sync,
        disabled: false,
        pending: false,
        requestVersion: 0,
        actionError: null,
        actionErrorCode: null,
        fxEnabled: false,
        roomMenu: null,
        consume: (id: number) => {
          sync = { ...sync, frames: sync.frames.filter(f => f.id > id) };
        },
        sendAction: (action: GameAction) => actions.push(action),
        endGame() {},
        hostSkip() {},
        leaveRoom() {},
      }));
    });
  };

  await renderBoard();
  await renderBoard();

  // Local player selects seat 2 (Chi) as lynch target.
  const seatButtons = container.querySelectorAll<HTMLButtonElement>('.ww-seat-card');
  await act(() => seatButtons[2].click());
  assert.ok(seatButtons[2].classList.contains('is-selected'));

  // Another player (seat 1) votes for seat 3 -> seq increments from 3 to 4 in same day_vote phase.
  const updatedView: WerewolfPlayerView = {
    ...dayView,
    table: {
      ...dayView.table,
      awaited_count: 4,
      players: dayView.table.players.map(p =>
        p.id === 1 ? { ...p, day_vote: { kind: 'target', target: 3 } } : p,
      ),
    },
  };
  sync = receiveGameState(sync, {
    v: PROTOCOL_VERSION,
    type: 'game_update',
    seq: 4,
    update: {
      game: 'werewolf',
      events: [{ type: 'day_voted', voter: 1, target: 3, weight: 1 }],
      view: { perspective: 'player', view: updatedView },
    },
  });

  await renderBoard();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  await renderBoard();

  const updatedSeatButtons = container.querySelectorAll<HTMLButtonElement>('.ww-seat-card');
  assert.ok(
    updatedSeatButtons[2].classList.contains('is-selected'),
    'Selected target must not be cleared by another player voting in the same day',
  );
});

test('Board lets eliminated Hunter shoot during hunter_shot and uses modal <dialog> for deck', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const hunterView = makePlayerView({
    you: 0,
    your_role: 'hunter',
    active_night_step: null,
    can_act: true,
    table: {
      ...makePlayerView().table,
      phase: { kind: 'hunter_shot', hunter: 0 },
      awaited_count: 1,
      players: makePlayerView().table.players.map(p =>
        p.id === 0 ? { ...p, alive: false, death_cause: 'werewolf_attack', role: 'hunter' } : p,
      ),
    },
  });

  let sync = receiveGameState(initialGameState, {
    v: PROTOCOL_VERSION,
    type: 'joined',
    room_code: BASE_ROOM.code,
    token: 't',
    voice_enabled: false,
    room: BASE_ROOM,
    game: {
      seq: 2,
      seats: SEATS,
      view: { game: 'werewolf', payload: { perspective: 'player', view: hunterView } },
    },
  });
  const actions: GameAction[] = [];

  const renderBoard = async () => {
    await act(async () => {
      root.render(createElement(client.Board, {
        room: BASE_ROOM,
        sync,
        disabled: false,
        pending: false,
        requestVersion: 0,
        actionError: null,
        actionErrorCode: null,
        fxEnabled: false,
        roomMenu: null,
        consume: (id: number) => {
          sync = { ...sync, frames: sync.frames.filter(f => f.id > id) };
        },
        sendAction: (action: GameAction) => actions.push(action),
        endGame() {},
        hostSkip() {},
        leaveRoom() {},
      }));
    });
  };

  await renderBoard();
  await renderBoard();

  // Deck dialog opens via <dialog>.showModal(), traps Tab, and closes on Escape.
  const deckBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.startsWith('Bộ bài'))!;
  await act(() => deckBtn.click());
  const dialog = container.querySelector<HTMLDialogElement>('dialog.ww-modal');
  assert.ok(dialog, 'Deck modal must render a native <dialog>');
  assert.equal(dialog.open, true);
  const closeBtn = dialog.querySelector<HTMLButtonElement>('button')!;
  assert.equal(document.activeElement, closeBtn);
  await act(() => {
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  });
  assert.equal(document.activeElement, closeBtn, 'Tab must stay trapped inside modal dialog');
  await act(() => {
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(container.querySelector('dialog.ww-modal'), null, 'Escape must close deck dialog');

  // Eliminated Hunter can select a living player and fire hunter_shoot.
  const seatButtons = container.querySelectorAll<HTMLButtonElement>('.ww-seat-card');
  assert.equal(seatButtons[0].disabled, true);
  assert.equal(seatButtons[1].disabled, false);
  await act(() => seatButtons[1].click());
  const shootBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.includes('Bắn mục tiêu'))!;
  assert.equal(shootBtn.disabled, false);
  await act(() => shootBtn.click());
  assert.deepEqual(actions, [{ game: 'werewolf', payload: { type: 'hunter_shoot', target: 1 } }]);
});

test('Board hides secret wolf and lover badges when Úp bài is toggled on', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const wolfView = makePlayerView({
    you: 0,
    your_role: 'alpha_wolf',
    your_team: 'werewolves',
    is_wolf_pack: true,
    known_wolves: [0, 1],
    lover: 2,
    alpha_infect_available: true,
    active_night_step: 'werewolves',
    wolf_votes: [{ wolf: 1, target: 3, infect: false }],
    can_act: true,
  });

  let sync = receiveGameState(initialGameState, {
    v: PROTOCOL_VERSION,
    type: 'game_started',
    seq: 0,
    seats: SEATS,
    view: { game: 'werewolf', payload: { perspective: 'player', view: wolfView } },
  });

  const renderBoard = async () => {
    await act(async () => {
      root.render(createElement(client.Board, {
        room: BASE_ROOM,
        sync,
        disabled: false,
        pending: false,
        requestVersion: 0,
        actionError: null,
        actionErrorCode: null,
        fxEnabled: false,
        roomMenu: null,
        consume: (id: number) => {
          sync = { ...sync, frames: sync.frames.filter(f => f.id > id) };
        },
        sendAction() {},
        endGame() {},
        hostSkip() {},
        leaveRoom() {},
      }));
    });
  };

  await renderBoard();
  await renderBoard();
  assert.ok(container.textContent!.includes('Bầy Sói'));
  assert.ok(container.textContent!.includes('Tình Nhân'));
  assert.ok(container.textContent!.includes('Sói chọn (1)'));

  const hideBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent === 'Úp bài')!;
  await act(() => hideBtn.click());
  assert.equal(container.querySelectorAll('.ww-mini-wolf').length, 0, 'Wolf badges must hide when Úp bài is active');
  assert.equal(container.querySelectorAll('.ww-mini-lover').length, 0, 'Lover badge must hide when Úp bài is active');
  assert.equal(container.querySelector('.ww-secrets'), null, 'Secrets panel must hide when Úp bài is active');
});

test('Board switches campfire backdrop between lit night and extinguished day and uses seated villager sprites', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const nightView = makePlayerView({
    table: {
      ...makePlayerView().table,
      phase: { kind: 'night', night: 1 },
      players: makePlayerView().table.players.map(p => (p.id === 4 ? { ...p, alive: false, death_cause: 'werewolf_attack' } : p)),
    },
  });

  let sync = receiveGameState(initialGameState, {
    v: PROTOCOL_VERSION,
    type: 'game_started',
    seq: 0,
    seats: SEATS,
    view: { game: 'werewolf', payload: { perspective: 'player', view: nightView } },
  });

  const renderBoard = async () => {
    await act(async () => {
      root.render(createElement(client.Board, {
        room: BASE_ROOM,
        sync,
        disabled: false,
        pending: false,
        requestVersion: 0,
        actionError: null,
        actionErrorCode: null,
        fxEnabled: false,
        roomMenu: null,
        consume: (id: number) => {
          sync = { ...sync, frames: sync.frames.filter(f => f.id > id) };
        },
        sendAction() {},
        endGame() {},
        hostSkip() {},
        leaveRoom() {},
      }));
    });
  };

  await renderBoard();
  await renderBoard();

  const boardNight = container.querySelector('.ww-board')!;
  assert.ok(boardNight.classList.contains('ww-theme-night'));
  assert.equal(
    container.querySelector<HTMLImageElement>('.ww-table-backdrop')?.getAttribute('src'),
    '/werewolf/scene/campfire-night.webp',
  );

  const actorImgs = Array.from(container.querySelectorAll<HTMLImageElement>('.ww-seat-actor'));
  assert.equal(actorImgs.length, 5);
  assert.equal(actorImgs[0].getAttribute('src'), '/werewolf/scene/villager-q3back.webp');
  for (let i = 0; i < 4; i++) {
    assert.match(actorImgs[i].getAttribute('src')!, /^\/werewolf\/scene\/villager-(q3back|q3front|side)\.webp$/);
  }
  assert.match(actorImgs[4].getAttribute('src')!, /^\/werewolf\/scene\/villager-ghost-(q3back|q3front|side)\.webp$/);

  // Transition to day phase: campfire switches to extinguished day backdrop and bright day theme.
  const dayView = makePlayerView({
    active_night_step: null,
    table: {
      ...nightView.table,
      phase: { kind: 'day_vote', day: 1 },
    },
  });
  sync = receiveGameState(sync, {
    v: PROTOCOL_VERSION,
    type: 'game_update',
    seq: 1,
    update: {
      game: 'werewolf',
      events: [{ type: 'day_started', day: 1 }],
      view: { perspective: 'player', view: dayView },
    },
  });

  await renderBoard();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  await renderBoard();

  assert.ok(container.querySelector('.ww-board')!.classList.contains('ww-theme-day'));
  assert.equal(
    container.querySelector<HTMLImageElement>('.ww-table-backdrop')?.getAttribute('src'),
    '/werewolf/scene/campfire-day.webp',
  );
});

test('Settings allows host to adjust roles before 5 players join and exposes campfire waitingScene', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const submitted: GameSettings[] = [];
  await act(async () => {
    root.render(createElement(client.Settings, {
      settings: { game: 'werewolf', payload: { roles: standardRoleDeck(5), reveal_role_on_death: true } },
      players: 1,
      maxPlayers: 16,
      editable: true,
      onChange: (next: GameSettings) => submitted.push(next),
    }));
  });

  const fieldset = container.querySelector<HTMLFieldSetElement>('fieldset.ww-role-grid')!;
  assert.equal(fieldset.disabled, false, 'Host must be able to adjust roles even with < 5 players waiting');

  // Swap 1 Villager for 1 Witch while only 1 player is in the room.
  const decVillager = container.querySelector<HTMLButtonElement>('button[aria-label="Giảm Dân Làng"]')!;
  const incWitch = container.querySelector<HTMLButtonElement>('button[aria-label="Tăng Phù Thủy"]')!;
  await act(() => decVillager.click());
  await act(() => incWitch.click());
  const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await act(() => submit.click());
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].game, 'werewolf');
  assert.equal(submitted[0].payload.roles.witch, 1);
  assert.equal(submitted[0].payload.roles.villager, 1);

  assert.ok(client.waitingScene);
  assert.equal(client.waitingScene.backdrop, '/werewolf/scene/campfire-night.webp');
  const seat0 = client.waitingScene.seat(0, 16, 1);
  assert.equal(seat0.view, 'q3back');
  assert.equal(client.waitingScene.actor(0, seat0.view), '/werewolf/scene/villager-q3back.webp');
});


test('Board mounts roomTools and displays live MemberList and seat voice indicators', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const listeners = new Set<() => void>();
  let snapshot: { mic: 'off' | 'starting' | 'on'; micOn: string[]; speakers: string[] } = {
    mic: 'off',
    micOn: [],
    speakers: [],
  };
  const voice = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => snapshot,
  };

  let sync = receiveGameState(initialGameState, {
    v: PROTOCOL_VERSION,
    type: 'game_started',
    seq: 0,
    seats: SEATS,
    view: { game: 'werewolf', payload: { perspective: 'player', view: makePlayerView() } },
  });

  const renderBoard = async () => {
    await act(async () => {
      root.render(createElement(client.Board, {
        room: BASE_ROOM,
        sync,
        disabled: false,
        pending: false,
        requestVersion: 0,
        actionError: null,
        actionErrorCode: null,
        fxEnabled: false,
        roomMenu: null,
        roomTools: createElement('button', { type: 'button', 'data-test-voice-tool': 'true' }, 'Thoại'),
        voice,
        consume: (id: number) => {
          sync = { ...sync, frames: sync.frames.filter(f => f.id > id) };
        },
        sendAction() {},
        endGame() {},
        hostSkip() {},
        leaveRoom() {},
      }));
    });
  };

  await renderBoard();
  await renderBoard();

  assert.ok(container.querySelector('.ww-topbar-actions [data-test-voice-tool="true"]'));
  assert.equal(container.querySelectorAll('.ww-members .member-row').length, 5);
  assert.equal(container.querySelectorAll('.ww-members [data-speaking]').length, 0);
  assert.equal(container.querySelectorAll('.ww-seat-card.is-speaking').length, 0);

  await act(() => {
    snapshot = { mic: 'on', micOn: ['m1'], speakers: ['m1'] };
    for (const listener of listeners) listener();
  });

  assert.equal(container.querySelectorAll('.ww-members .member-mic[data-on]').length, 2);
  assert.equal(container.querySelectorAll('.ww-members [data-speaking]').length, 1);
  assert.equal(container.querySelectorAll('.ww-seat-card.is-speaking').length, 1);
  assert.equal(container.querySelectorAll('.ww-seat-slot.is-speaking').length, 1);
  assert.equal(container.querySelectorAll('.ww-seat-mic').length, 2);

  // Thu gọn và mở lại danh sách thành viên.
  const toggle = container.querySelector<HTMLButtonElement>('.ww-members-toggle')!;
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  await act(() => toggle.click());
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(container.querySelectorAll('.ww-members .member-row').length, 0);
  assert.ok(container.querySelector('.ww-board.ww-members-collapsed'));
  await act(() => toggle.click());
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(container.querySelectorAll('.ww-members .member-row').length, 5);
});

test('Board displays death animation/callout, day-vote waiting status, and hunter turn highlight', async t => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });

  const dayView = makePlayerView({
    your_role: 'villager',
    active_night_step: null,
    can_act: true,
    table: {
      ...makePlayerView().table,
      phase: { kind: 'day_vote', day: 1 },
      awaited_count: 5,
    },
  });

  let sync = receiveGameState(initialGameState, {
    v: PROTOCOL_VERSION,
    type: 'game_started',
    seq: 0,
    seats: SEATS,
    view: { game: 'werewolf', payload: { perspective: 'player', view: dayView } },
  });

  const renderBoard = async () => {
    await act(async () => {
      root.render(createElement(client.Board, {
        room: BASE_ROOM,
        sync,
        disabled: false,
        pending: false,
        requestVersion: 0,
        actionError: null,
        actionErrorCode: null,
        fxEnabled: true,
        roomMenu: null,
        consume: (id: number) => {
          sync = { ...sync, frames: sync.frames.filter(f => f.id > id) };
        },
        sendAction() {},
        endGame() {},
        hostSkip() {},
        leaveRoom() {},
      }));
    });
  };

  await renderBoard();
  await renderBoard();

  // Tất cả 5 ghế đang sống ở pha day_vote đều hiển thị trạng thái Chờ bỏ phiếu; ghế của bạn có huy hiệu Lượt của bạn.
  assert.equal(container.querySelectorAll('.ww-mini-waiting').length, 5);
  assert.equal(container.querySelectorAll('.ww-mini-my-turn').length, 1);

  // Ghế 1 bỏ phiếu; ghế 2 chết -> hiển thị animation chết + callout, mất Chờ bỏ phiếu cho ghế 1 và ghế 2.
  const hunterView: WerewolfPlayerView = {
    ...dayView,
    can_act: false,
    table: {
      ...dayView.table,
      phase: { kind: 'hunter_shot', hunter: 3 },
      awaited_count: 1,
      players: dayView.table.players.map(p => {
        if (p.id === 1) return { ...p, day_vote: { kind: 'abstain' } };
        if (p.id === 2) return { ...p, alive: false, death_cause: 'village_lynch' };
        return p;
      }),
    },
  };
  sync = receiveGameState(sync, {
    v: PROTOCOL_VERSION,
    type: 'game_update',
    seq: 1,
    update: {
      game: 'werewolf',
      events: [
        { type: 'day_voted', voter: 1, target: null, weight: 1 },
        { type: 'player_died', player: 2, cause: 'village_lynch', revealed_role: null },
        { type: 'hunter_triggered', hunter: 3 },
      ],
      view: { perspective: 'player', view: hunterView },
    },
  });

  await renderBoard();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

  const deadSeat = container.querySelector('.ww-seat-card[data-seat-id="2"]')!;
  assert.ok(deadSeat.classList.contains('is-just-died'));
  const deadSlot = deadSeat.closest('.ww-seat-slot')!;
  assert.ok(deadSlot.classList.contains('is-just-died'));
  assert.ok(deadSlot.querySelector('.ww-seat-fx-callout')?.textContent?.includes('Bị treo cổ'));

  const hunterSeat = container.querySelector('.ww-seat-card[data-seat-id="3"]')!;
  assert.ok(hunterSeat.classList.contains('is-active-turn'));
  assert.ok(hunterSeat.textContent?.includes('Đang ngắm bắn'));
});

test('cinematic queue orders multi-death dawn, hunter draw, and lets hunter shot interrupt draw', () => {
  const dawnItems = buildCinematicsFromEvents(
    5,
    [
      { type: 'player_died', player: 1, cause: 'werewolf_attack', revealed_role: 'villager' },
      { type: 'player_died', player: 2, cause: 'witch_poison', revealed_role: 'hunter' },
      { type: 'hunter_triggered', hunter: 2 },
    ],
    null,
  );
  assert.equal(dawnItems.length, 3);
  assert.equal(dawnItems[0].kind, 'death');
  assert.equal(dawnItems[0].kind === 'death' && dawnItems[0].cause, 'werewolf_attack');
  assert.equal(dawnItems[1].kind, 'death');
  assert.equal(dawnItems[1].kind === 'death' && dawnItems[1].cause, 'witch_poison');
  assert.equal(dawnItems[2].kind, 'hunter_draw');
  assert.equal(dawnItems[2].kind === 'hunter_draw' && dawnItems[2].hunterId, 2);

  // If Hunter fires while hunter_draw is still queued, hunter_draw is dropped so gunshot plays immediately.
  const shotItems = buildCinematicsFromEvents(
    6,
    [{ type: 'player_died', player: 4, cause: 'hunter_shot', revealed_role: 'werewolf' }],
    2,
  );
  assert.equal(shotItems.length, 1);
  assert.equal(shotItems[0].kind, 'hunter_shoot');
  if (shotItems[0].kind === 'hunter_shoot') {
    assert.equal(shotItems[0].hunterId, 2);
    assert.equal(shotItems[0].targetId, 4);
    assert.equal(shotItems[0].revealedRole, 'werewolf');
  }
  const merged = mergeCinematicQueue([dawnItems[2]], shotItems);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].kind, 'hunter_shoot');
});

test('Board plays center werewolf bite, witch poison, hunter gun draw, and hunter shoot cinematics', async t => {
  const startView = makePlayerView({
    your_role: 'villager',
    active_night_step: null,
    can_act: false,
    table: {
      ...makePlayerView().table,
      phase: { kind: 'night', night: 1 },
    },
  });

  async function mountFresh() {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let sync = receiveGameState(initialGameState, {
      v: PROTOCOL_VERSION,
      type: 'game_started',
      seq: 0,
      seats: SEATS,
      view: { game: 'werewolf', payload: { perspective: 'player', view: startView } },
    });
    const renderBoard = async () => {
      await act(async () => {
        root.render(createElement(client.Board, {
          room: BASE_ROOM,
          sync,
          disabled: false,
          pending: false,
          requestVersion: 0,
          actionError: null,
          actionErrorCode: null,
          fxEnabled: true,
          roomMenu: null,
          consume: (id: number) => {
            sync = { ...sync, frames: sync.frames.filter(f => f.id > id) };
          },
          sendAction() {},
          endGame() {},
          hostSkip() {},
          leaveRoom() {},
        }));
      });
    };
    const pushUpdate = async (
      seq: number,
      events: Parameters<typeof buildCinematicsFromEvents>[1],
      view: WerewolfPlayerView,
    ) => {
      sync = receiveGameState(sync, {
        v: PROTOCOL_VERSION,
        type: 'game_update',
        seq,
        update: {
          game: 'werewolf',
          events: [...events],
          view: { perspective: 'player', view },
        },
      });
      await renderBoard();
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
    };
    await renderBoard();
    await renderBoard();
    return {
      container,
      pushUpdate,
      cleanup: async () => {
        await act(() => root.unmount());
        container.remove();
      },
    };
  }

  // 1) Werewolf bite death brings seat 1 to center with wolf jaws & claw FX.
  const biteBoard = await mountFresh();
  t.after(biteBoard.cleanup);
  await biteBoard.pushUpdate(
    1,
    [{ type: 'player_died', player: 1, cause: 'werewolf_attack', revealed_role: 'villager' }],
    {
      ...startView,
      table: {
        ...startView.table,
        phase: { kind: 'day_vote', day: 1 },
        players: startView.table.players.map(p =>
          p.id === 1 ? { ...p, alive: false, death_cause: 'werewolf_attack', role: 'villager' } : p,
        ),
      },
    },
  );
  const biteStage = biteBoard.container.querySelector('.ww-cin-stage[data-cinematic-kind="death"][data-cinematic-cause="werewolf_attack"]');
  assert.ok(biteStage, 'Center werewolf bite cinematic must mount');
  assert.ok(biteStage.querySelector('.ww-cin-wolf-fx'), 'Wolf jaws and claw FX must render');
  assert.ok(biteStage.textContent?.includes('Bình bị Ma Sói cắn chết'));
  assert.ok(
    biteBoard.container.querySelector('.ww-seat-card[data-seat-id="1"]')?.closest('.ww-seat-slot')?.classList.contains('is-center-spotlight'),
    'Victim seat must be marked as spotlighted while in center',
  );

  // 2) Witch poison death brings seat 2 to center with flying poison flask & shatter FX.
  const poisonBoard = await mountFresh();
  t.after(poisonBoard.cleanup);
  await poisonBoard.pushUpdate(
    1,
    [{ type: 'player_died', player: 2, cause: 'witch_poison', revealed_role: 'seer' }],
    {
      ...startView,
      table: {
        ...startView.table,
        phase: { kind: 'day_vote', day: 2 },
        players: startView.table.players.map(p =>
          p.id === 2 ? { ...p, alive: false, death_cause: 'witch_poison', role: 'seer' } : p,
        ),
      },
    },
  );
  const poisonStage = poisonBoard.container.querySelector('.ww-cin-stage[data-cinematic-kind="death"][data-cinematic-cause="witch_poison"]');
  assert.ok(poisonStage, 'Center witch poison cinematic must mount');
  assert.ok(poisonStage.querySelector('.ww-cin-flask-svg'), 'Flying witch poison flask must render');
  assert.ok(poisonStage.textContent?.includes('Chi trúng độc của Phù Thủy'));

  // 3) Hunter dies & pulls out gun (hunter_draw), then selects seat 4 and shoots (hunter_shoot).
  const hunterBoard = await mountFresh();
  t.after(hunterBoard.cleanup);
  const hunterTriggeredView: WerewolfPlayerView = {
    ...startView,
    table: {
      ...startView.table,
      phase: { kind: 'hunter_shot', hunter: 3 },
      awaited_count: 1,
      players: startView.table.players.map(p =>
        p.id === 3 ? { ...p, alive: false, death_cause: 'werewolf_attack', role: 'hunter' } : p,
      ),
    },
  };
  await hunterBoard.pushUpdate(1, [{ type: 'hunter_triggered', hunter: 3 }], hunterTriggeredView);

  const drawStage = hunterBoard.container.querySelector('.ww-cin-stage[data-cinematic-kind="hunter_draw"]');
  assert.ok(drawStage, 'Hunter gun-draw cinematic must render in center');
  assert.ok(drawStage.querySelector('.ww-cin-gun-draw-wrap'), 'Hunter gun draw SVG must render');
  assert.ok(drawStage.textContent?.includes('Thợ Săn Dũng rút súng'));
  assert.ok(
    hunterBoard.container.querySelector('.ww-seat-card[data-seat-id="3"]')?.closest('.ww-seat-slot')?.querySelector('.ww-seat-hunter-gun'),
    'Hunter seat must show drawn gun while aiming',
  );

  await hunterBoard.pushUpdate(
    2,
    [{ type: 'player_died', player: 4, cause: 'hunter_shot', revealed_role: 'werewolf' }],
    {
      ...hunterTriggeredView,
      table: {
        ...hunterTriggeredView.table,
        phase: { kind: 'day_vote', day: 2 },
        players: hunterTriggeredView.table.players.map(p =>
          p.id === 4 ? { ...p, alive: false, death_cause: 'hunter_shot', role: 'werewolf' } : p,
        ),
      },
    },
  );

  const shootStage = hunterBoard.container.querySelector('.ww-cin-stage[data-cinematic-kind="hunter_shoot"]');
  assert.ok(shootStage, 'Hunter shoot cinematic must replace draw and render in center');
  assert.ok(shootStage.querySelector('.ww-cin-gun-fire-wrap'), 'Firing gun must render');
  assert.ok(shootStage.querySelector('.ww-cin-bullet-slug'), 'Flying bullet must render');
  assert.ok(shootStage.querySelector('.ww-cin-bullet-impact'), 'Bullet impact burst must render');
  assert.ok(shootStage.textContent?.includes('Thợ Săn Dũng bắn hạ Em'));
  assert.ok(shootStage.textContent?.includes('Ma Sói'));
});

import GameScope from './GameScope';
import { Fragment, forwardRef, lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, m, useIsPresent, useDragControls } from 'motion/react';
import { GameMotion, MotionCount, MotionPanel, tableSpring, useTableMotion } from './GameMotion';
import GameDeal from './GameDeal';
import GameTooltip from './GameTooltip';
import { tableShortcut } from './tablePolish';
import { turnBanner } from './turnBanner';
import ActionClock from './ActionClock';
import { DecodedImage } from '../../shared/SaloonScene';
import MemberList from '../../shared/MemberList';
import type { MemberVoice } from '../../shared/MemberList';
import { cardFlight, handPose } from './tableMotion';
import { orderedEquipment, equipmentFan, equipmentLabel, equipmentPose, jailTurnsLabel, ownEquipmentWidth, equipmentStatus } from './equipment';
import type { EquipmentPose } from './equipment';
import type { CSSProperties, PointerEvent, ReactNode, RefObject } from 'react';
import type { Action, CardId, CardKind, CardSelection, PublicPlayer, RoomView, SpectatorView } from '../../generated/protocol';
import type { BangSnapshot as GameSnapshot } from './types.ts';
import { assetUrl, sceneFiles, landscapeScenes, seatActorFile, backFiles, cardFiles, cardArt, characterFiles, roleFiles, fxFiles } from './scene/assetMap';
import { cardFace } from './cardCatalog';
import { cards, characters, roles } from './i18n';
import { selectGameView } from './state';
import { actionMode, greenActive, emptyDraft, isAffect, has, playKind, responseCard, playTargets, chooseStoreSlotAction, chooseHandSlotAction, chooseDrawResultAction, keepCardsAction, keepCount } from './actions';
import type { ActionDraft } from './actions';
import { dragDestination } from './drag/cardDrag';
import { useCardDrag } from './drag/useCardDrag';
import type { CardDrag } from './drag/useCardDrag';
import { useReceiveDrag } from './drag/useReceiveDrag';
import GameControls, { renderGameControls } from './GameControls';
import { drawSourceChoices } from './firstPerson/sceneChoices';
import type { SceneChoice } from './firstPerson/sceneChoices';
import { projectedFaces, projectedTargetAt } from './firstPerson/projection';
import { tableDecision, takesHandSlot } from './tableDecisions';
import { nextChoiceSlot } from './choiceFan';
import GameLog from './GameLog';
import GameFx from './fx/GameFx';
import GameSound, { SoundControls } from './sound/GameSound';
import type { FxBatch } from './fx/fx';
import type { LogEntry } from './log';
import { Icon } from './TableIcons';
import { seatLayout } from './layout';
import { sceneStage, tableCenterY } from './scene/sceneStage';
import { sceneSeatLayout, sceneSeatGeometry } from './scene/sceneSeats';
import type { SeatView } from './scene/assetMap';
import './styles/game.css';
import './scene/cinematic.css';
import './styles/tableMotion.css';
import './drag/cardDrag.css';
import './styles/polish.css';
import './styles/equipment.css';

const StorePool = lazy(() => import('./StorePool'));
const GameResult = lazy(() => import('./GameResult'));

type Inspect = (kind: CardKind, scroll?: boolean, origin?: HTMLButtonElement, card?: CardId) => void;

function Artwork({ file, label, eager = false }: { file: string; label: string; eager?: boolean }) {
  const [missing, setMissing] = useState(false);
  return <span className="game-art">{missing
    ? <span className="game-art-fallback"><small>BANG!</small><strong>{label}</strong></span>
    : <DecodedImage src={assetUrl(file)} alt={label} onError={() => setMissing(true)} loading={eager ? 'eager' : 'lazy'} />}</span>;
}

function CowboyPortrait({ player, view, flip = false }: { player: PublicPlayer; view?: SeatView; flip?: boolean }) {
  const animated = useTableMotion();
  return <span className="actor-portrait" style={{ transform: (view ? flip : player.id % 2) ? 'scaleX(-1)' : undefined }}><AnimatePresence initial={false}>
    <m.span key={player.alive ? 'cowboy' : 'ghost'} className={`cowboy${!player.alive ? ' ghost' : ''}`} data-ui-motion="actor"
      initial={{ opacity: 0 }} animate={{ opacity: player.alive ? 1 : .6 }} exit={{ opacity: 0 }} transition={{ duration: animated ? .2 : .1 }}><DecodedImage src={view ? seatActorFile(player.id, view, !player.alive) : player.alive ? sceneFiles.cowboy : sceneFiles.ghost} onError={(event) => { if (player.alive && event.currentTarget.getAttribute('src') !== sceneFiles.cowboy) event.currentTarget.src = sceneFiles.cowboy; }} /></m.span>
  </AnimatePresence></span>;
}

function RoomMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div id="room-menu" className="room-menu wood-panel ui-popover" popover="auto" onBeforeToggle={event => setOpen(event.newState === 'open')}><AnimatePresence>{open && <MotionPanel key="menu" className="ui-menu-content">{children}</MotionPanel>}</AnimatePresence></div>;
}

type CardProps = { id: CardId; inspect: Inspect; pick?: () => void; picked?: boolean; style?: CSSProperties; handIndex?: number; handCount?: number; dragCard?: CardDrag; discard?: boolean; inactive?: boolean; inspectOnShift?: boolean; receive?: (event: PointerEvent<HTMLButtonElement>) => void; hidden?: boolean; managed?: boolean; projected?: string; equipment?: EquipmentPose; tipStatus?: string; jail?: { remaining: number; label: string } };
const Card = forwardRef<HTMLButtonElement, CardProps>(function Card({ id, inspect, pick, picked = false, style, handIndex, handCount = 0, dragCard, discard, inactive, inspectOnShift, receive, hidden = false, managed = false, projected, equipment, jail, tipStatus }, ref) {
  const animated = useTableMotion();
  const present = useIsPresent();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const dragControls = useDragControls();
  const button = useRef<HTMLButtonElement | null>(null), home = useRef({ x: 0, y: 0, width: 0, height: 0 }), draggedAt = useRef(-Infinity);
  const [returning, setReturning] = useState(false), [dragging, setDragging] = useState(false), [rejected, setRejected] = useState(false);
  useEffect(() => { if (!dragCard) { dragControls.cancel(); setDragging(false); } }, [!!dragCard, dragControls]);
  useEffect(() => { if (dragging && !dragCard?.active) dragControls.stop(); }, [dragging, dragCard?.active, dragControls]);
  const face = cardFace(id);
  if (!face) return <span className="unknown-card">Lá bài chưa xác định</span>;
  const card = cards[face.kind];
  const hand = handIndex !== undefined;
  const straight = hand || equipment?.own;
  const risk = equipment && (face.kind === 'dynamite' || face.kind === 'jail') ? ` equipment-${face.kind}` : '';
  return <m.button ref={node => { button.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node; }} type="button" className={`game-card${projected ? ` projected-target projected-card${hand ? ' projected-hand-card' : ''}` : ''}${equipment ? ' equipment-card' : ''}${risk}${animated ? ' ui-card' : ''}${picked ? ' is-picked' : ''}${dragCard ? ' can-drag' : ''}${dragging ? ' card-dragging' : ''}${returning ? ' card-returning' : ''}${hidden ? ' card-flight-source' : ''}`} style={{ ...style, visibility: hidden ? 'hidden' : undefined, touchAction: dragCard ? 'none' : undefined }} data-card-id={id} data-ui-motion="card" inert={!present} aria-hidden={!present || undefined} aria-pressed={pick ? picked : undefined} aria-label={`${pick ? 'Chọn' : 'Xem'} ${card.name}, ${face.rank}${face.suit}`} data-tip={`card:${face.kind}`} data-tip-status={tipStatus} title={inspectOnShift ? "Giữ Shift và bấm để xem chi tiết" : undefined} aria-description={jail?.label ?? tipStatus}
    data-scene-target={projected} data-scene-shape={projected ? '' : undefined} data-offscreen={projected ? '' : undefined}
    data-discard-choice={discard ? '' : undefined} data-discard-picked={discard && picked ? '' : undefined} data-receivable={receive ? '' : undefined}
    drag={!!dragCard} dragControls={dragControls} dragListener={false} dragMomentum={false} dragSnapToOrigin dragTransition={animated ? { bounceStiffness: 520, bounceDamping: 36 } : { timeConstant: 0, bounceStiffness: 100000, bounceDamping: 1000 }}
    onPointerDown={event => { receive?.(event); if (dragCard && event.button === 0) { home.current = event.currentTarget.getBoundingClientRect(); dragControls.start(event, { distanceThreshold: 6 }); } }}
    onDragStart={() => { setDragging(true); dragCard?.start(home.current); }} onDrag={(_event, info) => dragCard?.move(info.point)} onDragEnd={(event, info) => { draggedAt.current = performance.now(); setDragging(false); setReturning(true); if (!dragCard?.end(event.type === 'pointercancel' ? { x: NaN, y: NaN } : info.point, button.current!.getBoundingClientRect()) && animated) setRejected(true); }}
    onDragTransitionEnd={() => setReturning(false)}
    layout={animated && hand && !dragging && !managed ? 'position' : false} initial={managed || projected ? false : { opacity: animated ? 0 : 1, ...cardFlight(hand, !animated), ...(straight ? { rotate: 0 } : {}) }} animate={{ opacity: 1, x: 0, y: 0, rotate: !projected && !animated && hand ? handPose(handIndex!, handCount, false, false, true).rotate : 0 }} exit={managed ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, x: 0, y: animated ? -32 : 0, rotate: animated && !straight ? 8 : 0 }} transition={animated ? { ...tableSpring, opacity: { duration: .15 } } : { duration: .1 }} whileTap={animated ? { scale: .97 } : undefined}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onClick={(event) => { if (inactive || event.detail > 0 && (dragging || performance.now() - draggedAt.current < 200)) return; if (pick && !(inspectOnShift && event.shiftKey)) pick(); else inspect(face.kind, true, event.currentTarget, id); }}>
    <m.span className="card-visual" data-ui-motion="visual" onAnimationComplete={() => { if (rejected) setRejected(false); }} animate={{ x: animated && rejected ? [0, -4, 4, -2, 0] : 0, ...(equipment ? equipmentPose(equipment, hovered || focused || picked, !animated) : animated ? dragging ? { y: 0, rotate: 0, scale: 1.04 } : hand ? handPose(handIndex!, handCount, picked, hovered || focused, false) : { y: hovered || focused || picked ? -3 : 0, rotate: 0, scale: 1 } : { y: 0, rotate: 0, scale: 1 }) }} transition={rejected ? { duration: .2 } : tableSpring}>
      {handIndex !== undefined && handIndex < 9 && <kbd className="hand-shortcut" aria-hidden="true">{handIndex + 1}</kbd>}{(!projected || dragging || returning) && <Artwork file={cardArt(id, face.kind)} label={card.name} eager />}
      <span className={face.suit === '♥' || face.suit === '♦' ? 'card-face red-suit' : 'card-face'}>{face.rank}{face.suit}</span>
      <span className="card-name">{card.name}</span>
      {jail && <span className="jail-turns" aria-label={jail.label} title={jail.label}>{jail.remaining}</span>}
    </m.span>
    {discard && picked && <span className="discard-choice-mark">Bỏ</span>}
  </m.button>;
});

function waitText(table: SpectatorView, name: (id: number) => string): string {
  if (table.winner) {
    if (table.winner === 'sheriff_and_deputies') return 'Cảnh sát trưởng và Phó cảnh sát thắng';
    return table.winner === 'outlaws' ? 'Tội phạm thắng' : 'Kẻ phản bội thắng';
  }
  const decision = table.waiting;
  if (!decision) return 'Đang cập nhật bàn chơi';
  const who = `Đang chờ ${name(decision.player)}...`;
  switch (decision.kind.type) {
    case 'turn': return `${who} Lượt chơi.`;
    case 'attack_response': return `${who} ${decision.kind.kind === 'indians' ? 'Bỏ 1 BANG! hoặc mất 1 máu' : decision.kind.remaining > 1 ? `Cần thêm ${decision.kind.remaining} lá Missed! nữa` : 'Đỡ bằng Missed!, hoặc chịu đòn'}`;
    case 'duel': return `${who} Duel: bỏ 1 BANG! hoặc mất 1 máu.`;
    case 'dying': return `${who} Dùng Beer để sống, hoặc chấp nhận bị loại.${has(table.players.find((player) => player.id === decision.player)!, 'sid_ketchum') ? ' Hoặc bỏ 2 lá để hồi máu.' : ''}`;
    case 'general_store': return `${who} Chọn 1 lá úp.`;
    case 'pick_hand_slot': return `${who} Chọn một lá úp trên tay ${name(decision.kind.target)}.`;
    case 'check': return `${who} Lật kiểm tra cho ${cards[decision.kind.reason].name}.`;
    case 'draw_choice': return `${who} Chọn nơi rút lá đầu.`;
    case 'keep_cards': return `${who} Chọn ${decision.kind.keep} lá để giữ.`;
    case 'choose_draw_result': return `${who} Chọn 1 lá lật kiểm tra.`;
    case 'vulture_split': return `${who} Chia bài của ${name(decision.kind.victim)}: lấy 1 lá úp trên tay hoặc 1 lá trước mặt.`;
    case 'choose_copy': return `${who} Chọn người chơi để dùng khả năng nhân vật của họ.`;
  }
}

function Bullets({ player, focusable = true }: { player: PublicPlayer; focusable?: boolean }) {
  const animated = useTableMotion();
  return <div className="bullets" role="img" data-tip={`health:${Math.max(0, player.health)}:${player.max_health}`} tabIndex={focusable ? 0 : undefined} data-animation-region={`health-${player.id}`} aria-label={`${player.health} trên ${player.max_health} máu`}>
    <span className="bullet-icons" aria-hidden="true">{Array.from({ length: player.max_health }, (_, i) => <m.i key={i} className={i < player.health ? '' : 'spent'} initial={false} animate={{ opacity: i < player.health ? 1 : .25, scaleY: animated ? i < player.health ? 1 : .55 : 1 }} transition={animated ? tableSpring : { duration: .1 }} style={{ originY: 1 }} data-ui-motion="bullet" />)}</span><span className="life-count"><MotionCount value={Math.max(0, player.health)} />/{player.max_health}</span>
  </div>;
}

function EquipmentRack({ player, nickname, inspect, sceneWidth, depth = 1, own = false, selected, pick, pickable, heading, cardWidth }: {
  player: PublicPlayer; nickname: string; inspect: Inspect; sceneWidth?: number; depth?: number; own?: boolean;
  selected?: CardId | null; pick?: (card: CardId) => void; pickable?: (card: CardId) => boolean; heading?: ReactNode; cardWidth?: number;
}) {
  const width = cardWidth ?? (sceneWidth ? Math.max(44, sceneWidth * .032 * depth) : 44);
  const fan = equipmentFan(player.in_play, width, sceneWidth ? own ? sceneWidth * .34 - 12 : sceneWidth * .12 * depth : 160, sceneWidth ?? 0, own);
  const rackWidth = own && !player.in_play.length ? 180 : fan.width;
  const renderCard = (slot: typeof fan.slots[number], index: number) => {
    const label = jailTurnsLabel(player, slot.card);
    return <Card key={slot.card} id={slot.card} inspect={inspect} equipment={sceneWidth ? slot : { rotate: 0, curve: 0, lift: 0, own }}
      style={sceneWidth ? { left: slot.left, width, zIndex: index + 1 } : undefined}
      tipStatus={equipmentStatus(player, slot.card)} jail={label ? { remaining: player.jail_turns_left!, label } : undefined}
      pick={pick && (!pickable || pickable(slot.card)) ? () => pick(slot.card) : undefined} picked={selected === slot.card} />;
  };
  const contents = <AnimatePresence initial={false} mode="popLayout">{fan.slots.map(renderCard)}</AnimatePresence>;
  if (!sceneWidth) return <div className="in-play" data-animation-region={`equipment-${player.id}`} aria-label={`Bài trước mặt ${nickname}`}>{contents}</div>;
  return <section className={`equipment-rack${own ? ' own-equipment' : ''}${!player.in_play.length ? ' is-empty' : ''}`} style={own ? { '--own-fan-width': `${rackWidth}px` } as CSSProperties : undefined} aria-label={own ? 'Trước mặt bạn' : `Bài trước mặt ${nickname}`}>
    {heading}
    <div className="equipment-fan in-play" data-animation-region={`equipment-${player.id}`} style={{ width: rackWidth, height: fan.height }}>
      {contents}
      {own && !player.in_play.length && <p className="equipment-empty">Chưa có bài trước mặt</p>}
    </div>
    {!own && <span className="equipment-range">{equipmentLabel(player)}</span>}
  </section>;
}

function Seat({ player, nickname, own, turn, waiting, presence, inspect, inspectPlayer, chooseTarget, targetSelected, disabled, scene = false, sceneWidth, depth, pickEquipment, pickable, selectedEquipment, blind, complete, costTarget }: {
  player: PublicPlayer; nickname: string; own: boolean; turn: boolean; waiting: boolean; presence: string; inspect: Inspect; inspectPlayer: (player: PublicPlayer, origin: HTMLButtonElement) => void; chooseTarget?: () => void; targetSelected: boolean; disabled: boolean; scene?: boolean; sceneWidth?: number; depth?: number; pickEquipment?: (card: CardId) => void; selectedEquipment?: CardId | null;
  pickable?: (card: CardId) => boolean; blind?: { picked: boolean; pick: () => void }; complete?: boolean; costTarget?: boolean;
}) {
  const animated = useTableMotion();
  return <article className={`game-seat${!player.alive ? ' eliminated' : ''}${own ? ' own-seat' : ''}${turn ? ' has-turn' : ''}${waiting ? ' is-waiting' : ''}${targetSelected ? ' is-targeted' : ''}`} aria-label={`${nickname}${own ? ', bạn' : ''}${!player.alive ? ', đã bị loại' : ''}${turn ? ', đang có lượt' : ''}${waiting ? ', đang chờ' : ''}`}>
    {!own && !scene && <div className="seat-actor" aria-hidden="true"><CowboyPortrait player={player} /></div>}<AnimatePresence>{(waiting || targetSelected) && (!scene || own) && <m.span key="crosshair" className="crosshair" data-ui-motion="crosshair" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .15 }} />}</AnimatePresence>
    <span className="seat-anchor" data-animation-anchor={!scene || own ? player.id : undefined} aria-hidden="true" />
    <button type="button" data-tip={`character:${player.character}`} data-cost-target={costTarget ? player.id : undefined} className={`seat-person${chooseTarget ? ' seat-target' : ''}`} aria-label={chooseTarget ? `Nhắm tới ${nickname}` : `Xem nhân vật ${nickname}`} aria-pressed={chooseTarget ? targetSelected : undefined} disabled={!!chooseTarget && disabled} onClick={(event) => chooseTarget ? chooseTarget() : inspectPlayer(player, event.currentTarget)}>
      <AnimatePresence>{turn && <m.span className="ui-turn-badge" data-ui-motion="badge" layoutId={animated ? "turn-badge" : undefined} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={tableSpring} aria-hidden="true">✦</m.span>}</AnimatePresence><span className="seat-card-row"><span className="character-tile"><Artwork file={characterFiles[player.character]} label={characters[player.character].name} /></span>
        <span data-tip={`role:${player.role ?? 'hidden'}`} className={`role-tile${player.role ? ' revealed' : ' concealed'}`}><Artwork key={player.role ?? 'hidden'} file={player.role ? roleFiles[player.role] : backFiles.role} label={player.role ? roles[player.role].name : 'Vai chưa lộ'} />{!player.role && <span className="role-question" aria-hidden="true"><Icon name="star" /><b>?</b></span>}{player.role === 'sheriff' && <span className="sheriff-stamp">CẢNH SÁT</span>}</span>
      </span>
      <span className="hand-count" aria-label={`${player.hand_count} lá trên tay`}><i aria-hidden="true" /><MotionCount value={player.hand_count} /></span>
      <span className="name-ribbon" title={`${characters[player.character].name} · ${nickname}`}><strong>{characters[player.character].name}</strong><small>{nickname}{own ? ' (bạn)' : ''}{player.copied ? ` · đang có khả năng ${characters[player.copied].name}` : ''}</small>{complete && <b className="seat-choice-check" aria-label="Đã chọn">✓</b>}</span>
      <Bullets player={player} focusable={false} />
      <span className="seat-presence">{!player.alive ? 'Hồn ma' : turn ? 'Đang có lượt' : presence}</span>
      <span className="range-hint" title={`Tầm vũ khí của ${nickname}`}>Tầm bắn: {player.weapon_range}</span>
    </button>
    {blind && <button type="button" className="seat-hand-choice" data-seat-choice={player.id} aria-label={`Chọn mù bài trên tay ${nickname}`} aria-pressed={blind.picked} onClick={blind.pick}><img src={assetUrl(backFiles.card)} alt="" draggable={false} /></button>}
    <EquipmentRack player={player} nickname={nickname} inspect={inspect} sceneWidth={sceneWidth} depth={depth} pick={pickEquipment} pickable={pickable} selected={selectedEquipment} />
  </article>;
}

function GameBoard({ game, room, disabled = false, sendAction, log = [], fxBatch = null, soundBatch = fxBatch, seenSoundBatch, fxEnabled = true, ambientEnabled = true, viewer = game.view.perspective === 'player' ? game.view.view.you : null, endGame, leaveRoom, roomMenu, roomTools, voice, pending = false, requestVersion = 0, actionError = null, firstPersonScene, cameraSettings, speakingIndicator, sceneCredits, notice }: { game: GameSnapshot; room: RoomView; disabled?: boolean; pending?: boolean; requestVersion?: number; actionError?: string | null; sendAction?: (action: Action) => void; log?: LogEntry[]; fxBatch?: FxBatch | null; soundBatch?: FxBatch | null; seenSoundBatch?: RefObject<number | null>; fxEnabled?: boolean; ambientEnabled?: boolean; viewer?: number | null; endGame?: () => void; leaveRoom?: () => void; roomMenu?: ReactNode; roomTools?: ReactNode; voice?: MemberVoice; firstPersonScene?: (effectsEnabled: boolean, targets: ReactNode, choices: SceneChoice[], seatChecks: ReadonlySet<number>) => ReactNode; cameraSettings?: ReactNode; speakingIndicator?: ReactNode; sceneCredits?: ReactNode; notice?: string }) {
  const { table, you, hand, choices } = selectGameView(game.view);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const firstPerson = !!firstPersonScene;
  const stage = firstPerson ? null : sceneStage(viewport.width, viewport.height);
  const shortcuts = !!stage || firstPerson;
  const sceneRef = useRef<HTMLDivElement>(null);
  const [pileCenter, setPileCenter] = useState<number | null>(null);
  useLayoutEffect(() => {
    const root = sceneRef.current;
    if (!stage || !root) return;
    const racks = [...root.querySelectorAll<HTMLElement>('.seat-position')].filter(node => ['front', 'q3front'].includes(node.dataset.seatView ?? '')).map(node => node.querySelector<HTMLElement>('.equipment-rack')!);
    const tray = root.querySelector<HTMLElement>('.own-hand');
    const front = root.querySelector<HTMLElement>('.seat-position[data-scene-slot="0"] .seat-person');
    const place = () => {
      const top = root.getBoundingClientRect().top;
      const upper = Math.max(0, ...racks.map(node => node.getBoundingClientRect().bottom - top));
      const lower = tray ? tray.getBoundingClientRect().top - top - 44 - stage.width * .03 : front ? front.getBoundingClientRect().top - top : stage.height * .8;
      setPileCenter(tableCenterY(stage.height, upper, lower));
    };
    place();
    const observer = new window.ResizeObserver(place);
    for (const node of [...racks, ...(tray ? [tray] : []), ...(front ? [front] : [])]) observer.observe(node);
    return () => observer.disconnect();
  }, [stage?.width, stage?.height, table.players, you]);
  const [selected, setSelected] = useState<CardKind | null>(null);
  // The physical card behind the detail panel, so pack cards show the pack's picture.
  const [selectedCard, setSelectedCard] = useState<CardId | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<number | null>(null);
  const [effectsEnabled, setEffectsEnabled] = useState(true);
  const [journalOpen, setJournalOpen] = useState(false);
  const journalTip = useId();
  const journalButton = useRef<HTMLButtonElement>(null);
  const journalScroll = useRef({ following: true, top: 0 });
  const inspectedOrigin = useRef<HTMLButtonElement | null>(null);
  const restoringFocus = useRef(false);
  const [editStep, setEditStep] = useState<string | null>(null);
  const [choice, setChoice] = useState<{ seq: number; draft: ActionDraft }>({ seq: game.seq, draft: emptyDraft });
  const draft = choice.seq === game.seq ? choice.draft : emptyDraft;
  const setDraft = (value: ActionDraft) => { setEditStep(null); setChoice({ seq: game.seq, draft: value }); };
  const mode = actionMode(game);
  const locked = disabled || !sendAction || firstPerson && viewer !== you;
  const decision = tableDecision(game, draft, locked);
  const targetMode = !locked && mode === 'turn' && !draft.discarding && !draft.healing && decision.targets.length > 0;
  const targetIds = decision.targets.map(player => player.id);
  const drag = useCardDrag({ root: sceneRef, game, draft, locked, ready: fxEnabled, requestVersion, error: actionError, desktop: shortcuts, projected: firstPerson,
    cost: decision.amount ? { ...decision, targetIds: decision.doc ? targetIds : [] } : undefined,
    setDraft, send: action => sendAction?.(action), clearDetail: () => { setSelected(null); setSelectedPlayer(null); } });
  const receiveDrag = useReceiveDrag(sceneRef, game.seq, locked);
  const costDragging = drag.dragging !== null && decision.amount > 0;
  const dropDestination = drag.dragging === null || costDragging ? null : dragDestination(game, draft, drag.dragging, locked);
  const dropTargets = dropDestination === 'player' && drag.dragging !== null ? playTargets(game, drag.dragging).map(player => player.id) : [];
  const tableDrop = dropDestination === 'table';
  const chooseHand = (id: CardId) => {
    if (locked) return;
    setSelected(null); setSelectedPlayer(null);
    if (decision.amount) { if (decision.canDiscard(id)) setDraft(decision.discard(id, true)); }
    else setDraft({ ...emptyDraft, card: draft.card === id ? null : id });
  };
  const choosePool = (id: CardId) => {
    if (locked || draft.healing) return;
    setSelected(null); setSelectedPlayer(null);
    if (mode === 'keep_cards') setDraft({ ...draft, kept: draft.kept.includes(id) ? draft.kept.filter((card) => card !== id) : [...draft.kept, id] });
    else setDraft({ ...draft, card: draft.card === id ? null : id });
  };
  const receivePool = (id: CardId) => {
    if (locked || draft.healing) return;
    if (mode === 'choose_draw_result') {
      const action = chooseDrawResultAction(game, id, locked);
      if (action) sendAction?.(action);
    } else if (mode === 'keep_cards' && !draft.kept.includes(id) && draft.kept.length < keepCount(game)) {
      const kept = [...draft.kept, id];
      setDraft({ ...draft, kept });
      const action = keepCardsAction(game, kept, locked);
      if (action) sendAction?.(action);
    }
  };
  const inspect: Inspect = (kind, _scroll, origin, card) => {
    if (restoringFocus.current || drag.dragging !== null) return;
    setSelected(kind); setSelectedCard(card ?? null); setSelectedPlayer(null);
    if (origin) inspectedOrigin.current = origin;
  };
  const closeDetail = useCallback(() => {
    restoringFocus.current = true;
    setSelected(null); setSelectedPlayer(null);
    inspectedOrigin.current?.focus({ preventScroll: true });
    restoringFocus.current = false;
  }, []);
  useEffect(() => {
    if (!firstPerson || (!selected && selectedPlayer === null)) return;
    const outside = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest('.card-detail')) return;
      if (event.target.closest('button[data-scene-target]:not(:disabled),button.own-character-tip')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === 'click') closeDetail();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('click', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('click', outside, true);
    };
  }, [firstPerson, selected, selectedPlayer, closeDetail]);
  const toggleJournal = () => { setJournalOpen(!journalOpen); if (journalOpen) journalButton.current?.focus({ preventScroll: true }); };
  const own = table.players.find((player) => player.id === viewer);
  const inspectingPlayer = table.players.find((player) => player.id === selectedPlayer);
  const viewerIndex = table.players.findIndex((player) => player.id === viewer);
  const positions = seatLayout(table.players.length, viewerIndex < 0 ? null : viewerIndex);
  const paintedSeats = stage ? sceneSeatLayout(table.players.length, viewerIndex < 0 ? null : viewerIndex) : null;
  const firstSeat = Math.max(0, game.seats.findIndex(seat => seat.player_id === viewer));
  const seatedMembers = stage ? [...game.seats.slice(firstSeat), ...game.seats.slice(0, firstSeat)].flatMap(seat => {
    const member = room.members.find(member => member.id === seat.member_id);
    if (!member) return [];
    const player = table.players.find(player => player.id === seat.player_id);
    return [{
      id: member.id, nickname: member.nickname, online: member.online,
      avatar: player && seatActorFile(player.id, 'front', false), eliminated: player?.alive === false,
    }];
  }) : [];
  const turnMember = table.winner ? undefined : game.seats.find(seat => seat.player_id === table.turn.player)?.member_id;
  const inspectPlayer = (player: PublicPlayer, origin: HTMLButtonElement) => {
    if (firstPerson && selectedPlayer === player.id) { closeDetail(); return; }
    setSelected(null); setSelectedPlayer(player.id); inspectedOrigin.current = origin;
  };
  const choosePlayer = (id: number) => { setDraft(decision.pickTarget(id)); setSelected(null); if (firstPerson) setSelectedPlayer(null); };
  const guns = own?.in_play.map(cardFace).filter((face) => face && ['volcanic', 'schofield', 'remington', 'rev_carabine', 'winchester'].includes(face.kind));
  const distanceEffects = own ? [own.in_play.some((id) => cardFace(id)?.kind === 'mustang') && 'Mustang +1', own.in_play.some((id) => cardFace(id)?.kind === 'scope') && 'Scope −1', own.in_play.some((id) => cardFace(id)?.kind === 'binocular') && 'Binocular −1', own.in_play.some((id) => cardFace(id)?.kind === 'hideout') && 'Hideout +1', has(own, 'paul_regret') && 'Paul Regret +1', has(own, 'rose_doolan') && 'Rose Doolan −1'].filter(Boolean).join(' · ') : '';
  const pickingEquipment = !locked && mode === 'turn' && !draft.healing && !draft.discarding && draft.card !== null && isAffect(game, draft.card);
  const openedFromCard = useRef<CardId | null>(null);
  // Clicking a ready green card in your own rack opens the green panel with that card already selected.
  const openGreen = (card: CardId) => { openedFromCard.current = card; setSelected(null); setSelectedPlayer(null); setDraft({ ...emptyDraft, panel: 'green', green: card }); };
  const canOpenGreen = !locked && mode === 'turn' && !draft.healing && !draft.discarding && !pickingEquipment;
  const ownPickable = (card: CardId) => !!own && decision.seatPicks.get(own.id)?.cards.includes(card) || (canOpenGreen && !!own?.green_ready?.includes(card) && greenActive(cardFace(card)?.kind));
  const ownTargetMode = !!own && targetMode && targetIds.includes(own.id);
  const ownNickname = game.seats.find(seat => seat.player_id === you)?.nickname ?? 'bạn';
  const name = (id: number) => `${game.seats.find((seat) => seat.player_id === id)?.nickname ?? `Ghế ${id + 1}`}${id === you ? ' (bạn)' : ''}`;
  const status = firstPerson && table.waiting?.kind.type === 'keep_cards' && mode !== 'keep_cards'
    ? `Đang chờ ${name(table.waiting.player)} chọn bài để giữ.` : waitText(table, name);
  const waitingKind = table.waiting?.kind;
  const hasPool = !!table.store_slots || waitingKind?.type === 'pick_hand_slot';
  const discardSlotSeat = waitingKind?.type === 'pick_hand_slot' && !takesHandSlot(waitingKind.kind) ? waitingKind.target : undefined;
  const discardSlotIndex = table.players.findIndex(player => player.id === discardSlotSeat);
  const discardSlotPosition = paintedSeats?.[discardSlotIndex] ?? positions[discardSlotIndex];
  const poolStyle = discardSlotPosition ? {
    left: `clamp(min(182px, 50%), ${discardSlotPosition.x}%, max(calc(100% - 182px), 50%))`,
    top: `clamp(114px, calc(${discardSlotPosition.y}% - 50px), calc(100% - 155px))`,
  } : stage && pileCenter !== null && !hasPool ? { top: pileCenter } : undefined;
  const showHand = you !== null && (!firstPerson || viewer === you);
  const handButtons = showHand && hand.map((id, index) => <Card key={id} id={id} inspect={inspect} handIndex={index} handCount={hand.length}
    managed={!!stage && fxEnabled && effectsEnabled} hidden={drag.flight?.card === id} projected={firstPerson ? `hand-${id}` : undefined}
    dragCard={shortcuts && (decision.amount ? decision.canDiscard(id) : dragDestination(game, draft, id, locked)) ? drag.props(id) : undefined} style={{ '--fan-angle': '0deg' } as CSSProperties}
    discard={decision.canDiscard(id) || decision.picked.includes(id) && decision.amount > 0}
    inactive={decision.amount > 0 && !decision.canDiscard(id)}
    picked={decision.amount ? decision.picked.includes(id) || draft.card === id : draft.card === id}
    pick={!locked && (decision.amount ? decision.canDiscard(id) : (mode === 'turn' && playKind(game, id)) || (mode === 'response' && responseCard(game, id))) ? () => chooseHand(id) : undefined} />);
  const pickSeatCard = (player: number, card: CardSelection) => {
    const seat = decision.seatPicks.get(player);
    if (!seat) return;
    setSelected(null); setSelectedPlayer(null); setDraft(seat.pick(card));
  };
  const steps: { key: string; label: string; done: boolean; focus?: string[]; player?: number }[] = [];
  if (decision.amount) steps.push({ key: 'cost', label: `Bỏ ${decision.amount} lá${decision.amount > 1 && decision.picked.length < decision.amount ? ` (${decision.picked.length}/${decision.amount})` : ''}`,
    done: decision.picked.length === decision.amount, focus: ['[data-discard-picked]', '[data-discard-choice]'] });
  if (decision.brawl) for (const [id, seat] of decision.seatPicks) steps.push({ key: `seat-${id}`, label: name(id), done: seat.selected !== null,
    player: id });
  if ((decision.amount && decision.expectsTarget) || decision.affect) steps.push({ key: 'target', label: draft.target === null ? 'Mục tiêu' : name(draft.target),
    done: draft.target !== null && (!decision.affect || draft.selection !== null), player: decision.affect ? draft.target ?? undefined : undefined,
    focus: ['button.scene-actor[aria-pressed], .seat-target, .equipment-heading[aria-pressed]'] });
  const activeStep = editStep ?? steps.find(step => !step.done)?.key;
  const openSeat = steps.find(step => step.key === activeStep)?.player;
  const openPick = openSeat === undefined ? undefined : decision.seatPicks.get(openSeat);
  const quickPicks: SceneChoice[] = [];
  if (openSeat !== undefined && openPick) {
    if (openPick.hand > 0) quickPicks.push({ key: `quick-${openSeat}-hand`, quickSeat: openSeat, card: null, label: `Chọn mù bài trên tay ${name(openSeat)}`,
      caption: 'Tay bài', picked: openPick.selected === 'hand', pick: () => pickSeatCard(openSeat, 'hand') });
    for (const id of orderedEquipment(openPick.cards)) {
      const face = cardFace(id);
      if (face) quickPicks.push({ key: `quick-${openSeat}-${id}`, quickSeat: openSeat, card: id, label: `Chọn ${cards[face.kind].name} trước mặt ${name(openSeat)}`,
        picked: typeof openPick.selected === 'object' && openPick.selected?.in_play === id, pick: () => pickSeatCard(openSeat, { in_play: id }) });
    }
  }
  const progress = steps.length > 0 ? <>
    {!firstPerson && quickPicks.length > 0 && openSeat !== undefined && <div key={openSeat} className="seat-quick-picks" data-quick-seat={openSeat} role="group" aria-label={`Lá có thể chọn của ${name(openSeat)}`}>
      {quickPicks.map(item => item.card === null
        ? <button key={item.key} type="button" className="seat-quick-back" aria-pressed={item.picked} aria-label={item.label} onClick={item.pick}><img src={assetUrl(backFiles.card)} alt="" draggable={false} /></button>
        : <Card key={item.key} id={item.card} inspect={inspect} picked={item.picked} pick={item.pick} inspectOnShift />)}
    </div>}
    <div className="decision-progress" role="group" aria-label="Tiến độ chọn bài">{steps.map(step =>
    <button key={step.key} type="button" data-decision-step={step.key} data-done={step.done || undefined}
      aria-expanded={step.player === undefined ? undefined : openSeat === step.player}
      aria-current={activeStep === step.key ? 'step' : undefined} onClick={() => {
        setEditStep(step.key);
        if (step.player !== undefined) return;
        for (const selector of step.focus ?? []) {
          const control = sceneRef.current?.querySelector<HTMLElement>(selector);
          if (control) { control.focus({ preventScroll: shortcuts }); break; }
        }
      }}>{step.label}{step.done && ' ✓'}</button>)}</div></> : null;
  const controlProps = {
    game, draft, disabled: locked, setDraft, progress, receiveDrag: receiveDrag.start,
    sendAction: (action: Action) => { setSelected(null); setSelectedPlayer(null); sendAction?.(action); },
  };
  const sceneChoices: SceneChoice[] = [];
  const projectedControls = firstPerson && you !== null ? renderGameControls(controlProps, sceneChoices) : null;
  if (firstPerson) {
    const waiting = table.waiting?.kind;
    const blind = (count: number, label: (slot: number) => string) => Array.from({ length: count }, (_, slot) =>
      ({ key: `${waiting?.type ?? 'store'}-${slot}`, card: null, label: label(slot) }));
    if (hasPool) {
      const handPick = waiting?.type === 'pick_hand_slot';
      const canPick = !locked && !draft.healing && mode === (handPick ? 'pick_hand_slot' : 'general_store');
      const picked = handPick ? draft.handSlot : draft.storeSlot;
      sceneChoices.push(...blind(handPick ? waiting.count : table.store_slots, slot => `Lá úp số ${slot + 1}`).map((item, slot) => ({
        ...item, ...(handPick ? { handSlot: slot, atSeat: discardSlotSeat } : { storeSlot: slot }), picked: picked === slot,
        pick: canPick ? () => setDraft({ ...emptyDraft, ...(handPick ? { handSlot: slot } : { storeSlot: slot }) }) : undefined,
        receive: canPick && (!handPick || takesHandSlot(waiting.kind)) ? () => {
          const action = handPick ? chooseHandSlotAction(game, slot, locked) : chooseStoreSlotAction(game, slot, locked);
          if (action) controlProps.sendAction(action);
        } : undefined,
      })));
    }
    if (waiting?.type === 'keep_cards' || waiting?.type === 'choose_draw_result') {
      if (you !== null && viewer === you && table.waiting?.player === you) {
        sceneChoices.push(...choices.flatMap(card => {
          const face = cardFace(card);
          if (!face) return [];
          return [{
            key: `${waiting.type}-${card}`, card, label: `Chọn ${cards[face.kind].name} (${face.rank}${face.suit})`,
            picked: mode === 'keep_cards' ? draft.kept.includes(card) : draft.card === card,
            pick: locked || draft.healing ? undefined : () => choosePool(card),
            receive: locked || draft.healing ? undefined : () => receivePool(card),
          }];
        }));
      } else if (waiting.type === 'choose_draw_result') sceneChoices.push(...blind(2, slot => `Lá úp số ${slot + 1}`));
    }
    if (waiting?.type === 'check' || waiting?.type === 'attack_response' && waiting.checks_left > 0) {
      const checker = table.players.find(player => player.id === table.waiting?.player);
      sceneChoices.push(...blind(checker && has(checker, 'lucky_duke') ? 2 : 1, () => 'Lá úp lật kiểm tra'));
    }
    if (waiting?.type === 'draw_choice' && mode !== 'draw_choice') {
      const actor = table.players.find(player => player.id === table.waiting?.player);
      if (actor) sceneChoices.push(...drawSourceChoices(table, actor, name));
    }
    if (waiting?.type === 'vulture_split' && mode !== 'vulture_split') {
      if (waiting.hand_count) sceneChoices.push(...blind(1, () => 'Lá úp trên tay'));
      sceneChoices.push(...(table.loot_table ?? []).flatMap(card => {
        const face = cardFace(card);
        return face ? [{ key: `loot-${card}`, card, label: cards[face.kind].name }] : [];
      }));
    }
  }
  const seatChecks = new Set([...decision.seatPicks].filter(([, seat]) => seat.selected !== null).map(([id]) => id));
  if (firstPerson) for (const [id, seat] of decision.seatPicks) if (seat.hand > 0) sceneChoices.push({
    key: `seat-hand-${id}`, atSeat: id, card: null, label: `Chọn mù bài trên tay ${name(id)}`,
    picked: seat.selected === 'hand', pick: () => pickSeatCard(id, 'hand'),
  });
  if (firstPerson) sceneChoices.push(...quickPicks);
  const sceneTargets = firstPerson && <>
    <span data-scene-target="table" data-offscreen="" aria-hidden="true" className={`projected-table${tableDrop ? ' drop-ready' : ''}${drag.over === 'table' ? ' drop-over' : ''}`} />
    {decision.amount > 0 && <span data-scene-target="discard-drop" data-cost-discard="" data-offscreen="" aria-hidden="true" className={`projected-table discard-drop${costDragging ? ' drop-ready' : ''}${drag.over === 'discard' ? ' drop-over' : ''}`} />}
    {!hasPool && !quickPicks.length && table.discard_top !== null && <Card key={table.discard_top} id={table.discard_top} inspect={inspect} projected="discard" />}
    {handButtons}
    {sceneChoices.map(choice => {
      const face = choice.card === null ? undefined : cardFace(choice.card);
      return <button key={choice.key} type="button" className={`projected-target projected-choice${choice.picked ? ' is-picked' : ''}`}
        data-scene-target={`choice-${choice.key}`} data-scene-shape="" data-offscreen="" data-decision-choice=""
        data-store-slot={choice.storeSlot} data-hand-slot={choice.handSlot} data-seat-choice={choice.atSeat} data-quick-seat={choice.quickSeat} data-card-id={face ? choice.card : undefined} data-receivable={choice.receive ? '' : undefined}
        data-tip={face ? `card:${face.kind}` : ''} aria-label={choice.label} title={face && choice.quickSeat !== undefined ? "Giữ Shift và bấm để xem chi tiết" : !face && choice.storeSlot === undefined && choice.handSlot === undefined ? choice.label : undefined}
        aria-pressed={choice.pick ? !!choice.picked : undefined} disabled={!choice.pick || drag.dragging !== null}
        onPointerDown={event => {
          if (!choice.receive) return;
          const layer = event.currentTarget.parentElement;
          if (layer && projectedFaces.has(event.currentTarget) && projectedTargetAt(layer, { x: event.clientX, y: event.clientY }) !== event.currentTarget) return;
          receiveDrag.start(event, face && choice.card !== null ? cardArt(choice.card, face.kind) : backFiles.card, choice.receive);
        }}
        onKeyDown={event => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          const options = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('.projected-choice:not(:disabled)') ?? [])];
          const next = nextChoiceSlot(event.key, options.indexOf(event.currentTarget), options.length);
          if (next !== null) { event.preventDefault(); event.stopPropagation(); options[next].focus({ preventScroll: true }); }
        }}
        onClick={event => {
          if (event.shiftKey && choice.quickSeat !== undefined && face && choice.card !== null) { inspect(face.kind, true, event.currentTarget, choice.card); return; }
          setSelected(null); setSelectedPlayer(null); choice.pick?.();
        }}>
        {face && <span hidden className={`card-face${'♥♦'.includes(face.suit) ? ' red-suit' : ''}`}>{face.rank}{face.suit}</span>}
      </button>;
    })}
    {table.players.map(player => {
      const nickname = game.seats.find(seat => seat.player_id === player.id)?.nickname ?? `Ghế ${player.id + 1}`;
      const eligible = targetIds.includes(player.id);
      const dropReady = dropTargets.includes(player.id);
      const aiming = targetMode && eligible;
      const dimmed = (targetMode && !eligible) || (dropDestination === 'player' && !dropReady);
      const ownSeat = player.id === viewer;
      const seat = decision.seatPicks.get(player.id);
      return <Fragment key={player.id}>
        {(!ownSeat || aiming || dropReady) && <button type="button" data-scene-target={`seat-${player.id}`} data-offscreen=""
          data-player-id={player.id} data-scene-player={player.id} data-scene-shape={ownSeat ? undefined : ""} data-tip="" data-cost-target={decision.doc && eligible ? player.id : undefined}
          className={`projected-target scene-actor${ownSeat ? ' projected-self' : ''}${dimmed ? ' is-dimmed' : ''}${dropReady ? ' drop-ready' : ''}${drag.over === player.id ? ' drop-over' : ''}`}
          aria-pressed={aiming ? draft.target === player.id : undefined} disabled={dimmed || drag.dragging !== null}
          aria-label={aiming ? `Nhắm tới ${nickname} trên ghế` : `Xem nhân vật ${nickname} trên ghế`}
          aria-description={`${characters[player.character].name} · ${Math.max(0, player.health)}/${player.max_health} máu · ${player.hand_count} lá trên tay${player.role ? ` · ${roles[player.role].name}` : ''}`}
          onClick={event => aiming ? choosePlayer(player.id) : inspectPlayer(player, event.currentTarget)} />}
        {orderedEquipment(player.in_play).map(id => {
          const face = cardFace(id);
          if (!face) return null;
          const pick = seat?.cards.includes(id);
          const chosen = typeof seat?.selected === 'object' && seat.selected?.in_play === id;
          const green = ownSeat && canOpenGreen && ownPickable(id);
          return <button key={id} type="button" className="projected-target projected-equipment" data-scene-target={`card-${player.id}-${id}`} data-scene-shape="" data-offscreen=""
            data-player-id={player.id} data-card-id={id} data-tip={`card:${face.kind}`} data-tip-status={equipmentStatus(player, id)}
            aria-description={equipmentStatus(player, id)}
            disabled={targetMode && !pick || drag.dragging !== null}
            aria-pressed={pick ? chosen : undefined}
            aria-label={`${pick ? 'Chọn' : 'Xem'} ${cards[face.kind].name} trước mặt ${nickname}`}
            onClick={event => pick ? pickSeatCard(player.id, { in_play: id }) : green ? openGreen(id) : inspect(face.kind, true, event.currentTarget, id)} />;
        })}
      </Fragment>;
    })}
  </>;
  // Opening the panel moves focus into it; closing returns focus to the button that opened it.
  const openPanel = useRef<ActionDraft['panel']>(null);
  useEffect(() => {
    const previous = openPanel.current;
    openPanel.current = draft.panel;
    if (draft.panel) [...document.querySelectorAll('.bang-board .game-controls')].at(-1)?.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)')?.focus({ preventScroll: true });
    else if (previous) {
      // Prefer the equipment card that opened the panel while it is still on the table, else the generic opener button.
      const card = openedFromCard.current;
      openedFromCard.current = null;
      const target = (card === null ? null : document.querySelector<HTMLElement>(`.bang-board .own-equipment [data-card-id="${card}"], .first-person-board .projected-equipment[data-card-id="${card}"]`)) ?? document.querySelector<HTMLElement>(`.bang-board [data-open-panel="${previous}"]`);
      target?.focus({ preventScroll: true });
    }
  }, [draft.panel]);
  useEffect(() => { if (shortcuts) sceneRef.current?.querySelector<HTMLElement>('[data-scene-title]')?.focus({ preventScroll: true }); }, []);

  const ownJail = own?.in_play.find(id => cardFace(id)?.kind === 'jail');
  const IdentityPortrait = firstPerson ? 'button' : 'span';
  const quietControls = mode === 'turn' && draft.card === null && !draft.discarding && !draft.healing && draft.panel === null;
  const controls = you !== null && <MotionPanel key={`${mode}:${draft.discarding}:${draft.healing}:${mode === 'turn' && draft.card === null}`} className={`decision-overlay${sceneChoices.length ? ' projected-decision-controls' : ''}${quietControls ? ' quiet-controls' : ''}${mode === 'waiting' && !draft.healing ? ' waiting-controls' : ''}`}>
      {!firstPerson && !!choices.length && <section className="decision-pool" aria-label="Bài đang xem riêng"><h3>Bài đang xem riêng</h3><p>Chỉ bạn thấy các lá này. Chạm để chọn rồi xác nhận.</p><div className="hand-cards">{choices.map((id) => <Card key={id} id={id} inspect={inspect} picked={mode === 'keep_cards' ? draft.kept.includes(id) : draft.card === id} pick={!locked && !draft.healing && (mode === 'keep_cards' || mode === 'choose_draw_result') ? () => choosePool(id) : undefined}
        receive={!locked && !draft.healing && (mode === 'keep_cards' || mode === 'choose_draw_result') ? event => {
          const face = cardFace(id);
          if (face) receiveDrag.start(event, cardArt(id, face.kind), () => receivePool(id));
        } : undefined} />)}</div></section>}
      {you !== null && <div className="game-input">{firstPerson ? projectedControls : <GameControls {...controlProps} />}</div>}
    </MotionPanel>;

  return <GameMotion enabled={!!stage}><section className={`bang-board saloon-board seats-${table.players.length}${stage ? ' cinematic ui-motion' : ''}${firstPerson ? ' first-person-board' : ''}${journalOpen ? ' journal-open' : ''}${drag.dragging !== null ? ' is-dragging' : ''}${you === null ? ' spectator-board' : ''}`} tabIndex={-1} aria-label="Bàn chơi BANG!" data-drag-card={drag.dragging ?? undefined} aria-busy={pending} onClickCapture={receiveDrag.suppressClick} onKeyDown={event => {
      const target = event.target as HTMLElement;
      const overlay = !!document.querySelector(':popover-open,dialog[open],[aria-modal="true"]');
      // Escape closes the green-card / skill panel even from its radios and checkboxes.
      if (event.key === 'Escape' && draft.panel !== null && !overlay && !selected && !inspectingPlayer) { event.preventDefault(); setDraft(emptyDraft); return; }
      const shortcut = tableShortcut(event.key, { desktop: shortcuts, editing: target.isContentEditable || !!target.closest('input,textarea,select'), overlay: overlay || (event.key !== 'Escape' && !!(selected || inspectingPlayer)), nativeControl: !!target.closest('button,a,summary,[role="button"]') && !target.closest('.game-card[aria-pressed="true"],.store-slot[aria-pressed="true"],.projected-choice[aria-pressed="true"],.scene-actor[aria-pressed="true"],.seat-target[aria-pressed="true"]'), modified: event.altKey || event.ctrlKey || event.metaKey, repeat: event.repeat, locked: locked || !fxEnabled || !!table.winner, dragging: drag.dragging !== null || receiveDrag.active });
      if (shortcut === 'cancel') {
        event.preventDefault();
        if (selected || inspectingPlayer) closeDetail(); else if (journalOpen) toggleJournal(); else setDraft(emptyDraft);
      } else if (shortcut === 'confirm') {
        const primary = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.game-input [data-primary-action="true"]:not(:disabled)')].find(button => !button.closest('[inert]'));
        event.preventDefault();
        primary?.click();
      } else if (typeof shortcut === 'number') {
        const handSelector = firstPerson ? 'button.projected-hand-card' : '.own-hand .hand-cards button[data-card-id]';
        const selector = quickPicks.length ? firstPerson ? 'button[data-quick-seat]:not(:disabled)' : '[data-quick-seat] button' : decision.amount ? handSelector : firstPerson && sceneChoices.some(choice => choice.pick) ? 'button[data-decision-choice]:not(:disabled)' : mode === 'general_store' ? '.store-pool button[data-store-slot]' : mode === 'pick_hand_slot' ? '.store-pool button[data-hand-slot]' : handSelector;
        const card = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(selector)].filter(button => !button.closest('[inert]'))[shortcut];
        if (card) { event.preventDefault(); card.click(); event.currentTarget.focus({ preventScroll: true }); }
      }
    }}>
    <div ref={sceneRef} className="board-scene" style={stage ? { left: stage.left, top: stage.top, width: stage.width, height: stage.height, '--scene-width': `${stage.width}px`, '--scene-height': `${stage.height}px`, '--scene-left': `${stage.left}px`, '--scene-top': `${stage.top}px` } as CSSProperties : undefined}>
    {!firstPerson && (stage ? <><DecodedImage className="scene-backdrop" src={landscapeScenes[table.players.length as keyof typeof landscapeScenes]} /><div className="scene-light" aria-hidden="true" /></> : <div className="saloon-scene" aria-hidden="true"><img className="saloon-room" src={sceneFiles.background} alt="" decoding="async" /><div className="saloon-vignette" /></div>)}
    {notice && <p className="board-render-notice" role="status">{notice}</p>}
    <header className="board-heading"><p className="game-eyebrow">Phòng {room.code} · {table.players.length} người</p><h2 data-scene-title tabIndex={-1}>BANG!</h2>{you === null && <span className="view-label">Góc nhìn khán giả</span>}</header>
    {firstPersonScene?.(fxEnabled && effectsEnabled, sceneTargets, sceneChoices, seatChecks)}
    {(() => {
      const banner = turnBanner(table, new Map(game.seats.map(seat => [seat.player_id, seat.nickname])), viewer ?? null);
      const deadline = banner ? game.clockDeadline : undefined;
      const timed = deadline !== undefined;
      const turnText = banner && <m.div key={banner.key} className={`turn-banner${banner.own ? ' is-own' : ''}`} data-ui-motion="turn-banner" initial={timed ? false : { opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: .18 }}>{banner.text}</m.div>;
      return <div className={`turn-banner-slot${timed ? ' has-clock' : ''}`}>
        <div className="turn-banner-text" role="status" aria-live="polite">
          {timed ? turnText : <AnimatePresence mode="wait" initial={false}>{turnText}</AnimatePresence>}
        </div>
        <ActionClock deadline={deadline} />
      </div>;
    })()}
    <div className="table-side">
      {own && <aside className="player-hud" aria-label="Thông tin của bạn">{speakingIndicator}<div className="hud-gun"><Icon name="gun" /><span>{guns?.length ? guns.map(gun => cards[gun!.kind].name).join(' + ') : 'Colt .45'}<strong>Tầm bắn: {own.weapon_range}</strong></span></div><div className="hud-health"><span>Máu</span><Bullets player={own} /></div><div className="hud-distance" title={distanceEffects || 'Không có hiệu chỉnh'}><Icon name="horse" /><span>{distanceEffects || 'Không có hiệu chỉnh'}</span></div>{ownJail !== undefined && <p className="hud-jail" role="status" aria-label={jailTurnsLabel(own, ownJail) ?? 'Bị Jail'}>Bị Jail{own.jail_turns_left != null ? ` · ${own.jail_turns_left} lượt` : ''}</p>}</aside>}
      {stage && <div className="table-members" role="region" aria-label="Thành viên trong phòng" tabIndex={0}>
        <MemberList players={seatedMembers} spectators={room.members.filter(member => member.role === 'spectator')}
          host={room.host} you={room.you} turn={turnMember} defaultAvatar={sceneFiles.cowboy} voice={voice} />
      </div>}
    </div>
    <nav className="table-tools" aria-label="Công cụ bàn chơi">{roomTools}<span className="icon-hint"><button type="button" className="round-control" aria-label="Mở nhật ký" aria-describedby={journalTip} aria-expanded={journalOpen} aria-controls="table-journal" ref={journalButton} onClick={toggleJournal}><Icon name="log" /></button><span className="icon-hint-text" id={journalTip} role="tooltip">Mở nhật ký</span></span><button type="button" className="round-control" popoverTarget="room-menu" title="Cài đặt phòng" aria-label="Cài đặt phòng"><Icon name="gear" /></button></nav>
    <RoomMenu><SoundControls />{shortcuts && <section className="shortcut-help" aria-label="Phím tắt"><h3>Phím tắt</h3><p><kbd>1–9</kbd> Chọn hoặc xem lá tương ứng trên tay</p><p><kbd>Enter</kbd> Xác nhận hành động đang sẵn sàng</p><p><kbd>Esc</kbd> Hủy chọn hoặc đóng bảng đang xem</p><p><kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> Chuyển giữa các thao tác</p>{firstPerson && viewer !== null && <><p>Giữ chuột phải và kéo để nhìn quanh · <kbd>←→↑↓</kbd> xoay góc nhìn</p><p>Lăn chuột hoặc dùng <kbd>W</kbd> / <kbd>S</kbd> để tiến lùi · <kbd>A</kbd> / <kbd>D</kbd> trượt ngang</p>{cameraSettings}</>}</section>}{shortcuts && <button type="button" className="action secondary" aria-pressed={effectsEnabled} onClick={() => setEffectsEnabled(!effectsEnabled)}>{effectsEnabled ? 'Tắt hiệu ứng' : 'Bật hiệu ứng'}</button>}{roomMenu ?? <><h3>Phòng {room.code}</h3><a className="action secondary" href="/">Về phòng</a></>}{sceneCredits}</RoomMenu>
    <AnimatePresence initial={false}>{!table.winner && <MotionPanel key={status} className="game-wait" role="status"><span aria-hidden="true">✦</span><p>{status}</p></MotionPanel>}</AnimatePresence>
    <div className="table-stage">
      {!stage && !firstPerson && <img className="wooden-table" src={sceneFiles.table} alt="" aria-hidden="true" decoding="async" />}
      {!firstPerson && <section data-animation-region="table" data-drop-zone="table" style={poolStyle} className={`table-center${hasPool ? ' has-store' : ''}${discardSlotPosition ? ' is-seat-pool' : ''}${table.waiting?.kind.type === 'pick_hand_slot' ? ' has-hand-pick' : ''}${tableDrop ? ' drop-ready' : ''}${drag.over === 'table' ? ' drop-over' : ''}`} aria-label={hasPool ? table.waiting?.kind.type === 'pick_hand_slot' ? "Chọn mù bài trên tay" : "General Store" : "Bộ rút và chồng bỏ"}>{hasPool ? <Suspense fallback={<p>{table.waiting?.kind.type === 'pick_hand_slot' ? `Chọn 1 lá úp · ${table.waiting.kind.count} lá` : `General Store · ${table.store_slots} lá úp`}</p>}><StorePool game={game} batch={fxBatch} draft={draft} locked={locked} desktop={!!stage} setDraft={setDraft} send={controlProps.sendAction} receiveDrag={receiveDrag.start} /></Suspense> : <><span className="map-compass" aria-hidden="true">✥</span><div className="pile-row"><div className="draw-pile" data-animation-region="draw"><Artwork file={backFiles.card} label="Bộ rút" /><strong>Bộ rút</strong><span><MotionCount value={table.draw_count} /> lá</span></div><div className={`discard-pile${costDragging ? ' cost-drop-ready' : ''}${drag.over === 'discard' ? ' cost-drop-over' : ''}`} data-cost-discard="" data-animation-region="discard"><div className="pile-top"><AnimatePresence initial={false} mode="popLayout">{table.discard_top !== null ? <Card key={table.discard_top} id={table.discard_top} inspect={inspect} managed={!!stage && fxEnabled && effectsEnabled} /> : <span key="empty" className="empty-pile">{table.discard_count ? 'Lá đỉnh giữ kín' : 'Chưa có lá bỏ'}</span>}</AnimatePresence></div><strong>Chồng bỏ</strong><span><MotionCount value={table.discard_count} /> lá</span></div></div></>}</section>}
      {!firstPerson && <div className="game-arena">
        {table.players.map((player, i) => {
          const seat = game.seats.find((seat) => seat.player_id === player.id);
          const member = room.members.find((member) => member.id === seat?.member_id);
          const position = positions[i];
          const style = { '--seat-x': `${position.x}%`, '--seat-y': `${position.y}%`, '--portrait-x': `${position.portraitX}%`, '--portrait-y': `${position.portraitY}%`, '--landscape-y': `${position.landscapeY}%`, '--actor-x': `${position.outwardX * 44}px`, '--actor-y': `${position.outwardY * 56}px`, '--lean': `${-position.outwardX * 10}deg`, '--equipment-x': `${position.outwardX > .1 ? -92 : 92}px` } as CSSProperties;
          const painted = paintedSeats?.[i];
          const geometry = painted && stage ? sceneSeatGeometry(painted, stage.height) : null;
          if (painted && stage && geometry) {
            Object.assign(style, { '--scene-card-x': `${painted.x}%`, '--scene-card-y': `${geometry.badgeY}px`, '--gear-offset-x': `${(painted.cardsX - painted.x) * stage.width / 100}px`, '--depth': painted.depth, width: painted.near ? stage.width * .10 : undefined });
          }
          const ownSeat = player.id === viewer;
          const turn = !table.winner && table.turn.player === player.id;
          const waiting = !table.winner && table.waiting?.player === player.id && table.waiting.kind.type !== 'turn';
          const chooseTarget = targetMode && targetIds.includes(player.id) ? () => choosePlayer(player.id) : undefined;
          const nickname = seat?.nickname ?? `Ghế ${player.id + 1}`;
          const pick = decision.seatPicks.get(player.id);
          return <Fragment key={player.id}>
            {stage && painted && !ownSeat && <button type="button" className={`scene-actor${dropTargets.includes(player.id) ? ' drop-ready' : ''}${drag.over === player.id ? ' drop-over' : ''}${turn ? ' has-turn' : ''}${!player.alive ? ' eliminated' : ''}`} data-tip={`character:${player.character}`} aria-pressed={chooseTarget ? draft.target === player.id : undefined} data-scene-player={player.id} data-cost-target={decision.doc && chooseTarget ? player.id : undefined} data-scene-slot={painted.slot} data-seat-view={painted.view} data-seat-flip={painted.flip} data-hand-x={painted.handX} data-hand-y={painted.handY} style={{ '--face-x': `${painted.faceX * 100}%`, '--face-y': `${painted.faceY * 100}%`, left: `${painted.x}%`, top: geometry?.actorY, height: `${painted.actorHeight * 100}%`, width: stage.height * painted.actorHeight * .75 } as CSSProperties} aria-label={chooseTarget ? `Nhắm tới ${nickname} trên ghế` : `Xem nhân vật ${nickname} trên ghế`} disabled={!!chooseTarget && locked} onClick={(event) => chooseTarget ? chooseTarget() : inspectPlayer(player, event.currentTarget)}><CowboyPortrait player={player} view={painted.view} flip={painted.flip} /><span className="actor-anchor" data-animation-anchor={player.id} aria-hidden="true" /><AnimatePresence>{turn && <m.span key="turn" className="ui-turn-glow" data-ui-motion="turn" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .2 }} />}{(waiting || draft.target === player.id) && <m.span key="crosshair" className="crosshair" data-ui-motion="crosshair" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .15 }} />}</AnimatePresence></button>}
            {!(stage && ownSeat && you !== null) && <div className={`seat-position${dropTargets.includes(player.id) ? ' drop-ready' : ''}${drag.over === player.id ? ' drop-over' : ''}`} style={style} data-player-id={player.id} data-scene-slot={painted?.slot} data-seat-view={painted?.view}><Seat player={player} nickname={nickname} own={ownSeat} turn={turn} waiting={waiting} presence={member ? member.online ? 'Đang kết nối' : 'Mất kết nối' : 'Đã rời phòng'} inspect={inspect} inspectPlayer={inspectPlayer} disabled={locked} targetSelected={draft.target === player.id} chooseTarget={chooseTarget} scene={!!stage} sceneWidth={stage?.width} depth={painted?.depth} pickEquipment={pick ? card => pickSeatCard(player.id, { in_play: card }) : undefined} pickable={card => !!pick?.cards.includes(card)}
              selectedEquipment={typeof pick?.selected === 'object' ? pick.selected?.in_play : null}
              complete={seatChecks.has(player.id)} costTarget={decision.doc && !!chooseTarget}
              blind={pick?.hand ? { picked: pick.selected === 'hand', pick: () => pickSeatCard(player.id, 'hand') } : undefined} /></div>}
          </Fragment>;

        })}
      </div>}
    </div>
    {own && <aside className="own-identity wood-panel" aria-label="Vai và nhân vật của bạn"><div className="role-medallion" role="img" aria-label={own.role ? roles[own.role].name : 'Vai chưa lộ'} tabIndex={0} data-tip={`role:${own.role ?? 'hidden'}`}><Icon name="star" /><strong>{own.role ? roles[own.role].name : 'Vai chưa lộ'}</strong></div><div className="identity-copy"><IdentityPortrait className={`own-character-tip${ownJail !== undefined ? ' is-jailed' : ''}`} role={firstPerson ? undefined : 'img'} tabIndex={0}
      type={firstPerson ? 'button' : undefined} data-tip={firstPerson ? undefined : `character:${own.character}`}
      onClick={firstPerson ? event => inspectPlayer(own, event.currentTarget as HTMLButtonElement) : undefined} aria-label={`Kỹ năng ${characters[own.character].name}${own.copied ? `, đang sao chép ${characters[own.copied].name}` : ''}`}><Artwork file={characterFiles[own.character]} label={characters[own.character].name} />{stage && <span className="seat-anchor" data-animation-anchor={own.id} aria-hidden="true" />}{stage && ownJail !== undefined && fxEnabled && effectsEnabled && <img className="own-jail-cage" src={fxFiles.jail} alt="" aria-hidden="true" />}</IdentityPortrait><small>BẠN</small><h3>{characters[own.character].name}</h3>{own.copied && <p className="copied-ability" data-tip={`character:${own.copied}`} tabIndex={0}>Đang có khả năng {characters[own.copied].name}: {characters[own.copied].ability}</p>}{!firstPerson && <Bullets player={own} />}{!own.alive && <span>Hồn ma</span>}</div></aside>}
    {you === null && !own && <p className="spectator-plaque wood-panel">Bạn đang xem ván chơi</p>}
    {showHand && firstPerson && <span className="scene-hand-drop" aria-hidden="true" data-receive-hand="" data-receive-ready={receiveDrag.active || undefined} data-receive-over={receiveDrag.over || undefined} />}
    {showHand && <section className={`own-hand hand-tray${firstPerson ? '' : ` wood-panel${!table.winner && table.turn.player === viewer ? ' is-my-turn' : ''}`}`} aria-label="Bài trên tay của bạn"
      data-receive-hand={firstPerson ? undefined : ''} data-receive-ready={!firstPerson && receiveDrag.active || undefined} data-receive-over={!firstPerson && receiveDrag.over || undefined}>
      {stage && own && <div data-player-id={own.id} style={{ '--depth': 1.12 } as CSSProperties}>
        <EquipmentRack player={own} nickname={ownNickname} inspect={inspect} sceneWidth={stage.width} cardWidth={ownEquipmentWidth(viewport.width, viewport.height)} depth={1.12} own
          selected={draft.panel === 'green' ? draft.green : draft.target === own.id && typeof draft.selection === 'object' ? draft.selection?.in_play : null}
          pick={card => decision.seatPicks.get(own.id)?.cards.includes(card) ? pickSeatCard(own.id, { in_play: card }) : openGreen(card)} pickable={ownPickable}
          heading={<button type="button" className={`equipment-heading${ownTargetMode && draft.target === own.id ? ' is-targeted' : ''}`} data-tip={`character:${own.character}`} aria-label={ownTargetMode ? `Nhắm tới ${ownNickname}` : `Xem nhân vật ${ownNickname}`} aria-pressed={ownTargetMode ? draft.target === own.id : undefined} onClick={event => ownTargetMode ? choosePlayer(own.id) : inspectPlayer(own, event.currentTarget)}>{equipmentLabel(own, true)}</button>} />
      </div>}
      {stage && own && !!decision.seatPicks.get(own.id)?.hand && <button type="button" className="seat-hand-choice own-hand-choice" data-seat-choice={own.id}
        aria-label="Chọn mù bài trên tay bạn" aria-pressed={draft.selection === 'hand'} onClick={() => pickSeatCard(own.id, 'hand')}><img src={assetUrl(backFiles.card)} alt="" draggable={false} /></button>}
      {firstPerson ? <span data-animation-region="hand">{hand.length ? <>Bài trên tay · <MotionCount value={hand.length} /> lá</> : 'Bạn chưa có bài trên tay.'}</span> : <>
        <div className="section-heading"><h3>Bài trên tay của bạn</h3><span><MotionCount value={hand.length} /> lá</span></div>
        <m.div className="hand-cards" data-animation-region="hand" style={{ '--hand-count': hand.length } as CSSProperties} data-ui-motion="hand-layout" layoutScroll>
          <AnimatePresence initial={false} mode="popLayout">{handButtons}</AnimatePresence>{!hand.length && <p>Bạn chưa có bài trên tay.</p>}
        </m.div>
      </>}
      {stage && <span className="own-hand-label">Bài trên tay · {hand.length} lá</span>}<AnimatePresence initial={false}>{stage && quietControls && controls}</AnimatePresence></section>}
    <AnimatePresence initial={false}>{(!stage || !quietControls) && controls}</AnimatePresence>
    <AnimatePresence>{(selected || inspectingPlayer) && <MotionPanel key={selected ?? `player-${selectedPlayer}`} className="card-detail parchment" role="complementary" label="Chi tiết lá bài"><button type="button" className="detail-close" aria-label="Đóng chi tiết lá" onClick={closeDetail}>×</button>{selected ? <><Artwork key={`${selected}:${selectedCard}`} file={selectedCard === null ? cardFiles[selected] : cardArt(selectedCard, selected)} label={cards[selected].name} /><h3>{cards[selected].name}</h3><p>{cards[selected].effect}</p></> : inspectingPlayer && <><Artwork key={inspectingPlayer.character} file={characterFiles[inspectingPlayer.character]} label={characters[inspectingPlayer.character].name} /><h3>{characters[inspectingPlayer.character].name}</h3><p>{characters[inspectingPlayer.character].ability}</p><p>Tầm bắn: {inspectingPlayer.weapon_range} · {inspectingPlayer.hand_count} lá trên tay</p></>}</MotionPanel>}</AnimatePresence>
    {drag.dragging !== null && <span className="drag-hint" role="status">{costDragging ? 'Thả lên chồng bỏ để đánh dấu lá' : tableDrop ? 'Thả vào giữa bàn để dùng lá bài' : 'Thả lên người chơi để chọn mục tiêu'}</span>}
    {drag.overlay}
    {receiveDrag.overlay}
    <GameTooltip key={game.seq} root={sceneRef} enabled={shortcuts} dragging={drag.dragging !== null || receiveDrag.active} />
    {pending && <m.span className="request-pending" data-ui-motion="pending" role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: .1, duration: .1 }}>Đang chờ máy chủ…</m.span>}
    <GameDeal root={sceneRef} batch={soundBatch} players={table.players} you={you} hand={hand} enabled={!!stage && fxEnabled} ownTurn={you !== null && table.waiting?.player === you} />
    <GameSound batch={soundBatch} seenBatch={seenSoundBatch} ctx={{ players: table.players, seats: game.seats, you, waiting: table.waiting }} enabled={fxEnabled} />
    {stage && <GameFx batch={fxBatch} ctx={{ players: table.players, seats: game.seats, you, waiting: table.waiting }} enabled={fxEnabled && effectsEnabled} width={stage.width} height={stage.height} ambientEnabled={ambientEnabled && !table.winner} />}
    <m.div id="table-journal" data-ui-motion="journal-layout" layout={stage ? "position" : false} layoutDependency={journalOpen} transition={tableSpring}><AnimatePresence initial={false} mode="popLayout"><GameLog key={journalOpen ? 'expanded' : 'compact'} entries={log} scrollState={journalScroll} expanded={journalOpen} onToggle={toggleJournal} /></AnimatePresence></m.div>
    <AnimatePresence>{table.winner && <MotionPanel key="result" className="result-overlay"><Suspense fallback={<p role="status">Đang tải kết quả…</p>}><GameResult game={game} room={room} viewer={viewer} disabled={disabled} endGame={endGame} leaveRoom={leaveRoom} /></Suspense></MotionPanel>}</AnimatePresence>
    </div>
  </section></GameMotion>;
}

export default function Board(props: Parameters<typeof GameBoard>[0]) {
  return <GameScope><GameBoard {...props} /></GameScope>;
}

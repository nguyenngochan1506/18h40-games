import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import type {
  WerewolfAction,
  WerewolfDeathCause,
  WerewolfNightStep,
  WerewolfPlayerId,
  WerewolfPublicPhase,
  WerewolfRoleDeck,
} from '../../generated/protocol.ts';
import type { GameBoardProps } from '../types.ts';
import MemberList from '../../shared/MemberList.tsx';
import VoiceIcon from '../../shared/VoiceIcon.tsx';
import DeathCinematic, { HuntingGunSvg } from './DeathCinematic.tsx';
import RoleCard from './RoleCard.tsx';
import { buildCinematicsFromEvents, mergeCinematicQueue } from './cinematic.ts';
import type { WerewolfCinematicItem } from './cinematic.ts';
import { ROLE_ORDER, ROLES, teamLabel } from './roles.ts';
import {
  deathCauseLabel,
  deathShortLabel,
  initialWerewolfState,
  nightStepLabel,
  receiveFrame,
  seatName,
  selectPlayerView,
  selectSpectatorView,
  winnerLabel,
} from './state.ts';
import { campfireBackdrop, tableActorImage, tableSeatPose } from './tableLayout.ts';
import './styles.css';

const noVoice = () => null;
const noSubscription = () => () => {};

type FxTone = 'vote' | 'wolf' | 'protect' | 'seer' | 'witch' | 'lover' | 'hunter' | 'royal' | 'danger';
type SeatCallout = { seq: number; text: string; tone: FxTone };
type DeathFx = { seq: number; cause: WerewolfDeathCause };
type PhaseBanner = { id: number; text: string; tone: 'night' | 'day' | 'danger' | 'victory' };

function pruneSeq<T extends { seq: number }>(record: Record<number, T>, seq: number): Record<number, T> {
  let changed = false;
  const next: Record<number, T> = {};
  for (const [key, val] of Object.entries(record)) {
    if (val.seq === seq) changed = true;
    else next[Number(key)] = val;
  }
  return changed ? next : record;
}

function phaseTitle(
  phase: WerewolfPublicPhase,
  activeNightStep: WerewolfNightStep | null,
  seats: { nickname: string }[],
): string {
  switch (phase.kind) {
    case 'night':
      return activeNightStep
        ? `Đêm ${phase.night} — ${nightStepLabel(activeNightStep)}`
        : `Đêm ${phase.night} — Cả làng đang ngủ`;
    case 'day_vote':
      return `Ngày ${phase.day} — Thảo luận & Bỏ phiếu treo cổ`;
    case 'hunter_shot':
      return `Thợ Săn ${seats[phase.hunter]?.nickname ?? `#${phase.hunter + 1}`} chọn mục tiêu kéo theo`;
    case 'game_over':
      return 'Ván đấu kết thúc';
  }
}

function DeckDialog({
  playerCount,
  roleCounts,
  onClose,
}: {
  playerCount: number;
  roleCounts: WerewolfRoleDeck;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = dialog.current!;
    node.showModal();
    closeButton.current?.focus();
    return () => {
      if (node.open) node.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      className="ww-modal"
      aria-labelledby="ww-deck-dialog-title"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return;
        }
        if (event.key !== 'Tab') return;
        const focusable = [
          ...event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        ];
        const first = focusable[0];
        const last = focusable.at(-1);
        if (!first) {
          event.preventDefault();
          event.currentTarget.focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <div className="ww-modal-inner">
        <div className="ww-modal-head">
          <h3 id="ww-deck-dialog-title">Bộ bài trong ván ({playerCount} lá)</h3>
          <button
            ref={closeButton}
            type="button"
            className="ww-btn ww-btn-secondary"
            onClick={onClose}
          >
            Đóng
          </button>
        </div>
        <div className="ww-modal-grid">
          {ROLE_ORDER.filter(id => roleCounts[id] > 0).map(id => (
            <div key={id} className="ww-modal-card-item">
              <RoleCard role={id} size="sm" showSummary />
              <span className="ww-modal-count">×{roleCounts[id]}</span>
            </div>
          ))}
        </div>
      </div>
    </dialog>
  );
}

export default function Board(props: GameBoardProps) {
  const { sync, consume, room } = props;
  const voiceState = useSyncExternalStore(
    props.voice?.subscribe ?? noSubscription,
    props.voice?.snapshot ?? noVoice,
  );
  const first = sync.frames[0];
  const [state, setState] = useState(() => (first?.reset ? receiveFrame(initialWerewolfState, first) : initialWerewolfState));
  const seen = useRef<number | null>(first?.reset ? first.id : null);
  const frame = sync.frames[0];
  const stageRef = useRef<HTMLDivElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);

  const [hideMyCard, setHideMyCard] = useState(false);
  const [showDeckModal, setShowDeckModal] = useState(false);
  const [logExpanded, setLogExpanded] = useState(false);
  const [membersCollapsed, setMembersCollapsed] = useState(false);
  const [selectedTargets, setSelectedTargets] = useState<WerewolfPlayerId[]>([]);
  const [alphaInfect, setAlphaInfect] = useState(false);
  const [witchHeal, setWitchHeal] = useState(false);
  const [recentDeaths, setRecentDeaths] = useState<Record<number, DeathFx>>({});
  const [recentActors, setRecentActors] = useState<Record<number, SeatCallout>>({});
  const [recentTargets, setRecentTargets] = useState<Record<number, SeatCallout>>({});
  const [phaseBanner, setPhaseBanner] = useState<PhaseBanner | null>(null);
  const [cinematicQueue, setCinematicQueue] = useState<WerewolfCinematicItem[]>([]);
  const lastHunterRef = useRef<WerewolfPlayerId | null>(null);
  const fxTimersRef = useRef<number[]>([]);

  useEffect(() => {
    if (!frame || sync.desynced) return;
    if (seen.current === frame.id) {
      consume(frame.id);
      return;
    }
    const timer = window.setTimeout(() => {
      seen.current = frame.id;
      setState(current => receiveFrame(current, frame));
      consume(frame.id);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [frame, consume, sync.desynced]);

  const game = state.game;
  const resetKey = game
    ? JSON.stringify([
        state.epoch,
        selectSpectatorView(game.view).phase,
        selectPlayerView(game.view)?.active_night_step ?? null,
        Boolean(selectPlayerView(game.view)?.can_act),
      ])
    : '';
  useEffect(() => {
    setSelectedTargets([]);
    setAlphaInfect(false);
    setWitchHeal(false);
  }, [resetKey]);

  useEffect(() => {
    setCinematicQueue([]);
    lastHunterRef.current = null;
  }, [state.epoch]);

  const currentPhase = game ? selectSpectatorView(game.view).phase : null;
  useEffect(() => {
    if (currentPhase?.kind === 'hunter_shot') {
      lastHunterRef.current = currentPhase.hunter;
    }
  }, [currentPhase]);

  const activeCinematic = props.fxEnabled ? (cinematicQueue[0] ?? null) : null;
  const activeCinematicId = activeCinematic?.id ?? null;
  const activeCinematicDuration = activeCinematic?.durationMs ?? 0;
  useEffect(() => {
    if (!activeCinematicId) return;
    const timer = window.setTimeout(() => {
      setCinematicQueue(prev => (prev[0]?.id === activeCinematicId ? prev.slice(1) : prev));
    }, activeCinematicDuration);
    return () => window.clearTimeout(timer);
  }, [activeCinematicId, activeCinematicDuration]);

  useEffect(() => () => {
    for (const timer of fxTimersRef.current) window.clearTimeout(timer);
    fxTimersRef.current = [];
  }, []);

  const latestEvents = state.latestEvents;
  const latestGame = state.game;
  useEffect(() => {
    if (!latestEvents || !latestGame) return;
    const { seq, events } = latestEvents;
    const seats = latestGame.seats;
    const selfId = selectPlayerView(latestGame.view)?.you ?? null;
    const deaths: Record<number, DeathFx> = {};
    const actors: Record<number, SeatCallout> = {};
    const targets: Record<number, SeatCallout> = {};
    let banner: PhaseBanner | null = null;

    for (const event of events) {
      switch (event.type) {
        case 'player_died':
          deaths[event.player] = { seq, cause: event.cause };
          banner = { id: seq, text: `${seatName(seats, event.player)} đã ${deathCauseLabel(event.cause)}`, tone: 'danger' };
          break;
        case 'day_voted':
          actors[event.voter] = {
            seq,
            text: event.target === null ? 'Phiếu trắng' : `Bầu ${seatName(seats, event.target)}`,
            tone: 'vote',
          };
          if (event.target !== null) {
            targets[event.target] = { seq, text: 'Bị bỏ phiếu', tone: 'vote' };
          }
          break;
        case 'wolf_voted':
          actors[event.wolf] = { seq, text: event.infect ? 'Cắn & Biến Sói' : 'Chọn cắn', tone: 'wolf' };
          targets[event.target] = { seq, text: 'Mục tiêu Sói', tone: 'wolf' };
          break;
        case 'bodyguard_protected':
          if (selfId !== null) actors[selfId] = { seq, text: 'Đang che chắn', tone: 'protect' };
          targets[event.target] = { seq, text: 'Được bảo vệ', tone: 'protect' };
          break;
        case 'seer_inspected':
          if (selfId !== null) actors[selfId] = { seq, text: 'Đã soi', tone: 'seer' };
          targets[event.target] = {
            seq,
            text: event.is_wolf ? 'Soi: MA SÓI!' : 'Soi: Dân lành',
            tone: event.is_wolf ? 'wolf' : 'seer',
          };
          break;
        case 'sorcerer_inspected':
          if (selfId !== null) actors[selfId] = { seq, text: 'Đã dò tìm', tone: 'seer' };
          targets[event.target] = {
            seq,
            text: event.is_seer ? 'Là Tiên Tri!' : 'Không phải Tiên Tri',
            tone: 'seer',
          };
          break;
        case 'witch_used_heal':
          if (selfId !== null) actors[selfId] = { seq, text: 'Dùng bình Cứu', tone: 'protect' };
          targets[event.target] = { seq, text: 'Được cứu sống', tone: 'protect' };
          break;
        case 'witch_used_poison':
          if (selfId !== null) actors[selfId] = { seq, text: 'Dùng bình Độc', tone: 'witch' };
          targets[event.target] = { seq, text: 'Trúng độc!', tone: 'witch' };
          break;
        case 'lovers_linked':
          if (selfId !== null) actors[selfId] = { seq, text: 'Ghép đôi', tone: 'lover' };
          targets[event.first] = { seq, text: '♥ Tình Nhân', tone: 'lover' };
          targets[event.second] = { seq, text: '♥ Tình Nhân', tone: 'lover' };
          break;
        case 'prince_revealed':
          actors[event.player] = { seq, text: 'Lật bài Hoàng Tử!', tone: 'royal' };
          banner = { id: seq, text: `${seatName(seats, event.player)} là Hoàng Tử — miễn án treo cổ!`, tone: 'day' };
          break;
        case 'hunter_triggered':
          lastHunterRef.current = event.hunter;
          actors[event.hunter] = { seq, text: '🔫 Rút súng!', tone: 'hunter' };
          banner = { id: seq, text: `Thợ Săn ${seatName(seats, event.hunter)} rút súng chọn mục tiêu kéo theo!`, tone: 'danger' };
          break;
        case 'night_started':
          banner = { id: seq, text: `Đêm ${event.night} buông xuống`, tone: 'night' };
          break;
        case 'day_started':
          banner = { id: seq, text: `Bình minh ngày ${event.day}`, tone: 'day' };
          break;
        case 'dawn_peaceful':
          banner = { id: seq, text: `Bình minh ngày ${event.day} — Đêm qua bình yên!`, tone: 'day' };
          break;
        case 'game_over':
          banner = { id: seq, text: winnerLabel(event.winner), tone: 'victory' };
          break;
        default:
          break;
      }
    }

    if (Object.keys(deaths).length > 0) {
      setRecentDeaths(prev => ({ ...prev, ...deaths }));
      const t = window.setTimeout(() => setRecentDeaths(prev => pruneSeq(prev, seq)), 2600);
      fxTimersRef.current.push(t);
    }
    if (Object.keys(actors).length > 0) {
      setRecentActors(prev => ({ ...prev, ...actors }));
      const t = window.setTimeout(() => setRecentActors(prev => pruneSeq(prev, seq)), 2000);
      fxTimersRef.current.push(t);
    }
    if (Object.keys(targets).length > 0) {
      setRecentTargets(prev => ({ ...prev, ...targets }));
      const t = window.setTimeout(() => setRecentTargets(prev => pruneSeq(prev, seq)), 1800);
      fxTimersRef.current.push(t);
    }
    if (props.fxEnabled) {
      const tableView = selectSpectatorView(latestGame.view);
      const fallbackHunter =
        tableView.phase.kind === 'hunter_shot'
          ? tableView.phase.hunter
          : (lastHunterRef.current ?? tableView.players.find(p => p.role === 'hunter')?.id ?? null);
      const incomingCinematics = buildCinematicsFromEvents(seq, events, fallbackHunter);
      if (incomingCinematics.length > 0) {
        setCinematicQueue(prev => mergeCinematicQueue(prev, incomingCinematics));
      }
    }
    if (banner && props.fxEnabled) {
      setPhaseBanner(banner);
      const bannerId = banner.id;
      const t = window.setTimeout(() => {
        setPhaseBanner(prev => (prev?.id === bannerId ? null : prev));
      }, 2400);
      fxTimersRef.current.push(t);
    }
  }, [latestEvents, latestGame, props.fxEnabled]);

  const hasGame = Boolean(game);
  useEffect(() => {
    if (!hasGame) return;
    const stage = stageRef.current;
    const center = centerRef.current;
    if (!stage || !center) return;

    const updateCenterBottom = () => {
      stage.style.setProperty('--ww-center-bottom', `${center.offsetTop + center.offsetHeight}px`);
    };

    updateCenterBottom();
    window.addEventListener('resize', updateCenterBottom);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateCenterBottom) : null;
    observer?.observe(center);
    return () => {
      window.removeEventListener('resize', updateCenterBottom);
      observer?.disconnect();
    };
  }, [hasGame]);

  if (!game) {
    return (
      <section className="game-werewolf ww-loading" aria-label="Bàn Ma Sói">
        <p role="status">Đang tải bàn Ma Sói…</p>
        <button type="button" className="ww-btn ww-btn-secondary" onClick={props.leaveRoom}>
          Rời phòng
        </button>
        {props.roomTools}
      </section>
    );
  }

  const table = selectSpectatorView(game.view);
  const player = selectPlayerView(game.view);
  const seats = game.seats;
  const isNight = table.phase.kind === 'night';
  const isHunterShot = table.phase.kind === 'hunter_shot';
  const isOver = table.winner !== null;
  const canAct = Boolean(player?.can_act) && !props.disabled && !props.pending && sync.frames.length === 0;
  const isHost = room.host === room.you;
  const viewerIndex = player ? table.players.findIndex(p => p.id === player.you) : null;
  const livingCount = table.players.filter(p => p.alive).length;
  const firstSeat = Math.max(0, seats.findIndex(seat => seat.player_id === player?.you));
  const seatedMembers = [...seats.slice(firstSeat), ...seats.slice(0, firstSeat)].flatMap(seat => {
    const member = room.members.find(m => m.id === seat.member_id);
    if (!member) return [];
    const target = table.players.find(p => p.id === seat.player_id);
    return [{
      id: member.id,
      nickname: member.nickname,
      online: member.online,
      avatar: tableActorImage(seat.player_id, 'q3front', target?.alive !== false),
      eliminated: target?.alive === false,
    }];
  });
  const spectators = room.members.filter(member => member.role === 'spectator');

  function emit(payload: WerewolfAction) {
    props.sendAction({ game: 'werewolf', payload });
  }

  function isTargetSelectable(targetId: WerewolfPlayerId): boolean {
    if (!canAct || !player) return false;
    const target = table.players[targetId];
    if (!target || !target.alive) return false;

    const phase = table.phase;
    if (phase.kind === 'night') {
      switch (player.active_night_step) {
        case 'cupid':
          return true;
        case 'bodyguard':
          return player.bodyguard_last_protected !== targetId;
        case 'werewolves':
          return !player.known_wolves.includes(targetId);
        case 'seer':
        case 'sorcerer':
          return targetId !== player.you;
        case 'witch':
          return player.witch_poison_available && targetId !== player.you;
        default:
          return false;
      }
    }
    if (phase.kind === 'day_vote' || phase.kind === 'hunter_shot') {
      return true;
    }
    return false;
  }

  function toggleTarget(targetId: WerewolfPlayerId) {
    if (!isTargetSelectable(targetId)) return;
    if (table.phase.kind === 'night' && player?.active_night_step === 'cupid') {
      setSelectedTargets(prev => {
        if (prev.includes(targetId)) return prev.filter(id => id !== targetId);
        if (prev.length >= 2) return [prev[1], targetId];
        return [...prev, targetId];
      });
      return;
    }
    setSelectedTargets(prev => (prev[0] === targetId ? [] : [targetId]));
  }

  function renderActionPanel() {
    if (isOver) {
      return (
        <div className="ww-victory-banner" role="status">
          <h3>{winnerLabel(table.winner!)}</h3>
          {table.winning_players.length > 0 && (
            <p>
              Người thắng:{' '}
              <strong>{table.winning_players.map(id => seatName(seats, id)).join(', ')}</strong>
            </p>
          )}
          <div className="ww-action-row">
            {isHost ? (
              <button type="button" className="ww-btn ww-btn-primary" onClick={props.endGame}>
                Kết thúc ván (về phòng chờ)
              </button>
            ) : (
              <span className="ww-hint">Chờ chủ phòng bấm Kết thúc ván để chơi ván mới.</span>
            )}
          </div>
        </div>
      );
    }

    if (!player) {
      return (
        <div className="ww-action-bar" role="status">
          <span>
            {isNight
              ? 'Bạn đang ở chế độ khán giả. Màn đêm đang diễn ra…'
              : `Bạn đang ở chế độ khán giả. Đang chờ ${table.awaited_count} người hành động…`}
          </span>
        </div>
      );
    }

    if (!player.can_act) {
      return (
        <div className="ww-action-bar" role="status">
          <span>
            {table.phase.kind === 'night'
              ? 'Đang chờ vai trò khác hành động trong đêm…'
              : `Bạn đã hoàn tất lượt. Đang chờ ${table.awaited_count} người còn lại…`}
          </span>
        </div>
      );
    }

    const phase = table.phase;
    if (phase.kind === 'night') {
      switch (player.active_night_step) {
        case 'cupid':
          return (
            <div className="ww-action-bar">
              <span>Chọn 2 người quanh đống lửa để ghép đôi Tình Nhân ({selectedTargets.length}/2).</span>
              <button
                type="button"
                className="ww-btn ww-btn-primary"
                disabled={!canAct || selectedTargets.length !== 2}
                onClick={() => emit({ type: 'cupid_link', first: selectedTargets[0], second: selectedTargets[1] })}
              >
                Ghép đôi Tình Nhân
              </button>
            </div>
          );
        case 'bodyguard':
          return (
            <div className="ww-action-bar">
              <span>
                Chọn 1 người quanh đống lửa để bảo vệ đêm nay
                {player.bodyguard_last_protected !== null
                  ? ` (không chọn lại ${seatName(seats, player.bodyguard_last_protected)})`
                  : ''}.
              </span>
              <button
                type="button"
                className="ww-btn ww-btn-primary"
                disabled={!canAct || selectedTargets.length !== 1}
                onClick={() => emit({ type: 'bodyguard_protect', target: selectedTargets[0] })}
              >
                Xác nhận bảo vệ
              </button>
            </div>
          );
        case 'werewolves':
          return (
            <div className="ww-action-bar">
              <span>Chọn 1 nạn nhân ngoài bầy Sói để cắn đêm nay.</span>
              <div className="ww-action-row">
                {player.alpha_infect_available && (
                  <label className="ww-inline-check">
                    <input
                      type="checkbox"
                      checked={alphaInfect}
                      onChange={e => setAlphaInfect(e.target.checked)}
                    />
                    <span>Sói Trùm: Biến thành Ma Sói (1 lần)</span>
                  </label>
                )}
                <button
                  type="button"
                  className="ww-btn ww-btn-danger"
                  disabled={!canAct || selectedTargets.length !== 1}
                  onClick={() => emit({ type: 'wolf_vote', target: selectedTargets[0], infect: alphaInfect })}
                >
                  {alphaInfect ? 'Biến đổi nạn nhân' : 'Xác nhận cắn'}
                </button>
              </div>
            </div>
          );
        case 'seer':
          return (
            <div className="ww-action-bar">
              <span>Chọn 1 người chơi khác quanh đống lửa để soi xem có phải Ma Sói không.</span>
              <button
                type="button"
                className="ww-btn ww-btn-primary"
                disabled={!canAct || selectedTargets.length !== 1}
                onClick={() => emit({ type: 'seer_inspect', target: selectedTargets[0] })}
              >
                Soi danh tính
              </button>
            </div>
          );
        case 'sorcerer':
          return (
            <div className="ww-action-bar">
              <span>Chọn 1 người chơi khác quanh đống lửa để tìm Tiên Tri.</span>
              <button
                type="button"
                className="ww-btn ww-btn-primary"
                disabled={!canAct || selectedTargets.length !== 1}
                onClick={() => emit({ type: 'sorcerer_inspect', target: selectedTargets[0] })}
              >
                Soi tìm Tiên Tri
              </button>
            </div>
          );
        case 'witch':
          return (
            <div className="ww-action-bar">
              <span>
                {player.witch_victim !== null
                  ? `Đêm nay bầy Sói cắn ${seatName(seats, player.witch_victim)}.`
                  : 'Đêm nay không có nạn nhân bị Sói cắn (hoặc đã được Bảo Vệ che chắn).'}
                {player.witch_poison_available ? ' Bạn có thể chọn 1 người quanh đống lửa để đầu độc.' : ''}
              </span>
              <div className="ww-action-row">
                {player.witch_heal_available && player.witch_victim !== null && (
                  <label className="ww-inline-check">
                    <input
                      type="checkbox"
                      checked={witchHeal}
                      onChange={e => setWitchHeal(e.target.checked)}
                    />
                    <span>Dùng bình Cứu cho {seatName(seats, player.witch_victim)}</span>
                  </label>
                )}
                <button
                  type="button"
                  className="ww-btn ww-btn-primary"
                  disabled={!canAct}
                  onClick={() => emit({ type: 'witch_act', heal: witchHeal, poison: selectedTargets[0] ?? null })}
                >
                  {witchHeal || selectedTargets.length > 0 ? 'Xác nhận dùng thuốc' : 'Bỏ qua (không dùng thuốc)'}
                </button>
              </div>
            </div>
          );
        default:
          return null;
      }
    }

    if (phase.kind === 'hunter_shot') {
      return (
        <div className="ww-action-bar">
          <span>Bạn đã bị loại! Chọn 1 người chơi còn sống quanh đống lửa để kéo theo.</span>
          <button
            type="button"
            className="ww-btn ww-btn-danger"
            disabled={!canAct || selectedTargets.length !== 1}
            onClick={() => emit({ type: 'hunter_shoot', target: selectedTargets[0] })}
          >
            Bắn mục tiêu
          </button>
        </div>
      );
    }

    return (
      <div className="ww-action-bar">
        <span>Chọn 1 người quanh đống lửa để bỏ phiếu treo cổ, hoặc bỏ phiếu trắng.</span>
        <div className="ww-action-row">
          <button
            type="button"
            className="ww-btn ww-btn-danger"
            disabled={!canAct || selectedTargets.length !== 1}
            onClick={() => emit({ type: 'day_vote', target: selectedTargets[0] })}
          >
            Treo cổ {selectedTargets.length === 1 ? seatName(seats, selectedTargets[0]) : '…'}
          </button>
          <button
            type="button"
            className="ww-btn ww-btn-secondary"
            disabled={!canAct}
            onClick={() => emit({ type: 'day_vote', target: null })}
          >
            Bỏ phiếu trắng
          </button>
        </div>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion={props.fxEnabled ? 'user' : 'always'}>
    <section
      className={[
        'game-werewolf',
        'ww-board',
        isNight ? 'ww-theme-night' : 'ww-theme-day',
        isHunterShot ? 'ww-theme-hunter' : '',
        table.players.length > 7 ? 'ww-many-seats' : '',
        membersCollapsed ? 'ww-members-collapsed' : '',
      ].filter(Boolean).join(' ')}
      aria-label="Bàn Ma Sói"
    >
      {/* Floating Top-Right Toolbar */}
      <header className="ww-topbar">
        <div className="ww-topbar-brand">
          <span className="ww-room-tag">Ma Sói · Phòng {room.code}</span>
          <span className="ww-alive-pill">{livingCount}/{table.players.length} còn sống</span>
        </div>
        <div className="ww-topbar-actions">
          <button type="button" className="ww-btn ww-btn-secondary" onClick={() => setShowDeckModal(v => !v)}>
            Bộ bài ({table.players.length})
          </button>
          {isHost && !isOver && (
            <button type="button" className="ww-btn ww-btn-secondary" disabled={props.disabled} onClick={props.hostSkip}>
              Bỏ qua lượt chờ
            </button>
          )}
          {props.roomTools}
          {props.roomMenu ? (
            <details className="ww-room-menu">
              <summary className="ww-btn ww-btn-secondary">Phòng</summary>
              <div className="ww-room-menu-panel">{props.roomMenu}</div>
            </details>
          ) : (
            <button type="button" className="ww-btn ww-btn-secondary" onClick={props.leaveRoom}>
              Rời phòng
            </button>
          )}
        </div>
      </header>

      {/* Top-Left Room Members & Live Voice Status */}
      <div
        className={`ww-members${membersCollapsed ? ' is-collapsed' : ''}`}
        role="region"
        aria-label="Thành viên trong phòng"
        tabIndex={0}
      >
        <div className="ww-members-head">
          <span className="ww-members-title">Thành viên ({room.members.length})</span>
          <button
            type="button"
            className="ww-members-toggle"
            aria-expanded={!membersCollapsed}
            onClick={() => setMembersCollapsed(v => !v)}
          >
            {membersCollapsed ? 'Mở' : 'Thu gọn'}
          </button>
        </div>
        {!membersCollapsed && (
          <MemberList
            players={seatedMembers}
            spectators={spectators}
            host={room.host}
            you={room.you}
            defaultAvatar={tableActorImage(0, 'q3front', true)}
            voice={props.voice}
          />
        )}
      </div>

      {/* Full-bleed Campfire Clearing Stage */}
      <main className="ww-village" aria-label="Bãi lửa trại Ma Sói">
        <div ref={stageRef} className="ww-table-stage">
          <img className="ww-table-backdrop" src={campfireBackdrop(isNight)} alt="" aria-hidden="true" />
          <div className="ww-table-atmosphere" aria-hidden="true" />
          <div className="ww-campfire-glow" aria-hidden="true" />

          {/* Upper-Center Phase + Action Controls (keeps central campfire visible) */}
          <div ref={centerRef} className={`ww-table-center${canAct ? ' is-my-turn' : ''}`}>
            <div className="ww-phase-pill">
              <span className="ww-phase-icon" aria-hidden="true">
                {isOver ? '★' : isHunterShot ? '⚔' : isNight ? '☾' : '☀'}
              </span>
              <div className="ww-phase-copy">
                <h2 className="ww-phase-heading">
                  {phaseTitle(table.phase, player?.active_night_step ?? null, seats)}
                </h2>
              </div>
            </div>

            {props.actionError && (
              <p className="ww-error" role="alert">{props.actionError}</p>
            )}

            {renderActionPanel()}
          </div>

          <AnimatePresence>
            {props.fxEnabled && phaseBanner && !activeCinematic && (
              <motion.div
                key={phaseBanner.id}
                className={`ww-fx-banner ww-fx-banner-${phaseBanner.tone}`}
                role="status"
                initial={{ opacity: 0, y: -12, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.96 }}
                transition={{ type: 'spring', bounce: 0.25, duration: 0.35 }}
              >
                {phaseBanner.text}
              </motion.div>
            )}
          </AnimatePresence>

          {props.fxEnabled && (
            <DeathCinematic
              item={activeCinematic}
              seats={seats}
              getPose={playerId => {
                const idx = table.players.findIndex(p => p.id === playerId);
                return idx >= 0 ? tableSeatPose(idx, table.players.length, viewerIndex) : null;
              }}
            />
          )}

          {/* Villagers Seated on the Ground Around the Campfire */}
          <div className="ww-seats-arena" aria-label="Danh sách người chơi quanh đống lửa">
            {table.players.map((seat, idx) => {
              const pose = tableSeatPose(idx, table.players.length, viewerIndex);
              const selectable = isTargetSelectable(seat.id);
              const selected = selectedTargets.includes(seat.id);
              const isMe = player?.you === seat.id;
              const isKnownWolf = Boolean(player?.known_wolves.includes(seat.id));
              const isLover = player?.lover === seat.id;
              const isWinner = table.winning_players.includes(seat.id);
              const wolfVoteFor = player?.wolf_votes.filter(v => v.target === seat.id) ?? [];
              const displayRole = seat.role ?? (isMe && !hideMyCard ? player.your_role : null);
              const seatInfo = seats.find(s => s.player_id === seat.id);
              const member = seatInfo ? room.members.find(m => m.id === seatInfo.member_id) : undefined;
              const isSpeaking = Boolean(member?.online && voiceState?.speakers.includes(member.id));
              const isMicOn = Boolean(
                member?.online &&
                  (member.id === room.you
                    ? voiceState?.mic === 'on'
                    : voiceState?.micOn.includes(member.id)),
              );
              const isMyTurnSeat = Boolean(canAct && isMe && !isOver);
              const isHunterTurnSeat = table.phase.kind === 'hunter_shot' && table.phase.hunter === seat.id;
              const isActiveTurn = isMyTurnSeat || isHunterTurnSeat;
              const isSpotlighted = Boolean(
                activeCinematic &&
                  ((activeCinematic.kind === 'death' && activeCinematic.playerId === seat.id) ||
                    (activeCinematic.kind === 'hunter_draw' && activeCinematic.hunterId === seat.id) ||
                    (activeCinematic.kind === 'hunter_shoot' &&
                      (activeCinematic.targetId === seat.id || activeCinematic.hunterId === seat.id))),
              );
              const isWaitingDayVote = table.phase.kind === 'day_vote' && seat.alive && seat.day_vote === null && !isOver;
              const deathFx = recentDeaths[seat.id];
              const actorFx = recentActors[seat.id];
              const targetFx = recentTargets[seat.id];
              const callout = deathFx
                ? { key: `death-${deathFx.seq}`, text: deathShortLabel(deathFx.cause), tone: 'danger' as const }
                : actorFx
                  ? { key: `actor-${actorFx.seq}`, text: actorFx.text, tone: actorFx.tone }
                  : targetFx
                    ? { key: `target-${targetFx.seq}`, text: targetFx.text, tone: targetFx.tone }
                    : null;
              const actorSrc = tableActorImage(seat.id, pose.view, seat.alive);
              const depthBand = pose.y < 52 ? 'ww-seat-far' : pose.y > 78 ? 'ww-seat-near' : 'ww-seat-mid';

              return (
                <div
                  key={seat.id}
                  className={[
                    'ww-seat-slot',
                    `ww-seat-${pose.view}`,
                    depthBand,
                    isMe ? 'is-me-slot' : '',
                    !seat.alive ? 'is-dead-slot' : '',
                    isSpeaking ? 'is-speaking' : '',
                    isActiveTurn ? 'is-active-turn' : '',
                    isHunterTurnSeat ? 'is-hunter-acting' : '',
                    isSpotlighted ? 'is-center-spotlight' : '',
                    deathFx ? 'is-just-died' : '',
                    actorFx ? 'is-acting-fx' : '',
                    targetFx ? 'is-targeted-fx' : '',
                  ].filter(Boolean).join(' ')}
                  style={{
                    '--seat-x': `${pose.x}%`,
                    '--seat-y': `${pose.y}%`,
                    '--actor-height': `${pose.actorHeight * 100}%`,
                    '--card-offset-y': `${pose.cardOffsetY}px`,
                  } as CSSProperties}
                >
                  <AnimatePresence>
                    {callout && (
                      <motion.div
                        key={callout.key}
                        className={`ww-seat-fx-callout ww-fx-tone-${callout.tone}`}
                        initial={{ opacity: 0, y: 10, scale: 0.85 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -10, scale: 0.92 }}
                        transition={{ type: 'spring', bounce: 0.3, duration: 0.32 }}
                      >
                        {callout.text}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div
                    className={`ww-seat-actor-wrap${!seat.alive ? ' is-ghost' : ''}${deathFx ? ' is-just-died' : ''}`}
                    style={{ transform: pose.flip ? 'scaleX(-1)' : undefined }}
                    aria-hidden="true"
                  >
                    <img className="ww-seat-actor" src={actorSrc} alt="" decoding="async" />
                    {isHunterTurnSeat && (
                      <motion.span
                        className="ww-seat-hunter-gun"
                        initial={{ opacity: 0, y: 12, rotate: 32, scale: 0.65 }}
                        animate={{ opacity: 1, y: 0, rotate: -6, scale: 1 }}
                        transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                      >
                        <HuntingGunSvg />
                      </motion.span>
                    )}
                  </div>

                  <button
                    type="button"
                    data-seat-id={seat.id}
                    disabled={!selectable}
                    onClick={() => toggleTarget(seat.id)}
                    className={[
                      'ww-seat-card',
                      !seat.alive ? 'is-dead' : '',
                      selectable ? 'is-selectable' : '',
                      selected ? 'is-selected' : '',
                      isMe ? 'is-me' : '',
                      isWinner ? 'is-winner' : '',
                      isSpeaking ? 'is-speaking' : '',
                      isActiveTurn ? 'is-active-turn' : '',
                      deathFx ? 'is-just-died' : '',
                      targetFx ? 'is-targeted-fx' : '',
                    ].filter(Boolean).join(' ')}
                  >
                    <div className="ww-seat-card-body">
                      <RoleCard role={displayRole} faceDown={!displayRole} size="xs" />
                      <div className="ww-seat-meta">
                        <span className="ww-seat-name" title={seatName(seats, seat.id)}>
                          {seatName(seats, seat.id)}
                          {isMe && ' (Bạn)'}
                        </span>
                        <span className="ww-seat-status-row">
                          <span className={`ww-status-dot ${seat.alive ? (isWaitingDayVote ? 'alive ww-mini-waiting' : 'alive') : 'dead'}`}>
                            {!seat.alive ? 'Đã loại' : isWaitingDayVote ? 'Chờ bỏ phiếu' : 'Sống'}
                          </span>
                          {(isMicOn || isSpeaking) && (
                            <span
                              className={`ww-seat-mic${isSpeaking ? ' is-speaking' : ''}`}
                              title={isSpeaking ? 'Đang nói' : 'Đang bật mic'}
                              aria-label={isSpeaking ? 'Đang nói' : 'Đang bật mic'}
                            >
                              <VoiceIcon name="mic" />
                            </span>
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="ww-seat-badges">
                      {isHunterTurnSeat ? (
                        <span className="ww-mini-badge ww-mini-hunter-turn">🔫 Đang ngắm bắn</span>
                      ) : isMyTurnSeat ? (
                        <span className="ww-mini-badge ww-mini-my-turn">● Lượt của bạn</span>
                      ) : null}
                      {!hideMyCard && isKnownWolf && !isOver && (
                        <span className="ww-mini-badge ww-mini-wolf">Bầy Sói</span>
                      )}
                      {!hideMyCard && isLover && (
                        <span className="ww-mini-badge ww-mini-lover">♥ Tình Nhân</span>
                      )}
                      {seat.is_revealed_prince && (
                        <span className="ww-mini-badge ww-mini-royal">Hoàng Tử</span>
                      )}
                      {seat.is_revealed_mayor && (
                        <span className="ww-mini-badge ww-mini-royal">Thị Trưởng ×2</span>
                      )}
                      {seat.death_cause && (
                        <span className="ww-mini-badge ww-mini-dead">{deathCauseLabel(seat.death_cause)}</span>
                      )}
                      {seat.day_vote && (
                        <span className="ww-mini-badge ww-mini-vote">
                          {seat.day_vote.kind === 'abstain'
                            ? 'Phiếu trắng'
                            : `Bầu: ${seatName(seats, seat.day_vote.target)}`}
                        </span>
                      )}
                      {!hideMyCard && wolfVoteFor.length > 0 && (
                        <span className="ww-mini-badge ww-mini-wolf">
                          Sói chọn ({wolfVoteFor.length})
                        </span>
                      )}
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </main>

      {/* Dedicated Bottom HUD Dock (never occludes table seats) */}
      <div className="ww-bottom-hud">
        {player && (
          <aside className="ww-my-panel" aria-label="Vai trò của bạn">
            <div className="ww-my-card-col">
              <RoleCard role={player.your_role} faceDown={hideMyCard} size="sm" />
            </div>
            <div className="ww-my-info-col">
              <div className="ww-my-panel-head">
                <h3>{hideMyCard ? 'Lá bài đang úp' : ROLES[player.your_role].name}</h3>
                <button
                  type="button"
                  className="ww-btn ww-btn-ghost"
                  onClick={() => setHideMyCard(v => !v)}
                >
                  {hideMyCard ? 'Hiện bài' : 'Úp bài'}
                </button>
              </div>
              {!hideMyCard && (
                <div className="ww-secrets">
                  <div className="ww-secret-top-row">
                    <span className={`ww-badge ww-badge-${player.your_team}`}>{teamLabel(player.your_team)}</span>
                    <span className="ww-role-en">{ROLES[player.your_role].englishName}</span>
                  </div>
                  <p className="ww-secret-summary">{ROLES[player.your_role].summary}</p>
                  {player.is_wolf_pack && player.your_role !== 'werewolf' && player.your_role !== 'alpha_wolf' && (
                    <p className="ww-secret-note">Bạn đã biến thành Ma Sói và gia nhập bầy Sói!</p>
                  )}
                  {player.known_wolves.length > 0 && (
                    <p className="ww-secret-note">
                      <strong>Bầy Sói:</strong> {player.known_wolves.map(id => seatName(seats, id)).join(', ')}
                    </p>
                  )}
                  {player.lover !== null && (
                    <p className="ww-secret-note ww-secret-lover">
                      ♥ Tình Nhân: <strong>{seatName(seats, player.lover)}</strong>
                    </p>
                  )}
                  {player.cupid_lovers && (
                    <p className="ww-secret-note">
                      ♥ Đã ghép đôi: {seatName(seats, player.cupid_lovers[0])} & {seatName(seats, player.cupid_lovers[1])}
                    </p>
                  )}
                  {player.your_role === 'witch' && !player.is_wolf_pack && (
                    <p className="ww-secret-note">
                      Cứu: <strong>{player.witch_heal_available ? 'Còn' : 'Hết'}</strong> · Độc:{' '}
                      <strong>{player.witch_poison_available ? 'Còn' : 'Hết'}</strong>
                    </p>
                  )}
                  {player.seer_history.length > 0 && (
                    <div className="ww-history">
                      <strong>Sổ Tiên Tri</strong>
                      <ul>
                        {player.seer_history.map((item, idx) => (
                          <li key={idx}>
                            Đêm {item.night}: {seatName(seats, item.target)} →{' '}
                            <strong className={item.is_wolf ? 'ww-text-wolf' : 'ww-text-safe'}>
                              {item.is_wolf ? 'MA SÓI' : 'Không phải Sói'}
                            </strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {player.sorcerer_history.length > 0 && (
                    <div className="ww-history">
                      <strong>Sổ Pháp Sư</strong>
                      <ul>
                        {player.sorcerer_history.map((item, idx) => (
                          <li key={idx}>
                            Đêm {item.night}: {seatName(seats, item.target)} →{' '}
                            <strong>{item.is_seer ? 'TIÊN TRI' : 'Không phải Tiên Tri'}</strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}

        <aside className={`ww-log-panel${logExpanded ? ' is-expanded' : ''}`} aria-label="Nhật ký làng">
          <div className="ww-log-head">
            <h3>Nhật ký làng</h3>
            <button
              type="button"
              className="ww-btn ww-btn-ghost"
              aria-expanded={logExpanded}
              onClick={() => setLogExpanded(v => !v)}
            >
              {logExpanded ? 'Thu gọn' : 'Mở rộng'}
            </button>
          </div>
          <ol className="ww-log-list">
            {state.log.length === 0 ? (
              <li className="ww-log-item ww-log-neutral">Chưa có sự kiện nào.</li>
            ) : (
              [...state.log].reverse().map(entry => (
                <li key={entry.id} className={`ww-log-item ww-log-${entry.tone}`}>
                  {entry.text}
                </li>
              ))
            )}
          </ol>
        </aside>
      </div>

      {showDeckModal && (
        <DeckDialog
          playerCount={table.players.length}
          roleCounts={table.role_counts}
          onClose={() => setShowDeckModal(false)}
        />
      )}
    </section>
    </MotionConfig>
  );
}

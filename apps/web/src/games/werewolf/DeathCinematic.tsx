import { useId } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { GameSeat, WerewolfPlayerId, WerewolfRole } from '../../generated/protocol.ts';
import type { WerewolfCinematicItem, WerewolfStandardDeathCause } from './cinematic.ts';
import RoleCard from './RoleCard.tsx';
import { ROLES } from './roles.ts';
import { seatName } from './state.ts';
import { tableActorImage } from './tableLayout.ts';
import type { TableSeatPose } from './tableLayout.ts';

type DeathCinematicProps = {
  item: WerewolfCinematicItem | null;
  seats: GameSeat[];
  getPose: (playerId: WerewolfPlayerId) => TableSeatPose | null;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function originOffset(pose: TableSeatPose | null): { x: number; y: number } {
  if (!pose) return { x: 0, y: 80 };
  return {
    x: clamp((pose.x - 50) * 5.2, -210, 210),
    y: clamp((pose.y - 58) * 3.8, -140, 140),
  };
}

export function HuntingGunSvg({ className = '' }: { className?: string }) {
  const uid = useId();
  const steelId = `${uid}-steel`;
  const woodId = `${uid}-wood`;
  const brassId = `${uid}-brass`;
  return (
    <svg
      className={`ww-cin-gun-svg ${className}`.trim()}
      viewBox="0 0 180 86"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={steelId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#94a3b8" />
          <stop offset="45%" stopColor="#334155" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
        <linearGradient id={woodId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#a1622e" />
          <stop offset="55%" stopColor="#6b3a17" />
          <stop offset="100%" stopColor="#3b1d09" />
        </linearGradient>
        <linearGradient id={brassId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fde68a" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
      </defs>

      {/* Wooden grip */}
      <path
        d="M28 40 L48 38 L52 49 L35 76 C31 80 21 79 18 73 L14 64 C13 58 20 46 28 40 Z"
        fill={`url(#${woodId})`}
        stroke="#271205"
        strokeWidth="2.4"
      />
      <path d="M25 53 L38 50 M22 63 L33 60" stroke="#451f0a" strokeWidth="1.6" strokeLinecap="round" />

      {/* Trigger guard & trigger */}
      <path
        d="M52 44 C56 62 76 62 82 44"
        stroke={`url(#${brassId})`}
        strokeWidth="3.2"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M64 43 C63 49 66 53 69 54" stroke="#cbd5e1" strokeWidth="2.5" strokeLinecap="round" />

      {/* Hammer */}
      <path d="M36 27 L45 18 L51 24 L46 31 Z" fill={`url(#${brassId})`} stroke="#1e293b" strokeWidth="1.8" />

      {/* Main receiver frame */}
      <path
        d="M36 29 L98 25 L102 44 L44 45 Z"
        fill={`url(#${steelId})`}
        stroke="#0f172a"
        strokeWidth="2.2"
      />

      {/* Revolving cylinder */}
      <rect x="57" y="25" width="32" height="20" rx="4" fill="#475569" stroke="#0f172a" strokeWidth="2" />
      <line x1="60" y1="31" x2="86" y2="31" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="60" y1="38" x2="86" y2="38" stroke="#1e293b" strokeWidth="2" strokeLinecap="round" />

      {/* Long barrel & under-lug */}
      <rect x="96" y="23" width="70" height="12" rx="2.5" fill={`url(#${steelId})`} stroke="#0f172a" strokeWidth="2.2" />
      <rect x="98" y="34" width="54" height="6" rx="2" fill="#334155" stroke="#0f172a" strokeWidth="1.8" />

      {/* Front sight & muzzle tip */}
      <path d="M156 23 L161 15 L164 23 Z" fill={`url(#${brassId})`} stroke="#0f172a" strokeWidth="1.4" />
      <rect x="165" y="22" width="5" height="14" rx="1.5" fill="#1e293b" />

      {/* Top barrel highlight */}
      <line x1="101" y1="26" x2="160" y2="26" stroke="rgba(255,255,255,0.55)" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function WolfBiteOverlay() {
  const sparks = [
    { x: -64, y: -42, delay: 0.72 },
    { x: 68, y: -36, delay: 0.76 },
    { x: -58, y: 46, delay: 0.78 },
    { x: 64, y: 42, delay: 0.74 },
    { x: 0, y: -68, delay: 0.75 },
    { x: 18, y: 60, delay: 0.8 },
  ];

  return (
    <div className="ww-cin-fx-layer ww-cin-wolf-fx" aria-hidden="true">
      {/* Sinister glowing wolf eyes peering above the victim */}
      <motion.svg
        className="ww-cin-wolf-eyes"
        viewBox="0 0 180 48"
        initial={{ opacity: 0, scale: 0.75, y: -12 }}
        animate={{ opacity: [0, 1, 1, 0], scale: [0.75, 1.05, 1, 1.1], y: [-12, 0, 0, -8] }}
        transition={{ duration: 1.5, times: [0, 0.25, 0.72, 1] }}
      >
        <path d="M22 22 Q48 8 74 28 Q48 36 22 22 Z" fill="#ff3b4e" />
        <ellipse cx="48" cy="24" rx="4.5" ry="7" fill="#fff5f5" />
        <path d="M158 22 Q132 8 106 28 Q132 36 158 22 Z" fill="#ff3b4e" />
        <ellipse cx="132" cy="24" rx="4.5" ry="7" fill="#fff5f5" />
      </motion.svg>

      {/* Upper wolf jaw snapping downward */}
      <motion.svg
        className="ww-cin-wolf-jaw ww-cin-wolf-jaw-top"
        viewBox="0 0 220 90"
        initial={{ y: -72, opacity: 0, scale: 1.12 }}
        animate={{ y: [-72, -6, 6, -4], opacity: [0, 1, 1, 0], scale: [1.12, 1, 0.96, 1.02] }}
        transition={{ duration: 1.05, delay: 0.42, times: [0, 0.34, 0.56, 1], ease: [0.22, 1, 0.36, 1] }}
      >
        <path
          d="M12 12 Q110 -8 208 12 L192 38 L174 26 L154 74 L132 32 L110 56 L88 32 L66 74 L46 26 L28 38 Z"
          fill="#f8fafc"
          stroke="#7f1d1d"
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <path d="M62 60 L66 74 L70 59 Z M150 60 L154 74 L158 59 Z" fill="#dc2626" />
      </motion.svg>

      {/* Lower wolf jaw snapping upward */}
      <motion.svg
        className="ww-cin-wolf-jaw ww-cin-wolf-jaw-bottom"
        viewBox="0 0 220 90"
        initial={{ y: 72, opacity: 0, scale: 1.12 }}
        animate={{ y: [72, 6, -6, 4], opacity: [0, 1, 1, 0], scale: [1.12, 1, 0.96, 1.02] }}
        transition={{ duration: 1.05, delay: 0.42, times: [0, 0.34, 0.56, 1], ease: [0.22, 1, 0.36, 1] }}
      >
        <path
          d="M18 78 Q110 96 202 78 L184 52 L166 64 L148 20 L128 58 L110 38 L92 58 L72 20 L54 64 L36 52 Z"
          fill="#f1f5f9"
          stroke="#7f1d1d"
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <path d="M68 32 L72 20 L76 32 Z M144 32 L148 20 L152 32 Z" fill="#dc2626" />
      </motion.svg>

      {/* Three crimson claw slashes ripping diagonally */}
      <svg className="ww-cin-claw-svg" viewBox="0 0 220 220" fill="none">
        {[
          { d: 'M34 52 Q105 94 176 162', delay: 0.68 },
          { d: 'M56 32 Q126 84 192 146', delay: 0.74 },
          { d: 'M24 82 Q92 128 158 188', delay: 0.8 },
        ].map((slash, idx) => (
          <g key={idx}>
            <motion.path
              d={slash.d}
              stroke="#ef4444"
              strokeWidth="12"
              strokeLinecap="round"
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: [0, 1, 1], opacity: [0, 0.95, 0] }}
              transition={{ duration: 0.85, delay: slash.delay, times: [0, 0.35, 1] }}
            />
            <motion.path
              d={slash.d}
              stroke="#ffe4e6"
              strokeWidth="4"
              strokeLinecap="round"
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: [0, 1, 1], opacity: [0, 1, 0] }}
              transition={{ duration: 0.75, delay: slash.delay, times: [0, 0.35, 1] }}
            />
          </g>
        ))}
      </svg>

      {/* Crimson burst droplets */}
      {sparks.map((spark, idx) => (
        <motion.span
          key={idx}
          className="ww-cin-droplet ww-cin-droplet-blood"
          initial={{ x: 0, y: 0, scale: 0, opacity: 0 }}
          animate={{ x: spark.x, y: spark.y, scale: [0, 1.25, 0.3], opacity: [0, 1, 0] }}
          transition={{ duration: 0.65, delay: spark.delay, ease: 'easeOut' }}
        />
      ))}
    </div>
  );
}

function WitchPoisonOverlay() {
  const uid = useId();
  const poisonGradId = `${uid}-poison`;
  const shards = [
    { x: -72, y: -48, rotate: -140 },
    { x: 68, y: -56, rotate: 125 },
    { x: -82, y: 18, rotate: -95 },
    { x: 78, y: 26, rotate: 165 },
    { x: -34, y: -74, rotate: -65 },
    { x: 40, y: 64, rotate: 85 },
  ];
  const bubbles = [
    { x: -38, y: -62, delay: 0.96, size: 14 },
    { x: 26, y: -78, delay: 1.04, size: 18 },
    { x: -12, y: -92, delay: 1.12, size: 12 },
    { x: 46, y: -52, delay: 1.0, size: 15 },
    { x: -48, y: -24, delay: 1.08, size: 11 },
  ];

  return (
    <div className="ww-cin-fx-layer ww-cin-poison-fx" aria-hidden="true">
      {/* Flying Witch Poison Flask arcing from top-left onto the victim */}
      <motion.svg
        className="ww-cin-flask-svg"
        viewBox="0 0 96 112"
        fill="none"
        initial={{ x: -200, y: -96, rotate: -35, scale: 0.62, opacity: 0 }}
        animate={{
          x: [-200, -92, 0, 0],
          y: [-96, -148, -6, -6],
          rotate: [-35, 165, 395, 410],
          scale: [0.62, 1.08, 1.16, 1.24],
          opacity: [0, 1, 1, 0],
        }}
        transition={{
          duration: 0.62,
          delay: 0.32,
          times: [0, 0.5, 0.92, 1],
          ease: 'easeIn',
        }}
      >
        <defs>
          <radialGradient id={poisonGradId} cx="50%" cy="62%" r="45%">
            <stop offset="0%" stopColor="#a3e635" />
            <stop offset="55%" stopColor="#22c55e" />
            <stop offset="100%" stopColor="#6d28d9" />
          </radialGradient>
        </defs>
        {/* Cork */}
        <rect x="40" y="6" width="16" height="14" rx="3" fill="#92400e" stroke="#451a03" strokeWidth="2.5" />
        {/* Flask neck */}
        <path d="M36 18 H60 V36 L78 58 A32 32 0 1 1 18 58 L36 36 Z" fill="rgba(226,232,240,0.22)" stroke="#e9d5ff" strokeWidth="3.5" />
        {/* Bubbling poison liquid */}
        <path d="M24 62 Q48 52 72 62 A28 28 0 1 1 24 62 Z" fill={`url(#${poisonGradId})`} />
        {/* Tiny skull mark inside vial */}
        <circle cx="48" cy="74" r="7" fill="#ecfccb" opacity="0.9" />
        <circle cx="45.5" cy="73" r="1.5" fill="#1e1b4b" />
        <circle cx="50.5" cy="73" r="1.5" fill="#1e1b4b" />
        <rect x="45" y="79" width="6" height="3.5" rx="1" fill="#ecfccb" opacity="0.9" />
        {/* Glass specular glint */}
        <path d="M28 60 Q24 72 32 82" stroke="rgba(255,255,255,0.72)" strokeWidth="3" strokeLinecap="round" />
      </motion.svg>

      {/* Toxic splash shockwave ring */}
      <motion.div
        className="ww-cin-poison-splash"
        initial={{ scale: 0.18, opacity: 0 }}
        animate={{ scale: [0.18, 1.45, 1.85], opacity: [0, 0.95, 0] }}
        transition={{ duration: 0.75, delay: 0.88, ease: 'easeOut' }}
      />

      {/* Shattering glass shards */}
      {shards.map((shard, idx) => (
        <motion.span
          key={idx}
          className="ww-cin-glass-shard"
          initial={{ x: 0, y: 0, rotate: 0, opacity: 0, scale: 0.5 }}
          animate={{ x: shard.x, y: shard.y, rotate: shard.rotate, opacity: [0, 1, 0], scale: [0.5, 1.1, 0.4] }}
          transition={{ duration: 0.6, delay: 0.89, ease: 'easeOut' }}
        />
      ))}

      {/* Rising toxic bubbles */}
      {bubbles.map((b, idx) => (
        <motion.span
          key={idx}
          className="ww-cin-poison-bubble"
          style={{ width: b.size, height: b.size }}
          initial={{ x: b.x * 0.45, y: 20, scale: 0.3, opacity: 0 }}
          animate={{ x: b.x, y: b.y, scale: [0.3, 1.1, 0.7], opacity: [0, 0.95, 0] }}
          transition={{ duration: 1.05, delay: b.delay, ease: 'easeOut' }}
        />
      ))}

      {/* Toxic skull fume rising above victim */}
      <motion.svg
        className="ww-cin-poison-skull"
        viewBox="0 0 64 64"
        fill="none"
        initial={{ y: 12, scale: 0.5, opacity: 0 }}
        animate={{ y: -56, scale: [0.5, 1.12, 1.24], opacity: [0, 0.92, 0] }}
        transition={{ duration: 1.25, delay: 0.95, ease: 'easeOut' }}
      >
        <path
          d="M32 8 C18 8 10 18 10 30 C10 38 15 44 21 47 V54 H43 V47 C49 44 54 38 54 30 C54 18 46 8 32 8 Z"
          fill="#a3e635"
          stroke="#4c1d95"
          strokeWidth="3"
        />
        <circle cx="23" cy="30" r="5" fill="#1e1b4b" />
        <circle cx="41" cy="30" r="5" fill="#1e1b4b" />
        <path d="M29 40 L32 35 L35 40 Z" fill="#1e1b4b" />
        <line x1="27" y1="49" x2="27" y2="54" stroke="#1e1b4b" strokeWidth="2.5" />
        <line x1="32" y1="49" x2="32" y2="54" stroke="#1e1b4b" strokeWidth="2.5" />
        <line x1="37" y1="49" x2="37" y2="54" stroke="#1e1b4b" strokeWidth="2.5" />
      </motion.svg>
    </div>
  );
}

function VillageLynchOverlay() {
  return (
    <div className="ww-cin-fx-layer ww-cin-lynch-fx" aria-hidden="true">
      {/* Dropping hangman's rope noose */}
      <motion.svg
        className="ww-cin-noose-svg"
        viewBox="0 0 120 170"
        fill="none"
        initial={{ y: -120, opacity: 0 }}
        animate={{ y: [-120, 0, -6, 0], opacity: [0, 1, 1, 0.85] }}
        transition={{ duration: 0.95, delay: 0.35, ease: [0.22, 1, 0.36, 1] }}
      >
        <line x1="60" y1="0" x2="60" y2="62" stroke="#d9a05b" strokeWidth="7" strokeLinecap="round" />
        <rect x="52" y="54" width="16" height="22" rx="4" fill="#b77935" stroke="#5c3610" strokeWidth="2.5" />
        <line x1="52" y1="61" x2="68" y2="61" stroke="#5c3610" strokeWidth="2" />
        <line x1="52" y1="68" x2="68" y2="68" stroke="#5c3610" strokeWidth="2" />
        <ellipse cx="60" cy="112" rx="30" ry="38" stroke="#d9a05b" strokeWidth="7" />
      </motion.svg>

      {/* Crimson judgment slash */}
      <motion.div
        className="ww-cin-verdict-ring"
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: [0.4, 1.35, 1.55], opacity: [0, 0.9, 0] }}
        transition={{ duration: 0.7, delay: 0.78, ease: 'easeOut' }}
      />
    </div>
  );
}

function LoverHeartbreakOverlay() {
  return (
    <div className="ww-cin-fx-layer ww-cin-lover-fx" aria-hidden="true">
      {/* Left half of broken heart */}
      <motion.svg
        className="ww-cin-heart-half"
        viewBox="0 0 120 110"
        fill="none"
        initial={{ x: 0, y: 0, rotate: 0, scale: 0.6, opacity: 0 }}
        animate={{
          x: [0, 0, -24, -30],
          y: [0, -6, 14, 24],
          rotate: [0, 0, -18, -24],
          scale: [0.6, 1.08, 0.96, 0.85],
          opacity: [0, 1, 1, 0],
        }}
        transition={{ duration: 1.45, delay: 0.35, times: [0, 0.36, 0.72, 1] }}
      >
        <path
          d="M60 96 L52 72 L64 56 L53 40 L60 28 C48 10 18 12 14 38 C10 62 34 80 60 96 Z"
          fill="#f43f5e"
          stroke="#ffe4e6"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
      </motion.svg>

      {/* Right half of broken heart */}
      <motion.svg
        className="ww-cin-heart-half"
        viewBox="0 0 120 110"
        fill="none"
        initial={{ x: 0, y: 0, rotate: 0, scale: 0.6, opacity: 0 }}
        animate={{
          x: [0, 0, 24, 30],
          y: [0, -6, 14, 24],
          rotate: [0, 0, 18, 24],
          scale: [0.6, 1.08, 0.96, 0.85],
          opacity: [0, 1, 1, 0],
        }}
        transition={{ duration: 1.45, delay: 0.35, times: [0, 0.36, 0.72, 1] }}
      >
        <path
          d="M60 96 L52 72 L64 56 L53 40 L60 28 C72 10 102 12 106 38 C110 62 86 80 60 96 Z"
          fill="#e11d48"
          stroke="#ffe4e6"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
      </motion.svg>
    </div>
  );
}

function deathHeadline(cause: WerewolfStandardDeathCause, name: string): { title: string; subtitle: string; badge: string } {
  switch (cause) {
    case 'werewolf_attack':
      return {
        badge: 'BẦY SÓI TẤN CÔNG',
        title: `${name} bị Ma Sói cắn chết!`,
        subtitle: 'Móng vuốt và nanh sói đã cướp đi sinh mạng trong màn đêm.',
      };
    case 'witch_poison':
      return {
        badge: 'BÌNH ĐỘC PHÙ THỦY',
        title: `${name} trúng độc của Phù Thủy!`,
        subtitle: 'Bình độc vỡ tan ngay giữa vòng lửa trại.',
      };
    case 'village_lynch':
      return {
        badge: 'ÁN TREO CỔ',
        title: `${name} bị dân làng treo cổ!`,
        subtitle: 'Cả làng đã đưa ra phán quyết cuối cùng.',
      };
    case 'lover_heartbreak':
      return {
        badge: 'LỜI THỀ TÌNH NHÂN',
        title: `${name} chết theo Tình Nhân!`,
        subtitle: 'Trái tim tan vỡ khi người thương ngã xuống.',
      };
  }
}

function impactDelayForCause(cause: WerewolfStandardDeathCause): number {
  switch (cause) {
    case 'werewolf_attack':
      return 0.74;
    case 'witch_poison':
      return 0.92;
    case 'village_lynch':
      return 0.76;
    case 'lover_heartbreak':
      return 0.78;
  }
}

function StandardDeathScene({
  playerId,
  cause,
  revealedRole,
  name,
  pose,
}: {
  playerId: WerewolfPlayerId;
  cause: WerewolfStandardDeathCause;
  revealedRole: WerewolfRole | null;
  name: string;
  pose: TableSeatPose | null;
}) {
  const origin = originOffset(pose);
  const copy = deathHeadline(cause, name);
  const impactDelay = impactDelayForCause(cause);
  const aliveSrc = tableActorImage(playerId, 'q3front', true);
  const ghostSrc = tableActorImage(playerId, 'q3front', false);

  return (
    <motion.div
      className={`ww-cin-stage ww-cin-cause-${cause}`}
      data-cinematic-kind="death"
      data-cinematic-cause={cause}
      data-cinematic-player={playerId}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.94 }}
      transition={{ duration: 0.25 }}
    >
      <div className={`ww-cin-spotlight ww-cin-spotlight-${cause}`} aria-hidden="true" />

      {/* Impact screen pulse */}
      <motion.div
        className={`ww-cin-flash ww-cin-flash-${cause}`}
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0.75, 0] }}
        transition={{ duration: 0.45, delay: impactDelay }}
      />

      {/* Victim brought from their seat into the center */}
      <motion.div
        className="ww-cin-actor-flight"
        initial={{ x: origin.x, y: origin.y, scale: 0.46, opacity: 0 }}
        animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 210, damping: 22 }}
      >
        <motion.div
          className="ww-cin-victim-figure"
          initial={{ x: 0, rotate: 0, scale: 1 }}
          animate={{
            x: [0, -14, 12, -8, 4, 0],
            rotate: [0, -9, 8, -5, 2, 0],
            scale: [1, 1.05, 0.94, 0.97],
          }}
          transition={{ duration: 0.6, delay: impactDelay }}
        >
          {/* Living villager fades out on fatal blow */}
          <motion.img
            className="ww-cin-actor-img ww-cin-actor-alive"
            src={aliveSrc}
            alt=""
            initial={{ opacity: 1 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.32, delay: impactDelay + 0.08 }}
          />
          {/* Spectral ghost fades in and drifts slightly upward */}
          <motion.img
            className="ww-cin-actor-img ww-cin-actor-ghost"
            src={ghostSrc}
            alt=""
            initial={{ opacity: 0, y: 8, scale: 0.92 }}
            animate={{ opacity: 0.92, y: -4, scale: 1 }}
            transition={{ duration: 0.48, delay: impactDelay + 0.1 }}
          />
        </motion.div>

        {cause === 'werewolf_attack' && <WolfBiteOverlay />}
        {cause === 'witch_poison' && <WitchPoisonOverlay />}
        {cause === 'village_lynch' && <VillageLynchOverlay />}
        {cause === 'lover_heartbreak' && <LoverHeartbreakOverlay />}
      </motion.div>

      {/* Caption & optional revealed role */}
      <motion.div
        className="ww-cin-caption"
        role="status"
        initial={{ opacity: 0, y: 14, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.32, delay: 0.2 }}
      >
        <span className="ww-cin-badge">{copy.badge}</span>
        <strong className="ww-cin-title">{copy.title}</strong>
        <span className="ww-cin-subtitle">{copy.subtitle}</span>
        {revealedRole && (
          <motion.div
            className="ww-cin-revealed-role"
            initial={{ opacity: 0, y: 8, scale: 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.34, delay: impactDelay + 0.16 }}
          >
            <RoleCard role={revealedRole} size="xs" />
            <span>Vai trò: <strong>{ROLES[revealedRole].name}</strong></span>
          </motion.div>
        )}
      </motion.div>
    </motion.div>
  );
}

function HunterDrawScene({
  hunterId,
  hunterName,
  pose,
}: {
  hunterId: WerewolfPlayerId;
  hunterName: string;
  pose: TableSeatPose | null;
}) {
  const origin = originOffset(pose);
  const ghostSrc = tableActorImage(hunterId, 'q3front', false);

  return (
    <motion.div
      className="ww-cin-stage ww-cin-hunter-draw"
      data-cinematic-kind="hunter_draw"
      data-cinematic-player={hunterId}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.94 }}
      transition={{ duration: 0.25 }}
    >
      <div className="ww-cin-spotlight ww-cin-spotlight-hunter" aria-hidden="true" />

      <motion.div
        className="ww-cin-hunter-draw-hero"
        initial={{ x: origin.x * 0.35, y: origin.y * 0.35, scale: 0.78, opacity: 0 }}
        animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 220, damping: 22 }}
      >
        <div className="ww-cin-hunter-actor-wrap">
          <img className="ww-cin-actor-img ww-cin-actor-ghost" src={ghostSrc} alt="" />
          <motion.div
            className="ww-cin-hunter-card-pop"
            initial={{ opacity: 0, x: -20, rotate: -14, scale: 0.7 }}
            animate={{ opacity: 1, x: 0, rotate: -6, scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 18, delay: 0.14 }}
          >
            <RoleCard role="hunter" size="xs" />
          </motion.div>
        </div>

        {/* Hunter whips out the gun from holster into ready aim */}
        <motion.div
          className="ww-cin-gun-draw-wrap"
          initial={{ x: -72, y: 58, rotate: 54, scale: 0.5, opacity: 0 }}
          animate={{ x: [-72, 18, 12], y: [58, -10, -4], rotate: [54, -14, -7], scale: [0.5, 1.15, 1.08], opacity: [0, 1, 1] }}
          transition={{ duration: 0.68, delay: 0.26, times: [0, 0.72, 1], ease: [0.22, 1, 0.36, 1] }}
        >
          <HuntingGunSvg />

          {/* Metallic barrel glint */}
          <motion.span
            className="ww-cin-gun-glint"
            aria-hidden="true"
            initial={{ x: -34, opacity: 0 }}
            animate={{ x: 96, opacity: [0, 1, 0] }}
            transition={{ duration: 0.45, delay: 0.78, ease: 'easeInOut' }}
          />

          {/* Hammer cocking starburst */}
          <motion.span
            className="ww-cin-cock-spark"
            aria-hidden="true"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: [0, 1.4, 0], opacity: [0, 1, 0] }}
            transition={{ duration: 0.36, delay: 0.7 }}
          />
        </motion.div>

        {/* Aiming reticle appearing ahead of barrel */}
        <motion.svg
          className="ww-cin-draw-reticle"
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
          initial={{ scale: 1.6, rotate: -45, opacity: 0 }}
          animate={{ scale: [1.6, 0.96, 1.04, 1], rotate: [-45, 0, 0, 0], opacity: [0, 0.95, 0.95, 0.9] }}
          transition={{ duration: 0.75, delay: 0.75 }}
        >
          <circle cx="32" cy="32" r="20" stroke="#ff5c6c" strokeWidth="2.5" strokeDasharray="8 5" />
          <circle cx="32" cy="32" r="4" fill="#ff5c6c" />
          <line x1="32" y1="4" x2="32" y2="18" stroke="#ff5c6c" strokeWidth="2.5" />
          <line x1="32" y1="46" x2="32" y2="60" stroke="#ff5c6c" strokeWidth="2.5" />
          <line x1="4" y1="32" x2="18" y2="32" stroke="#ff5c6c" strokeWidth="2.5" />
          <line x1="46" y1="32" x2="60" y2="32" stroke="#ff5c6c" strokeWidth="2.5" />
        </motion.svg>
      </motion.div>

      <motion.div
        className="ww-cin-caption"
        role="status"
        initial={{ opacity: 0, y: 14, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.3, delay: 0.2 }}
      >
        <span className="ww-cin-badge">PHẢN CÔNG THỢ SĂN</span>
        <strong className="ww-cin-title">Thợ Săn {hunterName} rút súng!</strong>
        <span className="ww-cin-subtitle">Đang lên đạn chọn một người kéo theo…</span>
      </motion.div>
    </motion.div>
  );
}

function HunterShootScene({
  hunterId,
  hunterName,
  targetId,
  targetName,
  revealedRole,
  targetPose,
}: {
  hunterId: WerewolfPlayerId | null;
  hunterName: string | null;
  targetId: WerewolfPlayerId;
  targetName: string;
  revealedRole: WerewolfRole | null;
  targetPose: TableSeatPose | null;
}) {
  const targetOrigin = originOffset(targetPose);
  const hunterGhostSrc = tableActorImage(hunterId ?? 0, 'q3front', false);
  const targetAliveSrc = tableActorImage(targetId, 'q3front', true);
  const targetGhostSrc = tableActorImage(targetId, 'q3front', false);

  const impactSparks = [
    { x: 54, y: -38 },
    { x: 66, y: 12 },
    { x: 44, y: 46 },
    { x: -24, y: -48 },
    { x: -18, y: 42 },
  ];

  return (
    <motion.div
      className="ww-cin-stage ww-cin-hunter-shoot"
      data-cinematic-kind="hunter_shoot"
      data-cinematic-player={targetId}
      data-cinematic-hunter={hunterId ?? undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.94 }}
      transition={{ duration: 0.25 }}
    >
      <div className="ww-cin-spotlight ww-cin-spotlight-hunter" aria-hidden="true" />

      {/* Gunshot impact flash */}
      <motion.div
        className="ww-cin-flash ww-cin-flash-hunter"
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0.82, 0] }}
        transition={{ duration: 0.38, delay: 0.66 }}
      />

      <div className="ww-cin-duel-row">
        {/* Left: Hunter aiming & firing gun */}
        <motion.div
          className="ww-cin-shooter-col"
          initial={{ x: -70, opacity: 0, scale: 0.85 }}
          animate={{ x: 0, opacity: 1, scale: 1 }}
          transition={{ type: 'spring', stiffness: 240, damping: 22 }}
        >
          <div className="ww-cin-shooter-actor">
            <img className="ww-cin-actor-img ww-cin-actor-ghost" src={hunterGhostSrc} alt="" />
            <span className="ww-cin-duel-tag">{hunterName ?? 'Thợ Săn'}</span>
          </div>

          <motion.div
            className="ww-cin-gun-fire-wrap"
            initial={{ rotate: 0, x: 0 }}
            animate={{
              x: [0, 0, -18, 3, 0],
              rotate: [0, 0, -17, 3, 0],
            }}
            transition={{ duration: 0.55, delay: 0.52, times: [0, 0.16, 0.34, 0.68, 1] }}
          >
            <HuntingGunSvg />

            {/* Blazing muzzle flash */}
            <motion.svg
              className="ww-cin-muzzle-flash"
              viewBox="0 0 80 80"
              fill="none"
              aria-hidden="true"
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: [0, 1.35, 0.9, 0], opacity: [0, 1, 0.9, 0] }}
              transition={{ duration: 0.28, delay: 0.6 }}
            >
              <path
                d="M6 40 L28 30 L18 10 L42 26 L68 18 L52 40 L76 46 L50 52 L60 72 L36 56 L16 66 L26 48 Z"
                fill="#fde047"
                stroke="#f97316"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              <circle cx="34" cy="40" r="10" fill="#ffffff" />
            </motion.svg>

            {/* Gunsmoke puff */}
            <motion.span
              className="ww-cin-gun-smoke"
              aria-hidden="true"
              initial={{ x: 0, y: 0, scale: 0.4, opacity: 0 }}
              animate={{ x: 24, y: -38, scale: [0.4, 1.4, 2.1], opacity: [0, 0.65, 0] }}
              transition={{ duration: 0.95, delay: 0.66, ease: 'easeOut' }}
            />
          </motion.div>
        </motion.div>

        {/* Center: Bullet tracer streaking across */}
        <div className="ww-cin-bullet-lane" aria-hidden="true">
          <motion.div
            className="ww-cin-bullet-tracer"
            initial={{ scaleX: 0, opacity: 0 }}
            animate={{ scaleX: [0, 1, 1], opacity: [0, 1, 0] }}
            transition={{ duration: 0.26, delay: 0.62, times: [0, 0.45, 1] }}
          />
          <motion.div
            className="ww-cin-bullet-slug"
            initial={{ x: '-45%', opacity: 0, scale: 0.8 }}
            animate={{ x: ['-45%', '0%', '45%', '52%'], opacity: [0, 1, 1, 0], scale: [0.8, 1.25, 1.1, 0.9] }}
            transition={{ duration: 0.2, delay: 0.61, times: [0, 0.25, 0.85, 1], ease: 'linear' }}
          />
        </div>

        {/* Right: Target brought to center, locked in crosshair, shot & killed */}
        <motion.div
          className="ww-cin-target-col"
          initial={{ x: targetOrigin.x * 0.65, y: targetOrigin.y * 0.65, scale: 0.55, opacity: 0 }}
          animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 220, damping: 22 }}
        >
          <motion.div
            className="ww-cin-target-actor"
            initial={{ x: 0, rotate: 0, scale: 1 }}
            animate={{
              x: [0, 26, 18, 20],
              rotate: [0, 16, 12, 14],
              scale: [1, 1.04, 0.92, 0.94],
            }}
            transition={{ duration: 0.55, delay: 0.78, ease: [0.22, 1, 0.36, 1] }}
          >
            <motion.img
              className="ww-cin-actor-img ww-cin-actor-alive"
              src={targetAliveSrc}
              alt=""
              initial={{ opacity: 1 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.25, delay: 0.82 }}
            />
            <motion.img
              className="ww-cin-actor-img ww-cin-actor-ghost"
              src={targetGhostSrc}
              alt=""
              initial={{ opacity: 0, y: 8, scale: 0.92 }}
              animate={{ opacity: 0.92, y: -4, scale: 1 }}
              transition={{ duration: 0.42, delay: 0.84 }}
            />

            {/* Locking crosshair reticle */}
            <motion.svg
              className="ww-cin-target-crosshair"
              viewBox="0 0 96 96"
              fill="none"
              aria-hidden="true"
              initial={{ scale: 1.85, rotate: 55, opacity: 0 }}
              animate={{
                scale: [1.85, 0.96, 1, 1.3],
                rotate: [55, 0, 0, 15],
                opacity: [0, 1, 1, 0],
              }}
              transition={{ duration: 0.88, delay: 0.12, times: [0, 0.45, 0.74, 1] }}
            >
              <circle cx="48" cy="48" r="30" stroke="#ef4444" strokeWidth="3.5" />
              <circle cx="48" cy="48" r="6" fill="#ef4444" />
              <line x1="48" y1="6" x2="48" y2="26" stroke="#ef4444" strokeWidth="3.5" />
              <line x1="48" y1="70" x2="48" y2="90" stroke="#ef4444" strokeWidth="3.5" />
              <line x1="6" y1="48" x2="26" y2="48" stroke="#ef4444" strokeWidth="3.5" />
              <line x1="70" y1="48" x2="90" y2="48" stroke="#ef4444" strokeWidth="3.5" />
            </motion.svg>

            {/* Impact shockwave & burst */}
            <motion.div
              className="ww-cin-bullet-impact"
              aria-hidden="true"
              initial={{ scale: 0.2, opacity: 0 }}
              animate={{ scale: [0.2, 1.55, 1.9], opacity: [0, 1, 0] }}
              transition={{ duration: 0.52, delay: 0.76, ease: 'easeOut' }}
            />

            {impactSparks.map((spark, idx) => (
              <motion.span
                key={idx}
                className="ww-cin-droplet ww-cin-droplet-spark"
                initial={{ x: 0, y: 0, scale: 0, opacity: 0 }}
                animate={{ x: spark.x, y: spark.y, scale: [0, 1.3, 0.2], opacity: [0, 1, 0] }}
                transition={{ duration: 0.55, delay: 0.78, ease: 'easeOut' }}
              />
            ))}
          </motion.div>
          <span className="ww-cin-duel-tag ww-cin-duel-tag-victim">{targetName}</span>
        </motion.div>
      </div>

      <motion.div
        className="ww-cin-caption"
        role="status"
        initial={{ opacity: 0, y: 14, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.3, delay: 0.24 }}
      >
        <span className="ww-cin-badge">PHÁT SÚNG QUYẾT ĐỊNH</span>
        <strong className="ww-cin-title">
          {hunterName ? `Thợ Săn ${hunterName} bắn hạ ${targetName}!` : `${targetName} bị Thợ Săn bắn hạ!`}
        </strong>
        <span className="ww-cin-subtitle">Một phát đạn chí mạng kết liễu mục tiêu ngay lập tức.</span>
        {revealedRole && (
          <motion.div
            className="ww-cin-revealed-role"
            initial={{ opacity: 0, y: 8, scale: 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.34, delay: 0.94 }}
          >
            <RoleCard role={revealedRole} size="xs" />
            <span>Vai trò: <strong>{ROLES[revealedRole].name}</strong></span>
          </motion.div>
        )}
      </motion.div>
    </motion.div>
  );
}

export default function DeathCinematic({ item, seats, getPose }: DeathCinematicProps) {
  return (
    <div className="ww-cinematic-layer" aria-live="polite">
      <AnimatePresence>
        {item?.kind === 'death' && (
          <StandardDeathScene
            key={item.id}
            playerId={item.playerId}
            cause={item.cause}
            revealedRole={item.revealedRole}
            name={seatName(seats, item.playerId)}
            pose={getPose(item.playerId)}
          />
        )}
        {item?.kind === 'hunter_draw' && (
          <HunterDrawScene
            key={item.id}
            hunterId={item.hunterId}
            hunterName={seatName(seats, item.hunterId)}
            pose={getPose(item.hunterId)}
          />
        )}
        {item?.kind === 'hunter_shoot' && (
          <HunterShootScene
            key={item.id}
            hunterId={item.hunterId}
            hunterName={item.hunterId !== null ? seatName(seats, item.hunterId) : null}
            targetId={item.targetId}
            targetName={seatName(seats, item.targetId)}
            revealedRole={item.revealedRole}
            targetPose={getPose(item.targetId)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

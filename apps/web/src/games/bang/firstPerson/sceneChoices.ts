import type { CardId, DrawSource, PublicPlayer, SpectatorView } from '../../../generated/protocol';
import { has } from '../actions';
import { cardFace } from '../cardCatalog';
import { cards } from '../i18n';

export type SceneChoice = {
  key: string;
  card: CardId | null;
  label: string;
  picked?: boolean;
  caption?: string;
  pick?: () => void;
  receive?: () => void;
  atSeat?: number;
  quickSeat?: number;
  storeSlot?: number;
  handSlot?: number;
};

export function drawSourceChoices(table: SpectatorView, actor: PublicPlayer, seatName: (id: number) => string) {
  const options: (SceneChoice & { source: DrawSource; disabled?: boolean })[] = [
    { key: 'deck', card: null, label: 'Rút từ bộ rút', source: 'deck' },
  ];
  if (has(actor, 'pedro_ramirez')) options.push({
    key: 'discard', card: table.discard_top, label: `Lấy lá trên chồng bỏ (${table.discard_count} lá)`,
    caption: 'Chồng bỏ', source: 'discard', disabled: table.discard_count === 0,
  });
  if (has(actor, 'jesse_jones')) for (const player of table.players) {
    if (player.alive && player.id !== actor.id) options.push({
      key: `hand-${player.id}`, card: null, label: `Lấy từ tay ${seatName(player.id)} (${player.hand_count} lá)`,
      caption: seatName(player.id), source: { player: player.id }, disabled: player.hand_count === 0,
    });
  }
  if (has(actor, 'pat_brennan')) for (const player of table.players) {
    if (!player.alive) continue;
    for (const card of player.in_play) {
      const face = cardFace(card);
      if (face) options.push({
        key: `${player.id}:${card}`, card,
        label: `Lấy ${cards[face.kind].name} (${face.rank}${face.suit}) trước mặt ${seatName(player.id)}${player.id === actor.id ? ' (bạn)' : ''}`,
        caption: seatName(player.id), source: { in_play: { player: player.id, card } },
      });
    }
  }
  return options;
}

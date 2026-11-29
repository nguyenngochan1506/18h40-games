import type { CardId, CardKind, CardSelection } from '../../generated/protocol';
import type { ActionDraft } from './actions';
import { actionMode, brawlTargets, discardCount, docTargets, greenPickable, greenTargets, has, isAffect, joseCards, needsExtra, needsTarget, pickableHand, playKind, playTargets } from './actions';
import { cardFace } from './cardCatalog';
import { selectGameView } from './state';
import type { BangSnapshot } from './types';

export const takesHandSlot = (kind: CardKind) => !['cat_balou', 'brawl', 'can_can'].includes(kind);

export function tableDecision(game: BangSnapshot, draft: ActionDraft, locked: boolean) {
  const { table, you, hand, skillUses } = selectGameView(game.view);
  const own = table.players.find(player => player.id === you);
  const seatPicks = new Map<number, { hand: number; cards: CardId[]; selected: CardSelection | null; pick: (selection: CardSelection) => ActionDraft }>();
  const mode = actionMode(game);
  const played = mode === 'turn' ? draft.card : null;
  const extra = played !== null && needsExtra(game, played);
  const doc = mode === 'turn' && draft.panel === 'skills' && !!own && has(own, 'doc_holyday') && !skillUses?.doc_holyday;
  const jose = mode === 'turn' && draft.panel === 'skills' ? joseCards(game) : [];
  const discarded = draft.healing || draft.discarding || doc;
  const amount = draft.healing || doc ? 2 : draft.discarding ? discardCount(game) : extra || jose.length ? 1 : 0;
  const picked = discarded ? draft.discard : draft.extra === null ? [] : [draft.extra];
  const candidates = hand.filter(card => extra ? card !== played : discarded || jose.includes(card));
  const canDiscard = (card: CardId) => !locked && amount > 0 && candidates.includes(card) && (picked.includes(card) || picked.length < amount || !discarded);
  const discard = (card: CardId, toggle: boolean): ActionDraft => {
    if (!canDiscard(card)) return draft;
    if (!discarded) return { ...draft, extra: toggle && draft.extra === card ? null : card };
    const next = picked.includes(card) ? (toggle ? picked.filter(id => id !== card) : picked) : [...picked, card];
    return { ...draft, discard: next, doc: doc || draft.doc,
      target: doc && !docTargets(game, next).some(player => player.id === draft.target) ? null : draft.target };
  };
  const green = draft.green;
  const greenAffect = green !== null && ['can_can', 'conestoga'].includes(cardFace(green)?.kind ?? '');
  const affect = played !== null && isAffect(game, played);
  const brawl = played !== null && playKind(game, played) === 'brawl';
  const targets = doc ? docTargets(game, draft.discard) : green !== null ? greenTargets(game, green) :
    played !== null && needsTarget(game, played) ? playTargets(game, played) : [];
  if (!locked && mode === 'turn' && !draft.healing && !draft.discarding) {
    if (brawl) for (const player of brawlTargets(game)) seatPicks.set(player.id, {
      hand: player.hand_count, cards: player.in_play, selected: draft.brawl[player.id] ?? null,
      pick: selection => ({ ...draft, brawl: { ...draft.brawl, [player.id]: selection } }),
    });
    if (affect || greenAffect) for (const player of targets) {
      const options = greenAffect ? greenPickable(game, green!, player) :
        { hand: pickableHand(game, played!, player), table: player.in_play };
      seatPicks.set(player.id, {
        hand: options.hand, cards: options.table, selected: draft.target === player.id ? draft.selection : null,
        pick: selection => ({ ...draft, target: player.id, selection }),
      });
    }
  }
  const pickTarget = (id: number) => ({ ...draft, target: id, selection: draft.target === id ? draft.selection : null, doc: doc || draft.doc });
  const expectsTarget = doc || played !== null && needsTarget(game, played);
  return { amount, picked, canDiscard, discard, doc, brawl, affect: affect || greenAffect, expectsTarget, seatPicks, targets, pickTarget };
}

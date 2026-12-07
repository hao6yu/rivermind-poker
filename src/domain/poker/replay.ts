import type { ActionRecord, Card, GameState, PlayerId, Street } from './types';

export interface ReplayStep {
  sequence: number;
  kind: 'start' | 'deal' | 'action' | 'outcome';
  street: Street;
  actor: PlayerId | null;
  action: ActionRecord['type'] | null;
  amount: number;
  currentBetBefore: number;
  board: Card[];
  pot: number;
  heroStack: number;
  villainStack: number;
  heroDecisionSequence: number | null;
  revealVillain: boolean;
}

function stacksBefore(record: ActionRecord): { hero: number; villain: number } {
  return record.player === 'hero'
    ? {
        hero: record.decisionContext.playerStackBefore,
        villain: record.decisionContext.opponentStackBefore,
      }
    : {
        hero: record.decisionContext.opponentStackBefore,
        villain: record.decisionContext.playerStackBefore,
      };
}

function chipsAtStart(game: GameState, firstRecord: ActionRecord | undefined): {
  hero: number;
  villain: number;
  pot: number;
} {
  if (firstRecord) {
    return { ...stacksBefore(firstRecord), pot: firstRecord.decisionContext.potBefore };
  }

  const { hero, villain } = game.players;
  const { outcome } = game;
  if (!outcome?.showdown) {
    return { hero: hero.stack, villain: villain.stack, pot: outcome?.potWon ?? game.pot };
  }

  // A blind all-in can run out the board without recording an action.
  // Reverse the payout and any unmatched blind to recover the post-blind chip counts.
  const stacks = { hero: 0, villain: 0 };
  const halfPot = Math.floor(outcome.potWon / 2);
  for (const player of [hero, villain]) {
    if (player.allIn) continue;
    let payout = 0;
    if (outcome.winner === player.id) payout = outcome.potWon;
    if (outcome.winner === 'tie') payout = player.id === game.button ? outcome.potWon - halfPot : halfPot;
    const blind = player.id === game.button ? game.smallBlind : game.bigBlind;
    const refund = Math.max(0, Math.round(blind)) - player.totalCommitted;
    stacks[player.id] = player.stack - payout - refund;
  }
  return { ...stacks, pot: hero.stack + villain.stack - stacks.hero - stacks.villain };
}

function sameBoard(left: readonly Card[], right: readonly Card[]): boolean {
  return left.length === right.length
    && left.every((card, index) => {
      const other = right[index];
      return other !== undefined && card.rank === other.rank && card.suit === other.suit;
    });
}

function streetForBoard(board: readonly Card[]): Street {
  if (board.length >= 5) return 'river';
  if (board.length === 4) return 'turn';
  if (board.length >= 3) return 'flop';
  return 'preflop';
}

export function buildReplaySteps(game: GameState): ReplayStep[] {
  const firstRecord = game.history[0];
  const firstChips = chipsAtStart(game, firstRecord);
  const firstBoard = firstRecord?.decisionContext.board ?? [];
  const steps: ReplayStep[] = [{
    sequence: 0,
    kind: 'start',
    street: streetForBoard(firstBoard),
    actor: null,
    action: null,
    amount: 0,
    currentBetBefore: firstRecord?.decisionContext.currentBet ?? 0,
    board: [...firstBoard],
    pot: firstChips.pot,
    heroStack: firstChips.hero,
    villainStack: firstChips.villain,
    heroDecisionSequence: null,
    revealVillain: false,
  }];

  let previousBoard = [...firstBoard];
  let currentPot = firstChips.pot;
  let currentHeroStack = firstChips.hero;
  let currentVillainStack = firstChips.villain;
  let heroDecisionSequence = 0;

  function addDeal(street: Street, board: Card[]): void {
    steps.push({
      sequence: steps.length,
      kind: 'deal',
      street,
      actor: null,
      action: null,
      amount: 0,
      currentBetBefore: 0,
      board,
      pot: currentPot,
      heroStack: currentHeroStack,
      villainStack: currentVillainStack,
      heroDecisionSequence: null,
      revealVillain: false,
    });
  }

  for (const record of game.history) {
    const before = stacksBefore(record);
    if (!sameBoard(previousBoard, record.decisionContext.board)) {
      previousBoard = record.decisionContext.board;
      currentPot = record.decisionContext.potBefore;
      currentHeroStack = before.hero;
      currentVillainStack = before.villain;
      addDeal(record.street, [...previousBoard]);
    }

    const chipsPaid = Math.max(0, record.potAfter - record.decisionContext.potBefore);
    currentHeroStack = before.hero - (record.player === 'hero' ? chipsPaid : 0);
    currentVillainStack = before.villain - (record.player === 'villain' ? chipsPaid : 0);
    currentPot = record.potAfter;
    if (record.player === 'hero') heroDecisionSequence += 1;
    steps.push({
      sequence: steps.length,
      kind: 'action',
      street: record.street,
      actor: record.player,
      action: record.type,
      amount: record.amount,
      currentBetBefore: record.decisionContext.currentBet,
      board: [...record.decisionContext.board],
      pot: currentPot,
      heroStack: currentHeroStack,
      villainStack: currentVillainStack,
      heroDecisionSequence: record.player === 'hero' ? heroDecisionSequence : null,
      revealVillain: false,
    });
  }

  // The engine can deal multiple streets after the last recorded action.
  for (let cardCount = Math.max(3, previousBoard.length + 1); cardCount <= game.board.length; cardCount += 1) {
    const board = game.board.slice(0, cardCount);
    addDeal(streetForBoard(board), board);
  }

  if (game.outcome) {
    steps.push({
      sequence: steps.length,
      kind: 'outcome',
      street: 'complete',
      actor: game.outcome.winner === 'tie' ? null : game.outcome.winner,
      action: null,
      amount: 0,
      currentBetBefore: 0,
      board: [...game.board],
      pot: game.outcome.potWon,
      heroStack: game.players.hero.stack,
      villainStack: game.players.villain.stack,
      heroDecisionSequence: null,
      revealVillain: game.outcome.showdown,
    });
  }

  return steps;
}

export function replayStepForHeroDecision(steps: readonly ReplayStep[], decisionSequence: number): number {
  if (decisionSequence <= 0) return Math.max(0, steps.length - 1);
  const index = steps.findIndex((step) => step.heroDecisionSequence === decisionSequence);
  return index >= 0 ? index : Math.max(0, steps.length - 1);
}

import { describe, expect, it } from 'vitest';

import { seededRandom } from '../cards';
import { applyAction, createHand } from '../engine';
import { buildReplaySteps, replayStepForHeroDecision } from '../replay';

describe('hand replay timeline', () => {
  it('reconstructs actions, street deals, chip movement, and showdown visibility', () => {
    let game = createHand({ button: 'hero', random: seededRandom(10) });
    game = applyAction(game, 'hero', { type: 'call' });
    game = applyAction(game, 'villain', { type: 'check' });
    for (let street = 0; street < 3; street += 1) {
      game = applyAction(game, 'villain', { type: 'check' });
      game = applyAction(game, 'hero', { type: 'check' });
    }

    const steps = buildReplaySteps(game);
    expect(steps.filter((step) => step.kind === 'deal')).toHaveLength(3);
    expect(steps.filter((step) => step.kind === 'action')).toHaveLength(game.history.length);
    expect(steps[1]).toMatchObject({
      kind: 'action',
      actor: 'hero',
      action: 'call',
      pot: 40,
      heroStack: 980,
      heroDecisionSequence: 1,
    });
    expect(steps.at(-1)).toMatchObject({ kind: 'outcome', revealVillain: true, street: 'complete' });
    expect(replayStepForHeroDecision(steps, 3)).toBe(
      steps.findIndex((step) => step.heroDecisionSequence === 3),
    );
  });

  it('reveals the flop, turn, and river in order after a preflop all-in', () => {
    let game = createHand({ heroStack: 100, villainStack: 140, random: seededRandom(12) });
    game = applyAction(game, 'hero', { type: 'raise', amount: 100 });
    game = applyAction(game, 'villain', { type: 'call' });

    const steps = buildReplaySteps(game);
    expect(steps.map(({ kind, street }) => [kind, street])).toEqual([
      ['start', 'preflop'],
      ['action', 'preflop'],
      ['action', 'preflop'],
      ['deal', 'flop'],
      ['deal', 'turn'],
      ['deal', 'river'],
      ['outcome', 'complete'],
    ]);
    expect(steps.slice(3, 6)).toMatchObject([3, 4, 5].map((cardCount) => ({
      board: game.board.slice(0, cardCount),
      pot: 200,
      heroStack: 0,
      villainStack: 40,
      heroDecisionSequence: null,
    })));
    expect(steps.map((step) => step.revealVillain)).toEqual([
      false, false, false, false, false, false, true,
    ]);
    expect(steps[6]).toMatchObject({
      actor: game.outcome?.winner === 'tie' ? null : game.outcome?.winner,
      board: game.board,
      pot: 200,
      heroStack: game.players.hero.stack,
      villainStack: game.players.villain.stack,
    });
  });

  it('deals the flop once and preserves actions and bookmarks through a flop all-in', () => {
    let game = createHand({ heroStack: 100, villainStack: 60, random: seededRandom(13) });
    game = applyAction(game, 'hero', { type: 'call' });
    game = applyAction(game, 'villain', { type: 'check' });
    game = applyAction(game, 'villain', { type: 'check' });
    game = applyAction(game, 'hero', { type: 'raise', amount: 80 });
    game = applyAction(game, 'villain', { type: 'call' });

    const steps = buildReplaySteps(game);
    expect(steps.filter((step) => step.kind === 'deal').map(({ street, board }) => ({ street, board })))
      .toEqual([
        { street: 'flop', board: game.board.slice(0, 3) },
        { street: 'turn', board: game.board.slice(0, 4) },
        { street: 'river', board: game.board },
      ]);
    expect(steps.filter((step) => step.kind === 'action')).toMatchObject(game.history.map((record) => ({
      actor: record.player,
      action: record.type,
      amount: record.amount,
      street: record.street,
      board: record.decisionContext.board,
      currentBetBefore: record.decisionContext.currentBet,
      pot: record.potAfter,
    })));
    expect(replayStepForHeroDecision(steps, 1)).toBe(1);
    expect(replayStepForHeroDecision(steps, 2)).toBe(5);
    expect(steps.slice(-3, -1)).toMatchObject(['turn', 'river'].map((street) => ({
      kind: 'deal', street, pot: 160, heroStack: 0, villainStack: 0, revealVillain: false,
    })));
    expect(steps.at(-1)).toMatchObject({
      kind: 'outcome',
      pot: 120,
      heroStack: game.players.hero.stack,
      villainStack: game.players.villain.stack,
      revealVillain: true,
    });
  });

  it('keeps the full unequal-stack pot on every deal until the outcome settles it', () => {
    let game = createHand({
      button: 'hero',
      heroStack: 200,
      villainStack: 120,
      random: seededRandom(4),
    });
    game = applyAction(game, 'hero', { type: 'raise', amount: 200 });
    game = applyAction(game, 'villain', { type: 'call' });

    const steps = buildReplaySteps(game);
    const deals = steps.filter((step) => step.kind === 'deal');

    expect(game.history.at(-1)?.potAfter).toBe(320);
    expect(deals.map(({ street, pot, heroStack, villainStack }) => ({
      street, pot, heroStack, villainStack,
    }))).toEqual([
      { street: 'flop', pot: 320, heroStack: 0, villainStack: 0 },
      { street: 'turn', pot: 320, heroStack: 0, villainStack: 0 },
      { street: 'river', pot: 320, heroStack: 0, villainStack: 0 },
    ]);
    expect(steps.at(-1)).toMatchObject({
      kind: 'outcome',
      pot: 240,
      heroStack: game.players.hero.stack,
      villainStack: game.players.villain.stack,
      revealVillain: true,
    });
  });

  it('reconstructs chips when posting the blinds triggers a runout without actions', () => {
    const game = createHand({ heroStack: 10, villainStack: 100, random: seededRandom(14) });

    const steps = buildReplaySteps(game);
    expect(game.history).toEqual([]);
    expect(steps.map(({ kind, street }) => [kind, street])).toEqual([
      ['start', 'preflop'],
      ['deal', 'flop'],
      ['deal', 'turn'],
      ['deal', 'river'],
      ['outcome', 'complete'],
    ]);
    expect(steps.slice(0, -1)).toMatchObject([0, 3, 4, 5].map((cardCount) => ({
      board: game.board.slice(0, cardCount),
      pot: 30,
      heroStack: 0,
      villainStack: 80,
      revealVillain: false,
    })));
    expect(steps.at(-1)).toMatchObject({
      kind: 'outcome',
      pot: 20,
      heroStack: game.players.hero.stack,
      villainStack: game.players.villain.stack,
      revealVillain: true,
    });
  });

  it('keeps hidden cards concealed when a hand ends by folding', () => {
    const game = applyAction(
      createHand({ button: 'hero', random: seededRandom(9) }),
      'hero',
      { type: 'fold' },
    );

    const steps = buildReplaySteps(game);
    expect(steps.some((step) => step.kind === 'deal' || step.revealVillain)).toBe(false);
    expect(steps.at(-1)).toMatchObject({ kind: 'outcome', revealVillain: false });
  });

  it('keeps hidden cards concealed when a player folds to an all-in raise', () => {
    let game = createHand({ heroStack: 100, random: seededRandom(9) });
    game = applyAction(game, 'hero', { type: 'raise', amount: 100 });
    game = applyAction(game, 'villain', { type: 'fold' });

    const steps = buildReplaySteps(game);
    expect(steps.some((step) => step.kind === 'deal' || step.revealVillain)).toBe(false);
    expect(steps.at(-1)).toMatchObject({ kind: 'outcome', revealVillain: false });
  });
});

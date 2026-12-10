import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { UnifiedPrediction } from '../types/api.ts';
import {
  blocksFor,
  cardExact,
  cardMultigol,
  deriveFromThreeWay,
  exactGrid,
  goalScaleMax,
  ladderRows,
  multigolBands,
  pctLabel,
  threeWay,
} from '../utils/marketDisplay.ts';

function pred(type: string, pick: string, probs: [string, string, number][], line: number | null = null): UnifiedPrediction {
  return {
    id: `${type}_${line ?? ''}_${pick}`,
    probabilities: probs.map(([key, label, value]) => ({ key, label, value })),
    prediction: { type, line, selection: { id: pick, name: pick }, confidence: 0.5 },
  } as unknown as UnifiedPrediction;
}

test('percentuali con la virgola per un decimale', () => {
  assert.equal(pctLabel(0.125, 1), '12,5%');
  assert.equal(pctLabel(0.4649), '46%');
});

test('risultato esatto: il più probabile, poi fino a 10 e in coda Altro', () => {
  const scores: [string, string, number][] = [
    ['1-1', '1-1', 0.125], ['1-0', '1-0', 0.119], ['2-1', '2-1', 0.091], ['2-0', '2-0', 0.086], ['0-1', '0-1', 0.086],
    ['0-0', '0-0', 0.082], ['1-2', '1-2', 0.066], ['2-2', '2-2', 0.048], ['0-2', '0-2', 0.045], ['3-1', '3-1', 0.044],
    ['3-0', '3-0', 0.03], ['ALTRO', 'Altro risultato', 0.178],
  ];
  const g = exactGrid(pred('risultato_esatto', '1-1', scores));
  assert.equal(g.top?.key, '1-1');
  assert.equal(g.rest.length, 9);
  assert.ok(!g.rest.some((p) => p.key === '3-0'));
  assert.equal(g.other?.key, 'ALTRO');
});

test('multigol: fasce in ordine e scala dei gol', () => {
  const bands = multigolBands(
    pred('multigol', '1-3', [['3-5', 'Multigol 3-5', 0.41], ['1-2', 'Multigol 1-2', 0.46], ['1-3', 'Multigol 1-3', 0.68], ['x', 'x', 0.1]]),
  );
  assert.deepEqual(bands.map((b) => b.key), ['1-2', '1-3', '3-5']);
  assert.equal(goalScaleMax(bands), 6);
});

test('1X2: Draw No Bet e doppia chance solo con tutte e tre le probabilità', () => {
  assert.equal(threeWay(pred('h2h', 'home', [['home', 'Inter', 0.714]])), null);
  const t = threeWay(pred('h2h', 'home', [['home', 'Inter', 0.46], ['draw', 'Pareggio', 0.27], ['away', 'Napoli', 0.27]]));
  assert.ok(t);
  const d = deriveFromThreeWay(t!)!;
  assert.equal(Math.round(d.dnb.home * 100), 63);
  assert.equal(Math.round(d.dc.homeDraw * 100), 73);
  assert.equal(Math.round(d.dc.drawAway * 100), 54);
});

test('handicap tennis: una riga per linea, in ordine di difficoltà', () => {
  const lines = [-4.5, 1.5, -1.5].map((l, i) =>
    pred('handicap_games', i === 1 ? 'player_1' : 'player_2', [
      ['player_1', `Sinner ${l > 0 ? '+' : ''}${l}`, [0.38, 0.73, 0.6][i]],
      ['player_2', `Fritz ${-l > 0 ? '+' : ''}${-l}`, [0.62, 0.27, 0.4][i]],
    ], l),
  );
  const rows = ladderRows(lines);
  assert.deepEqual(rows.map((r) => r.line), ['-4,5', '-1,5', '+1,5']);
  assert.equal(rows[0].leftLabel, 'Sinner');
  assert.equal(rows[0].rightLabel, 'Fritz');
  assert.equal(rows[2].pick, 'left');
});

test('over/under game: linee crescenti, Under a sinistra', () => {
  const rows = ladderRows(
    [22.5, 20.5].map((l) => pred('over_under_games', 'over', [['over', `Over ${l}`, 0.5], ['under', `Under ${l}`, 0.5]], l)),
  );
  assert.deepEqual(rows.map((r) => r.line), ['20,5', '22,5']);
  assert.equal(rows[0].leftLabel, 'Under');
  assert.equal(rows[0].pick, 'right');
});

test('blocchi: più linee dello stesso mercato in una card, una linea resta normale', () => {
  const items = [
    pred('match_winner', 'player_1', []),
    pred('handicap_games', 'player_1', [], -1.5),
    pred('handicap_games', 'player_1', [], 1.5),
    pred('over_under_games', 'over', [], 21.5),
  ];
  assert.deepEqual(
    blocksFor(items).map((b) => (b.kind === 'ladder' ? `ladder:${b.items.length}` : b.item.prediction.type)),
    ['match_winner', 'ladder:2', 'over_under_games'],
  );
});

test('card: risultato esatto con i due successivi e, a fine partita, il punteggio uscito', () => {
  const item = pred('risultato_esatto', '1-1', [['1-1', '1-1', 0.125], ['1-0', '1-0', 0.119], ['2-1', '2-1', 0.091], ['ALTRO', 'Altro risultato', 0.2]]);
  const before = cardExact(item, null)!;
  assert.equal(before.pick, '1-1');
  assert.deepEqual(before.next, ['1-0', '2-1']);
  assert.equal(before.actual, null);
  assert.deepEqual(cardExact(item, { home: 2, away: 1 })!.actual, { score: '2-1', value: 0.091 });
  assert.deepEqual(cardExact(item, { home: 4, away: 0 })!.actual, { score: '4-0', value: null });
  assert.equal(cardExact(item, { home: 1, away: 1 })!.actual, null);
});

test('card: multigol con la fascia scelta dal modello', () => {
  const m = cardMultigol(pred('multigol', '1-3', [['1-2', 'Multigol 1-2', 0.46], ['1-3', 'Multigol 1-3', 0.68], ['3-5', 'Multigol 3-5', 0.41]]))!;
  assert.equal(m.band.key, '1-3');
  assert.equal(m.max, 6);
});

test('scale calcio: O/U gol, corner e handicap corner diventano un blocco per famiglia', async () => {
  const { ladderKey, ladderTitle } = await import('../utils/marketDisplay.ts');
  assert.equal(ladderKey('under_over_2_5'), 'under_over');
  assert.equal(ladderKey('team_goals_away_1_5'), 'team_goals_away');
  assert.equal(ladderKey('corners_handicap_home_m2_5'), 'corners_handicap_home');
  assert.equal(ladderKey('total_games'), 'games');
  assert.equal(ladderKey('combo_1x2_ou_2_5'), null);
  assert.equal(ladderKey('handicap_home_1'), null);
  assert.equal(ladderTitle('team_goals_home', { home: 'Inter' }), 'Gol Inter');
  const items = [
    pred('under_over_2_5', 'over', [['over', 'Over 2.5', 0.46], ['under', 'Under 2.5', 0.54]]),
    pred('under_over_1_5', 'over', [['over', 'Over 1.5', 0.71], ['under', 'Under 1.5', 0.29]]),
    pred('corners_handicap_home_p0_5', 'home', [['home', 'Inter +0,5', 0.71], ['away', 'Napoli -0,5', 0.29]]),
    pred('corners_handicap_home_m2_5', 'away', [['home', 'Inter -2,5', 0.34], ['away', 'Napoli +2,5', 0.66]]),
  ];
  const blocks = blocksFor(items);
  assert.deepEqual(blocks.map((b) => (b.kind === 'ladder' ? b.type : 'single')), ['under_over', 'corners_handicap_home']);
  assert.deepEqual(ladderRows(items.slice(0, 2)).map((r) => r.line), ['1,5', '2,5']);
  const hcp = ladderRows(items.slice(2));
  assert.deepEqual(hcp.map((r) => r.line), ['-2,5', '+0,5']);
  assert.equal(hcp[0].leftLabel, 'Inter');
  assert.equal(hcp[0].pick, 'right');
});

test('handicap -1 in tre parti e combo come matrice', async () => {
  const { handicapParts, comboMatrix } = await import('../utils/marketDisplay.ts');
  const h = handicapParts(
    pred('handicap_away_1', 'not_away', [['away_2plus', 'Napoli vince con 2+', 0.2], ['away_1', 'Napoli vince di 1', 0.18], ['not_away', 'Napoli non vince', 0.62]]),
  )!;
  assert.deepEqual(h.map((p) => p.label), ['Vince di 2+', 'Vince di 1', 'Non vince']);
  assert.equal(h[2].picked, true);
  const c = comboMatrix(
    pred('combo_1x2_ou_2_5', '1_over', [
      ['1_over', '1 + Over 2,5', 0.26], ['1_under', '1 + Under 2,5', 0.21],
      ['x_over', 'X + Over 2,5', 0.06], ['x_under', 'X + Under 2,5', 0.2],
      ['2_over', '2 + Over 2,5', 0.14], ['2_under', '2 + Under 2,5', 0.13],
    ]),
  )!;
  assert.deepEqual(c.rows.map((r) => r.label), ['1', 'X', '2']);
  assert.deepEqual(c.cols, ['Over 2,5', 'Under 2,5']);
  assert.equal(c.rows[0].cells[0].picked, true);
  assert.equal(c.max, 0.26);
});

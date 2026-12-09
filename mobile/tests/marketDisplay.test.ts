import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { UnifiedPrediction } from '../types/api.ts';
import {
  blocksFor,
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

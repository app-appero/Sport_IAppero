import assert from 'node:assert/strict';
import { test } from 'node:test';

import { predictionTitle } from '../constants/markets.ts';
import { compareMarkets, groupsFromTypes, marketGroup } from '../utils/marketGroups.ts';
import { displayOutcomes } from '../utils/probability.ts';
import { selectionLabel } from '../utils/selectionLabel.ts';
import type { UnifiedPrediction } from '../types/api.ts';

test('i mercati con linea mostrano la linea nel titolo, con la virgola', () => {
  assert.equal(predictionTitle({ type: 'over_under_games', line: 21.5 }), 'Over/Under game 21,5');
  assert.equal(predictionTitle({ type: 'handicap_games', line: -3.5 }), 'Handicap game -3,5');
  assert.equal(predictionTitle({ type: 'handicap_games', line: 2.5 }), 'Handicap game +2,5');
  assert.equal(predictionTitle({ type: 'number_of_sets', line: 2.5 }), 'Numero di set');
  assert.equal(predictionTitle({ type: 'first_set_games', line: 9.5 }), 'Game 1° set 9,5');
  assert.equal(predictionTitle({ type: 'tiebreak_in_match' }), 'Tie-break nel match');
  assert.equal(predictionTitle({ type: 'risultato_esatto' }), 'Risultato esatto');
  assert.equal(predictionTitle({ type: 'multigol' }), 'Multigol');
  assert.equal(predictionTitle({ type: 'dnb' }), 'Draw No Bet');
  assert.equal(predictionTitle({ type: 'over_under_games' }), 'Over/Under game');
});

test('le linee dello stesso mercato sono ordinate per linea', () => {
  const rows = [
    { type: 'handicap_games', line: 2.5 },
    { type: 'handicap_games', line: -4.5 },
    { type: 'number_of_sets', line: 2.5 },
    { type: 'handicap_games', line: -2.5 },
  ];
  assert.deepEqual(
    [...rows].sort(compareMarkets).map((r) => `${r.type}@${r.line}`),
    [
      'handicap_games@-4.5',
      'handicap_games@-2.5',
      'handicap_games@2.5',
      'number_of_sets@2.5',
    ],
  );
});

test('i mercati nuovi hanno un gruppo ciascuno', () => {
  assert.equal(marketGroup('dnb').label, 'Draw No Bet');
  assert.equal(marketGroup('risultato_esatto').id, 'risultato_esatto');
  assert.equal(marketGroup('multigol').id, 'multigol');
  assert.equal(marketGroup('handicap_games').label, 'Handicap game');
  assert.equal(marketGroup('number_of_sets').label, 'Numero di set');
  assert.equal(marketGroup('first_set_games').label, 'Game 1° set');
  assert.equal(marketGroup('tiebreak_in_match').label, 'Tie-break');
  assert.deepEqual(
    groupsFromTypes(['multigol', 'h2h', 'dnb', 'risultato_esatto']).map((g) => g.id),
    ['h2h', 'dnb', 'risultato_esatto', 'multigol'],
  );
});

function exact(scores: Record<string, number>): UnifiedPrediction {
  return {
    probabilities: Object.entries(scores).map(([key, value]) => ({ key, label: key, value })),
    prediction: { type: 'risultato_esatto', selection: { id: '1-1', name: '1-1' }, confidence: 0.14 },
  } as unknown as UnifiedPrediction;
}

test('il risultato esatto mostra i punteggi più probabili e poi Altro', () => {
  const rows = displayOutcomes(
    exact({ '0-0': 0.07, '1-0': 0.12, '1-1': 0.14, '2-1': 0.1, '2-0': 0.09, '0-1': 0.08, '1-2': 0.06, ALTRO: 0.3 }),
  );
  assert.deepEqual(
    rows.map((r) => r.key),
    ['1-1', '1-0', '2-1', '2-0', '0-1', '0-0', '1-2', 'ALTRO'],
  );
});

test('gli altri mercati mostrano tutte le uscite', () => {
  const pred = {
    probabilities: [
      { key: '1-2', label: 'Multigol 1-2', value: 0.5 },
      { key: '1-3', label: 'Multigol 1-3', value: 0.7 },
      { key: '3-5', label: 'Multigol 3-5', value: 0.3 },
    ],
    prediction: { type: 'multigol', selection: { id: '1-3', name: 'Multigol 1-3' }, confidence: 0.7 },
  } as unknown as UnifiedPrediction;
  assert.equal(displayOutcomes(pred).length, 3);
});

test('le linee nei nomi usano la virgola', () => {
  assert.equal(selectionLabel('Over 21.5'), 'Over 21,5');
  assert.equal(selectionLabel('J. Sinner -3.5'), 'J. Sinner -3,5');
  assert.equal(selectionLabel('2 set'), '2 set');
});

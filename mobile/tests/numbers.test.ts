import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatDecimal } from '../utils/numbers.ts';
import { marketLabel } from '../constants/markets.ts';

test('decimali con la virgola italiana', () => {
  assert.equal(formatDecimal(1.85, 2), '1,85');
  assert.equal(formatDecimal(3.25, 1), '3,3');
  assert.equal(formatDecimal(-2, 1), '-2,0');
  assert.equal(marketLabel('under_over_2_5'), 'Over/Under 2,5');
  assert.equal(marketLabel('cards_line_4_5'), 'Cartellini 4,5');
});

test('nomi dei mercati dalla matrice dei gol', () => {
  assert.equal(marketLabel('team_goals_home_1_5'), 'Gol casa 1,5');
  assert.equal(marketLabel('team_goals_away_0_5'), 'Gol trasferta 0,5');
  assert.equal(marketLabel('handicap_home_1'), 'Handicap casa -1');
  assert.equal(marketLabel('combo_1x2_ou_2_5'), '1X2 + Under/Over 2,5');
});

test('etichette dei mercati corner', () => {
  assert.equal(marketLabel('corners_line_9_5'), 'Corner 9,5');
  assert.equal(marketLabel('corners_team_away_3_5'), 'Corner trasferta 3,5');
  assert.equal(marketLabel('corners_handicap_home_m2_5'), 'Handicap corner casa -2,5');
  assert.equal(marketLabel('corners_handicap_home_p0_5'), 'Handicap corner casa +0,5');
});

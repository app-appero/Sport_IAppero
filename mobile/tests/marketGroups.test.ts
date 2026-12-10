import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compareMarketTypes, groupsFromTypes, marketGroup } from '../utils/marketGroups.ts';

test('lines of the same kind share one group', () => {
  assert.equal(marketGroup('under_over_1_5').id, 'under_over');
  assert.equal(marketGroup('under_over_3_5').id, 'under_over');
  assert.equal(marketGroup('under_over_1_5').label, 'Under/Over gol');
  assert.equal(marketGroup('cards_line_4_5').id, 'cards');
  assert.equal(marketGroup('cards_line_6_5').label, 'Cartellini');
  assert.equal(marketGroup('corners_line_8_5').id, 'corners');
  assert.equal(marketGroup('h2h').id, 'h2h');
  assert.equal(marketGroup('over_under_games').id, marketGroup('total_games').id);
});

test('a match only lists groups it actually has, in a stable order', () => {
  const groups = groupsFromTypes([
    'cards_line_5_5',
    'under_over_2_5',
    'cards_line_3_5',
    'h2h',
    'under_over_1_5',
  ]);
  assert.deepEqual(
    groups.map((group) => group.id),
    ['h2h', 'under_over', 'cards'],
  );
});

test('inside a group the lower line comes first', () => {
  const types = ['under_over_3_5', 'cards_line_6_5', 'under_over_1_5', 'cards_line_3_5', 'h2h'];
  assert.deepEqual([...types].sort(compareMarketTypes), [
    'h2h',
    'under_over_1_5',
    'under_over_3_5',
    'cards_line_3_5',
    'cards_line_6_5',
  ]);
});

test('mercati dalla matrice dei gol: gruppi e ordine', () => {
  assert.equal(marketGroup('team_goals_home_1_5').label, 'Gol squadra');
  assert.equal(marketGroup('handicap_away_1').id, 'handicap');
  assert.equal(marketGroup('handicap_games').id, 'handicap_games');
  assert.equal(marketGroup('combo_gg_ou_2_5').label, 'Combo');
  const types = ['team_goals_away_0_5', 'team_goals_home_2_5', 'team_goals_home_0_5', 'team_goals_away_1_5'];
  assert.deepEqual([...types].sort(compareMarketTypes), [
    'team_goals_home_0_5', 'team_goals_home_2_5', 'team_goals_away_0_5', 'team_goals_away_1_5',
  ]);
  assert.deepEqual(groupsFromTypes(['combo_1x2_ou_2_5', 'h2h', 'team_goals_home_0_5']).map((g) => g.id), [
    'h2h', 'team_goals', 'combo',
  ]);
});

test('corner squadra e handicap corner: gruppi propri, casa prima della trasferta, handicap in ordine', () => {
  assert.equal(marketGroup('corners_team_home_4_5').label, 'Corner squadra');
  assert.equal(marketGroup('corners_handicap_home_m2_5').label, 'Handicap corner');
  const team = ['corners_team_away_2_5', 'corners_team_home_5_5', 'corners_team_home_3_5'];
  assert.deepEqual([...team].sort(compareMarketTypes), [
    'corners_team_home_3_5', 'corners_team_home_5_5', 'corners_team_away_2_5',
  ]);
  const hc = ['corners_handicap_home_p2_5', 'corners_handicap_home_m0_5', 'corners_handicap_home_m2_5', 'corners_handicap_home_p0_5'];
  assert.deepEqual([...hc].sort(compareMarketTypes), [
    'corners_handicap_home_m2_5', 'corners_handicap_home_m0_5', 'corners_handicap_home_p0_5', 'corners_handicap_home_p2_5',
  ]);
  assert.deepEqual(groupsFromTypes(['corners_handicap_home_p0_5', 'corners_line_9_5', 'corners_team_home_4_5']).map((g) => g.id), [
    'corners', 'corners_team', 'corners_handicap',
  ]);
});

test('sezioni del dettaglio: famiglie come nelle tavole, con i conteggi', async () => {
  const { detailSection, detailSectionsFor } = await import('../utils/marketGroups.ts');
  assert.equal(detailSection('handicap_away_1').id, 'esito');
  assert.equal(detailSection('team_goals_home_1_5').id, 'gol');
  assert.equal(detailSection('combo_gg_ou_2_5').id, 'esatto');
  assert.equal(detailSection('corners_handicap_home_m2_5').id, 'corner');
  assert.equal(detailSection('handicap_games').id, 'game');
  assert.deepEqual(
    detailSectionsFor(['cards_line_4_5', 'h2h', 'corners_line_9_5', 'dnb', 'multigol']).map((s) => `${s.label}·${s.count}`),
    ['Esito·2', 'Gol·1', 'Corner·1', 'Cartellini·1'],
  );
});

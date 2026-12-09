import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hitMarketLabel, hitPickLine, isHitMarket } from '../utils/hitMarkets.ts';

test('nomi reali di Soccer-Oracle per marcatori e cartellini sono mercati colpo', () => {
  assert.equal(isHitMarket('player_anytime_goalscorer'), true);
  assert.equal(isHitMarket('player_yellow_card'), true);
  assert.equal(isHitMarket('goal_no_goal'), false);
});

test('etichetta del colpo: marcatore e cartellino con i nomi reali', () => {
  assert.equal(hitMarketLabel('player_anytime_goalscorer'), 'Marcatore');
  assert.equal(hitMarketLabel('player_yellow_card'), 'Cartellino giocatore');
  assert.equal(hitMarketLabel('risultato_esatto'), 'Risultato esatto');
});

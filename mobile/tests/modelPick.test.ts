import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { UnifiedPrediction } from '../types/api.ts';
import { NO_PICK_ID, h2hDoubleChancePick, hasModelPick } from '../utils/modelPick.ts';

function pred(type: string, id: string | null): UnifiedPrediction {
  return { prediction: { type, selection: { id, name: id ?? '' } } } as unknown as UnifiedPrediction;
}

test('cartellini con segnale spento: nessuna scelta del modello', () => {
  assert.equal(hasModelPick(pred('cards_line_3_5', NO_PICK_ID)), false);
  assert.equal(hasModelPick(pred('cards_line_4_5', 'under')), true);
  assert.equal(hasModelPick(pred('h2h', null)), true);
});

test('1X2 «non casa»: la scelta è l\'X2 della doppia chance', () => {
  assert.equal(h2hDoubleChancePick(pred('h2h', 'not_home')), 'X2');
  assert.equal(h2hDoubleChancePick(pred('h2h', 'home')), null);
  assert.equal(h2hDoubleChancePick(pred('dc', 'not_home')), null);
});

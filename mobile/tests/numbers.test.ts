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

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { marketCount } from '../utils/historyCounts.ts';

const groups = [
  { market: 'h2h', total: 40 },
  { market: 'h2h', total: 6 },
  { market: 'under_over_2_5', total: 30 },
  { market: 'cards_line_4_5', total: 9 },
];

test('conteggio per mercato: somma dei gruppi con lo stesso mercato', () => {
  assert.equal(marketCount(groups, 'h2h'), 46);
  assert.equal(marketCount(groups, 'under_over_1_5'), 0);
  assert.equal(marketCount(groups, undefined), 85);
});

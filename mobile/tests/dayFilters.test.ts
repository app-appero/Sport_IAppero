import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { FeedItem } from '../types/api.ts';
import {
  countLine,
  countWith,
  dayLabel,
  filterDayEvents,
  groupButtonLabel,
  groupForSelection,
  marketGroupsForSport,
  phaseBreakdown,
  predictionMatchesSelection,
  preferredMarketOf,
  type DayFilters,
} from '../utils/dayFilters.ts';

const TODAY = '2026-12-08';

function item(id: string, comp: string, status: string, types: string[], decision?: string): FeedItem {
  return {
    sport: 'football',
    event: {
      id,
      name: id,
      competition: { id: comp, name: comp },
      start_time: '2026-12-08T18:45:00Z',
      calendar_date: TODAY,
      status,
      participants: [],
    },
    predictions: types.map((type) => ({
      id: `${id}_${type}`,
      prediction: { type, selection: { id: 'x', name: 'x' }, confidence: 0.6 },
      decision: decision ? { code: decision } : null,
    })),
  } as unknown as FeedItem;
}

const day: FeedItem[] = [
  item('a', 'CL', 'FT', ['h2h', 'under_over_2_5', 'cards_line_4_5'], 'PLAY'),
  item('b', 'CL', 'FT', ['dc', 'goal_no_goal'], 'NO BET'),
  item('c', 'CL', 'NS', ['h2h', 'under_over_1_5'], 'BORDERLINE'),
  item('d', 'SA', 'NS', ['h2h'], 'PLAY'),
];
const base: DayFilters = { phase: 'all', decision: 'all' };

test('gruppi di mercati: calcio e tennis, ogni mercato in un solo gruppo', () => {
  assert.deepEqual(marketGroupsForSport('football').map((g) => g.label), ['Esito', 'Gol', 'Corner', 'Cartellini']);
  assert.deepEqual(marketGroupsForSport('tennis').map((g) => g.label), ['Vincente', 'Set', 'Game']);
  assert.equal(groupForSelection('tennis', 'handicap_games')?.id, 'game');
  assert.equal(groupForSelection('football', 'group:gol')?.id, 'gol');
});

test('un gruppo intero tiene ogni suo mercato, cartellini compresi', () => {
  assert.equal(predictionMatchesSelection('football', 'under_over_3_5', 'group:gol'), true);
  assert.equal(predictionMatchesSelection('football', 'h2h', 'group:gol'), false);
  assert.equal(predictionMatchesSelection('football', 'cards_line_4_5', 'group:cartellini'), true);
  assert.equal(predictionMatchesSelection('football', 'corners_handicap_home_m2_5', 'group:corner'), true);
  assert.equal(predictionMatchesSelection('football', 'team_goals_away_1_5', 'group:gol'), true);
  assert.equal(predictionMatchesSelection('football', 'handicap_home_1', 'group:esito'), true);
  assert.equal(predictionMatchesSelection('football', 'handicap_games', 'group:esito'), false);
  assert.equal(predictionMatchesSelection('football', 'corners_line_9_5', 'corners_team'), false);
});

test('etichetta del pulsante: il gruppo, o il mercato scelto in forma breve', () => {
  const gol = groupForSelection('football', 'group:gol')!;
  assert.equal(groupButtonLabel(gol, undefined), 'Gol');
  assert.equal(groupButtonLabel(gol, 'group:gol'), 'Gol');
  assert.equal(groupButtonLabel(gol, 'under_over_2_5'), 'O/U 2,5');
  assert.equal(preferredMarketOf('group:gol'), undefined);
  assert.equal(preferredMarketOf('h2h'), 'h2h');
});

test('filtri combinati e conteggi per opzione', () => {
  const cl: DayFilters = { ...base, competitionId: 'CL' };
  assert.equal(filterDayEvents('football', day, cl, TODAY).length, 3);
  assert.equal(countWith('football', day, cl, { phase: 'done' }, TODAY), 2);
  assert.equal(countWith('football', day, cl, { phase: 'live' }, TODAY), 0);
  assert.equal(countWith('football', day, cl, { market: 'group:gol' }, TODAY), 3);
  assert.equal(countWith('football', day, cl, { market: 'group:cartellini' }, TODAY), 1);
  assert.equal(countWith('football', day, base, { decision: 'PLAY' }, TODAY), 2);
});

test('con una decisione la card tiene solo le previsioni che la rispettano', () => {
  const out = filterDayEvents('football', day, { ...base, decision: 'PLAY', market: 'group:esito' }, TODAY);
  assert.deepEqual(out.map((i) => i.event.id), ['a', 'd']);
  assert.deepEqual(out[0].predictions.map((p) => p.prediction.type), ['h2h']);
});

test('riga dei conteggi senza voci a zero', () => {
  const cl = filterDayEvents('football', day, { ...base, competitionId: 'CL' }, TODAY);
  assert.deepEqual(phaseBreakdown(cl, TODAY), { live: 0, upcoming: 1, done: 2 });
  assert.equal(countLine(3, phaseBreakdown(cl, TODAY)), '3 partite · 1 prossima, 2 finite');
  assert.equal(countLine(0, { live: 0, upcoming: 0, done: 0 }), '0 partite');
});

test('etichetta del giorno', () => {
  assert.equal(dayLabel(TODAY, TODAY), 'Oggi');
  assert.equal(dayLabel('2026-12-07', TODAY), 'Ieri');
  assert.equal(dayLabel('2026-12-09', TODAY), 'Domani');
  assert.equal(dayLabel('2026-12-12', TODAY), 'sab 12 dic');
});

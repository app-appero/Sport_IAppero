import type { FeedItem } from '../types/api.ts';
import { predictionMatchesMarket } from '../constants/markets.ts';
import { eventMatchesPhase, isEventDone, type ListPhase } from './dayOrder.ts';
import { predictionMatchesDecision, type DecisionFilter } from './decisionFilter.ts';
import { isLiveEvent } from './liveScore.ts';

/**
 * Filtri della lista del giorno: un solo stato, una sola funzione che filtra e la stessa
 * funzione per contare quante partite lascerebbe ogni opzione (così un'opzione a zero si spegne
 * prima di essere toccata e la lista non resta vuota senza preavviso).
 */
export type DayFilters = {
  competitionId?: string;
  phase: ListPhase;
  decision: DecisionFilter;
  /** Un mercato (`h2h`) oppure un gruppo intero (`group:gol`). */
  market?: string;
};

export type MarketGroup = {
  id: string;
  label: string;
  markets: { label: string; value: string }[];
};

export const GROUP_PREFIX = 'group:';

const FOOTBALL_GROUPS: MarketGroup[] = [
  {
    id: 'esito',
    label: 'Esito',
    markets: [
      { label: '1X2', value: 'h2h' },
      { label: 'Doppia chance', value: 'dc' },
      { label: 'Draw No Bet', value: 'dnb' },
      { label: 'Handicap -1', value: 'handicap' },
    ],
  },
  {
    id: 'gol',
    label: 'Gol',
    markets: [
      { label: 'Over/Under 1,5', value: 'under_over_1_5' },
      { label: 'Over/Under 2,5', value: 'under_over_2_5' },
      { label: 'Over/Under 3,5', value: 'under_over_3_5' },
      { label: 'Gol/No Gol', value: 'goal_no_goal' },
      { label: 'Gol squadra', value: 'team_goals' },
      { label: 'Multigol', value: 'multigol' },
      { label: 'Risultato esatto', value: 'risultato_esatto' },
      { label: 'Combo', value: 'combo' },
    ],
  },
  {
    id: 'corner',
    label: 'Corner',
    markets: [
      { label: 'Corner totali', value: 'corners_line' },
      { label: 'Corner squadra', value: 'corners_team' },
      { label: 'Handicap corner', value: 'corners_handicap' },
    ],
  },
  { id: 'cartellini', label: 'Cartellini', markets: [{ label: 'Cartellini', value: 'cards_line' }] },
];

const TENNIS_GROUPS: MarketGroup[] = [
  {
    id: 'vincente',
    label: 'Vincente',
    markets: [
      { label: 'Vincente', value: 'match_winner' },
      { label: 'Primo set', value: 'first_set_winner' },
    ],
  },
  { id: 'set', label: 'Set', markets: [{ label: 'Numero di set', value: 'number_of_sets' }] },
  {
    id: 'game',
    label: 'Game',
    markets: [
      { label: 'Totale game', value: 'total_games' },
      { label: 'Over/Under game', value: 'over_under_games' },
      { label: 'Handicap game', value: 'handicap_games' },
    ],
  },
];

/** Etichette brevi per il pulsante del gruppo quando è scelto un solo mercato. */
const SHORT_LABEL: Record<string, string> = {
  under_over_1_5: 'O/U 1,5',
  under_over_2_5: 'O/U 2,5',
  under_over_3_5: 'O/U 3,5',
  goal_no_goal: 'Gol/No Gol',
  dc: 'Doppia ch.',
  over_under_games: 'O/U game',
  handicap_games: 'Handicap',
  total_games: 'Tot. game',
  first_set_winner: 'Primo set',
  number_of_sets: 'N. set',
  team_goals: 'Gol squadra',
  risultato_esatto: 'Esatto',
  combo: 'Combo',
  handicap: 'Hcp -1',
  corners_line: 'Corner tot.',
  corners_team: 'Corner sq.',
  corners_handicap: 'Hcp corner',
};

export function marketGroupsForSport(sport: string): MarketGroup[] {
  return sport === 'tennis' ? TENNIS_GROUPS : FOOTBALL_GROUPS;
}

/** Il gruppo a cui appartiene la scelta (un gruppo o un mercato), se c'è. */
export function groupForSelection(sport: string, selection: string | undefined): MarketGroup | undefined {
  if (!selection) return undefined;
  const groups = marketGroupsForSport(sport);
  if (selection.startsWith(GROUP_PREFIX)) {
    const id = selection.slice(GROUP_PREFIX.length);
    return groups.find((g) => g.id === id);
  }
  return groups.find((g) => g.markets.some((m) => m.value === selection));
}

/** Testo del pulsante di un gruppo: il nome del gruppo, o il mercato scelto dentro di esso. */
export function groupButtonLabel(group: MarketGroup, selection: string | undefined): string {
  if (!selection || selection.startsWith(GROUP_PREFIX) || group.markets.length === 1) return group.label;
  const market = group.markets.find((m) => m.value === selection);
  if (!market) return group.label;
  return SHORT_LABEL[market.value] ?? market.label;
}

/** Il mercato singolo da mettere in evidenza nella card (nessuno se è scelto un gruppo intero). */
export function preferredMarketOf(selection: string | undefined): string | undefined {
  if (!selection || selection.startsWith(GROUP_PREFIX)) return undefined;
  return selection;
}

export function predictionMatchesSelection(
  sport: string,
  predictionType: string,
  selection: string | undefined,
): boolean {
  if (!selection) return true;
  if (selection.startsWith(GROUP_PREFIX)) {
    const group = groupForSelection(sport, selection);
    if (!group) return true;
    return group.markets.some((m) => predictionMatchesMarket(predictionType, m.value));
  }
  return predictionMatchesMarket(predictionType, selection);
}

export function competitionKey(item: Pick<FeedItem, 'event'>): string | undefined {
  const c = item.event.competition;
  if (!c) return undefined;
  return c.id || c.name || undefined;
}

export function filterDayEvents(
  sport: string,
  dayEvents: FeedItem[],
  filters: DayFilters,
  today: string,
): FeedItem[] {
  const { competitionId, phase, decision, market } = filters;
  const out: FeedItem[] = [];
  for (const item of dayEvents) {
    if (
      competitionId &&
      !(item.event.competition &&
        (item.event.competition.id === competitionId || item.event.competition.name === competitionId))
    ) {
      continue;
    }
    if (!eventMatchesPhase(item.event, phase, today)) continue;
    // Tutti tiene ogni previsione: il mercato decide solo se la partita resta.
    if (decision === 'all') {
      if (market && !item.predictions.some((p) => predictionMatchesSelection(sport, p.prediction.type, market))) {
        continue;
      }
      out.push(item);
      continue;
    }
    const predictions = item.predictions.filter(
      (p) => predictionMatchesDecision(p, decision) && predictionMatchesSelection(sport, p.prediction.type, market),
    );
    if (predictions.length === 0) continue;
    out.push({ ...item, predictions });
  }
  return out;
}

/** Quante partite restano cambiando un solo filtro: il numero accanto a ogni opzione. */
export function countWith(
  sport: string,
  dayEvents: FeedItem[],
  filters: DayFilters,
  change: Partial<DayFilters>,
  today: string,
): number {
  return filterDayEvents(sport, dayEvents, { ...filters, ...change }, today).length;
}

export type PhaseBreakdown = { live: number; upcoming: number; done: number };

export function phaseBreakdown(events: FeedItem[], today: string): PhaseBreakdown {
  const out: PhaseBreakdown = { live: 0, upcoming: 0, done: 0 };
  for (const item of events) {
    if (isEventDone(item.event, today)) out.done += 1;
    else if (isLiveEvent(item.event)) out.live += 1;
    else out.upcoming += 1;
  }
  return out;
}

/** "12 partite · 9 finite, 3 prossime" (le voci a zero non compaiono). */
export function countLine(total: number, b: PhaseBreakdown): string {
  const head = total === 1 ? '1 partita' : `${total} partite`;
  const parts: string[] = [];
  if (b.live > 0) parts.push(`${b.live} in corso`);
  if (b.upcoming > 0) parts.push(`${b.upcoming} ${b.upcoming === 1 ? 'prossima' : 'prossime'}`);
  if (b.done > 0) parts.push(`${b.done} ${b.done === 1 ? 'finita' : 'finite'}`);
  return parts.length > 0 ? `${head} · ${parts.join(', ')}` : head;
}

const WEEKDAYS = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

function keyToUtc(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** "Oggi", "Ieri", "Domani" oppure "mar 8 dic". */
export function dayLabel(dateKey: string, today: string): string {
  const diff = Math.round((keyToUtc(dateKey) - keyToUtc(today)) / 86_400_000);
  if (diff === 0) return 'Oggi';
  if (diff === -1) return 'Ieri';
  if (diff === 1) return 'Domani';
  const d = new Date(keyToUtc(dateKey));
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

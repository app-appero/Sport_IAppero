export type MarketOption = { label: string; value: string | undefined };

/** Chip labels — keep short but complete (chips size to content). */
export const FOOTBALL_MARKETS: MarketOption[] = [
  { label: 'Tutti', value: undefined },
  { label: '1X2', value: 'h2h' },
  { label: 'O/U 2,5', value: 'under_over_2_5' },
  { label: 'Gol/No Gol', value: 'goal_no_goal' },
  { label: 'Doppia chance', value: 'dc' },
  { label: 'Cartellini', value: 'cards_line' },
  { label: 'O/U 1,5', value: 'under_over_1_5' },
  { label: 'O/U 3,5', value: 'under_over_3_5' },
  { label: 'Draw No Bet', value: 'dnb' },
  { label: 'Multigol', value: 'multigol' },
  { label: 'Handicap casa -1', value: 'handicap_home_1' },
  { label: 'Handicap trasf. -1', value: 'handicap_away_1' },
  { label: '1X2 + O/U 2,5', value: 'combo_1x2_ou_2_5' },
  { label: 'Gol/No Gol + O/U 2,5', value: 'combo_gg_ou_2_5' },
];

const FAMILY_FILTERS = new Set([
  'cards_line',
  'under_over',
  'team_goals',
  'corners_line',
  'corners_team',
  'corners_handicap',
  'combo',
]);

export function predictionMatchesMarket(
  predictionType: string,
  market: string | undefined,
): boolean {
  if (!market) return true;
  if (predictionType === market) return true;
  // Famiglie a più linee: il valore del filtro è il prefisso comune (cards_line_4_5, team_goals_home_1_5…).
  if (FAMILY_FILTERS.has(market) && predictionType.startsWith(`${market}_`)) return true;
  // Handicap -1 del calcio (casa o trasferta), non l'handicap game del tennis.
  if (market === 'handicap' && /^handicap_(home|away)_/.test(predictionType)) return true;
  return false;
}

export const TENNIS_MARKETS: MarketOption[] = [
  { label: 'Tutti', value: undefined },
  { label: 'Vincente', value: 'match_winner' },
  { label: 'Primo set', value: 'first_set_winner' },
  { label: 'Totale game', value: 'total_games' },
  { label: 'O/U game', value: 'over_under_games' },
  { label: 'Numero di set', value: 'number_of_sets' },
  { label: 'Handicap game', value: 'handicap_games' },
  { label: 'Tie-break', value: 'tiebreak_in_match' },
  { label: 'Game 1° set', value: 'first_set_games' },
];

export function marketsForSport(sport: 'football' | 'tennis'): MarketOption[] {
  return sport === 'tennis' ? TENNIS_MARKETS : FOOTBALL_MARKETS;
}

export function marketLabel(key: string): string {
  const display: Record<string, string> = {
    h2h: '1X2',
    under_over_2_5: 'Over/Under 2,5',
    under_over_1_5: 'Over/Under 1,5',
    under_over_3_5: 'Over/Under 3,5',
    goal_no_goal: 'Gol/No Gol',
    dc: 'Doppia chance',
    cards_line: 'Cartellini',
    cards: 'Cartellini',
    match_winner: 'Vincente',
    first_set_winner: 'Primo set',
    total_games: 'Totale game',
    over_under_games: 'Over/Under game',
    number_of_sets: 'Numero di set',
    handicap_games: 'Handicap game',
    tiebreak_in_match: 'Tie-break nel match',
    first_set_games: 'Game 1° set',
    dnb: 'Draw No Bet',
    risultato_esatto: 'Risultato esatto',
    multigol: 'Multigol',
    handicap_home_1: 'Handicap casa -1',
    handicap_away_1: 'Handicap trasferta -1',
    combo_1x2_ou_2_5: '1X2 + Under/Over 2,5',
    combo_gg_ou_2_5: 'Gol/No Gol + Under/Over 2,5',
  };
  if (display[key]) return display[key];
  const team = key.match(/^team_goals_(home|away)_(\d)_5$/);
  if (team) return `Gol ${team[1] === 'home' ? 'casa' : 'trasferta'} ${team[2]},5`;
  if (key.startsWith('cards_line_')) {
    const line = key.replace('cards_line_', '').replace('_', ',');
    return `Cartellini ${line}`;
  }
  if (key.startsWith('corners_line_')) return `Corner ${key.replace('corners_line_', '').replace('_', ',')}`;
  const teamCorners = key.match(/^corners_team_(home|away)_(\d{1,2})_5$/);
  if (teamCorners) return `Corner ${teamCorners[1] === 'home' ? 'casa' : 'trasferta'} ${teamCorners[2]},5`;
  const cornerHandicap = key.match(/^corners_handicap_home_([mp])(\d{1,2})_5$/);
  if (cornerHandicap) return `Handicap corner casa ${cornerHandicap[1] === 'm' ? '-' : '+'}${cornerHandicap[2]},5`;
  const all = [...FOOTBALL_MARKETS, ...TENNIS_MARKETS];
  return all.find((m) => m.value === key)?.label ?? key.replace(/_/g, ' ');
}

const LINE_TITLED = new Set(['over_under_games', 'handicap_games', 'first_set_games']);

/** Linea con la virgola italiana: 21.5 -> "21,5", -3.5 -> "-3,5". */
export function formatLine(line: number): string {
  return String(line).replace('.', ',');
}

/**
 * Titolo di una previsione: il nome del mercato più la linea quando ce ne sono diverse
 * ("Over/Under game 21,5", "Handicap game -3,5"). Gli altri mercati restano col solo nome.
 */
export function predictionTitle(prediction: {
  type: string;
  line?: number | null;
}): string {
  const base = marketLabel(prediction.type);
  const line = prediction.line;
  if (LINE_TITLED.has(prediction.type) && typeof line === 'number' && Number.isFinite(line)) {
    const text = prediction.type === 'handicap_games' && line > 0 ? `+${formatLine(line)}` : formatLine(line);
    return `${base} ${text}`;
  }
  return base;
}

/** One chip on the event screen: every line of the same kind (Under/Over 1.5, 2.5, …). */
export type MarketGroup = {
  id: string;
  label: string;
  order: number;
};

const GROUPS: { id: string; label: string; order: number; match: (type: string) => boolean }[] = [
  { id: 'h2h', label: '1X2', order: 10, match: (type) => type === 'h2h' },
  { id: 'dc', label: 'Doppia chance', order: 20, match: (type) => type === 'dc' },
  { id: 'dnb', label: 'Draw No Bet', order: 25, match: (type) => type === 'dnb' },
  { id: 'under_over', label: 'Under/Over gol', order: 30, match: (type) => type.startsWith('under_over_') },
  { id: 'team_goals', label: 'Gol squadra', order: 35, match: (type) => type.startsWith('team_goals_') },
  { id: 'goal_no_goal', label: 'Gol/No Gol', order: 40, match: (type) => type === 'goal_no_goal' },
  { id: 'cards', label: 'Cartellini', order: 50, match: (type) => type.startsWith('cards_line') },
  { id: 'corners', label: 'Calci d’angolo', order: 60, match: (type) => type.startsWith('corners_line') },
  { id: 'corners_team', label: 'Corner squadra', order: 62, match: (type) => type.startsWith('corners_team_') },
  { id: 'corners_handicap', label: 'Handicap corner', order: 63, match: (type) => type.startsWith('corners_handicap_') },
  { id: 'risultato_esatto', label: 'Risultato esatto', order: 70, match: (type) => type === 'risultato_esatto' },
  { id: 'multigol', label: 'Multigol', order: 75, match: (type) => type === 'multigol' },
  {
    id: 'handicap',
    label: 'Handicap',
    order: 65,
    match: (type) => type === 'handicap_home_1' || type === 'handicap_away_1',
  },
  { id: 'combo', label: 'Combo', order: 78, match: (type) => type.startsWith('combo_') },
  { id: 'match_winner', label: 'Vincente', order: 10, match: (type) => type === 'match_winner' },
  { id: 'first_set', label: 'Primo set', order: 20, match: (type) => type === 'first_set_winner' },
  {
    id: 'games',
    label: 'Game',
    order: 30,
    match: (type) => type === 'over_under_games' || type === 'total_games',
  },
  { id: 'number_of_sets', label: 'Numero di set', order: 40, match: (type) => type === 'number_of_sets' },
  { id: 'handicap_games', label: 'Handicap game', order: 35, match: (type) => type === 'handicap_games' },
  { id: 'first_set_games', label: 'Game 1° set', order: 25, match: (type) => type === 'first_set_games' },
  { id: 'tiebreak_in_match', label: 'Tie-break', order: 45, match: (type) => type === 'tiebreak_in_match' },
];

export function marketGroup(type: string): MarketGroup {
  const found = GROUPS.find((group) => group.match(type));
  if (found) return { id: found.id, label: found.label, order: found.order };
  return { id: type, label: type.replace(/_/g, ' '), order: 80 };
}

/** 1.5 before 2.5 before 3.5, for line markets that share a group. */
export function lineSortKey(type: string): number {
  // Handicap corner: m2_5 -> -2,5 ... p2_5 -> +2,5.
  const signed = type.match(/_([mp])(\d+)_(\d+)$/);
  if (signed) return (signed[1] === 'm' ? -1 : 1) * (Number(signed[2]) + Number(signed[3]) / 10);
  const match = type.match(/(\d+)_(\d+)$/);
  if (!match) return 0;
  return Number(match[1]) + Number(match[2]) / 10;
}

export function compareMarketTypes(a: string, b: string): number {
  const ga = marketGroup(a);
  const gb = marketGroup(b);
  if (ga.order !== gb.order) return ga.order - gb.order;
  // Gol e corner squadra: prima tutte le linee della casa, poi quelle della trasferta.
  const away = (type: string) =>
    type.startsWith('team_goals_away_') || type.startsWith('corners_team_away_') || type === 'handicap_away_1' ? 1 : 0;
  const sa = away(a);
  const sb = away(b);
  if (sa !== sb) return sa - sb;
  const la = lineSortKey(a);
  const lb = lineSortKey(b);
  if (la !== lb) return la - lb;
  return a.localeCompare(b);
}

/** Come `compareMarketTypes`, ma a parità di mercato ordina per linea (-4,5 ... +4,5; 20,5 ... 22,5). */
export function compareMarkets(
  a: { type: string; line?: number | null },
  b: { type: string; line?: number | null },
): number {
  const byType = compareMarketTypes(a.type, b.type);
  if (byType !== 0) return byType;
  return (a.line ?? 0) - (b.line ?? 0);
}

/** Groups that actually have a prediction, in display order, without duplicates. */
export function groupsFromTypes(types: string[]): MarketGroup[] {
  const byId = new Map<string, MarketGroup>();
  for (const type of types) {
    const group = marketGroup(type);
    if (!byId.has(group.id)) byId.set(group.id, group);
  }
  return [...byId.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

/** Sezione del dettaglio partita: le famiglie di mercati raccolte come nelle tavole del Canvas. */
export type DetailSection = { id: string; label: string; order: number };

const DETAIL_SECTIONS: { id: string; label: string; order: number; match: (type: string) => boolean }[] = [
  {
    id: 'esito',
    label: 'Esito',
    order: 10,
    match: (t) => t === 'h2h' || t === 'dc' || t === 'dnb' || /^handicap_(home|away)_/.test(t),
  },
  {
    id: 'gol',
    label: 'Gol',
    order: 20,
    match: (t) =>
      t.startsWith('under_over_') || t === 'goal_no_goal' || t.startsWith('team_goals_') || t === 'multigol',
  },
  {
    id: 'esatto',
    label: 'Esatto e combo',
    order: 30,
    match: (t) => t === 'risultato_esatto' || t.startsWith('combo_'),
  },
  { id: 'corner', label: 'Corner', order: 40, match: (t) => t.startsWith('corners_') },
  { id: 'cartellini', label: 'Cartellini', order: 50, match: (t) => t.startsWith('cards_line') },
  { id: 'vincente', label: 'Vincente', order: 10, match: (t) => t === 'match_winner' || t === 'first_set_winner' },
  { id: 'set', label: 'Set', order: 20, match: (t) => t === 'number_of_sets' || t === 'tiebreak_in_match' },
  {
    id: 'game',
    label: 'Game',
    order: 30,
    match: (t) =>
      t === 'total_games' || t === 'over_under_games' || t === 'handicap_games' || t === 'first_set_games',
  },
];

export function detailSection(type: string): DetailSection {
  const found = DETAIL_SECTIONS.find((s) => s.match(type));
  if (found) return { id: found.id, label: found.label, order: found.order };
  return { id: 'altri', label: 'Altri', order: 90 };
}

/** Sezioni che hanno almeno un mercato, in ordine, con quanti mercati contengono. */
export function detailSectionsFor(types: string[]): (DetailSection & { count: number })[] {
  const byId = new Map<string, DetailSection & { count: number }>();
  for (const type of types) {
    const s = detailSection(type);
    const cur = byId.get(s.id);
    if (cur) cur.count += 1;
    else byId.set(s.id, { ...s, count: 1 });
  }
  return [...byId.values()].sort((a, b) => a.order - b.order);
}

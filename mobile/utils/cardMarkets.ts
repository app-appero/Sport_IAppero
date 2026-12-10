import type { UnifiedPrediction } from '../types/api.ts';
import { decisionCode } from './decisionFilter.ts';

/**
 * Famiglia di un mercato: le linee della stessa domanda stanno insieme (cartellini 4,5 e 5,5,
 * Over/Under gol 1,5 / 2,5 / 3,5, gol e corner per squadra, handicap e game del tennis).
 * Nella card si vede un anello per famiglia.
 */
const FAMILY_PREFIXES: [string, string][] = [
  ['cards_line_', 'cards_line'],
  ['under_over_', 'under_over'],
  ['team_goals_home_', 'team_goals_home'],
  ['team_goals_away_', 'team_goals_away'],
  ['corners_line_', 'corners_line'],
  ['corners_team_home_', 'corners_team_home'],
  ['corners_team_away_', 'corners_team_away'],
  ['corners_handicap_', 'corners_handicap'],
  ['combo_', 'combo'],
  ['handicap_home_', 'handicap_goals'],
  ['handicap_away_', 'handicap_goals'],
];

export function marketFamily(type: string): string {
  for (const [prefix, family] of FAMILY_PREFIXES) if (type.startsWith(prefix)) return family;
  if (type === 'over_under_games' || type === 'total_games') return 'games';
  return type;
}

const FAMILY_LABEL: Record<string, string> = {
  cards_line: 'Cartellini',
  under_over: 'O/U gol',
  team_goals_home: 'Gol casa',
  team_goals_away: 'Gol trasferta',
  corners_line: 'Corner',
  corners_team_home: 'Corner casa',
  corners_team_away: 'Corner trasf.',
  corners_handicap: 'Hcp corner',
  combo: 'Combo',
  handicap_goals: 'Handicap -1',
  games: 'Game totali',
  handicap_games: 'Handicap game',
};

/** Nome breve della famiglia, per l'anello che la rappresenta. */
export function familyLabel(family: string): string | undefined {
  return FAMILY_LABEL[family];
}

/** Quante previsioni ha ogni famiglia: «+N» accanto all'anello. */
export function familyCounts(predictions: Pick<UnifiedPrediction, 'prediction'>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of predictions) {
    const f = marketFamily(p.prediction.type);
    out.set(f, (out.get(f) ?? 0) + 1);
  }
  return out;
}

/** Play first, then Borderline, then No bet; anything else (no decision from the provider) last. */
export function decisionRank(p: Pick<UnifiedPrediction, 'decision'>): number {
  const code = decisionCode(p.decision?.code);
  return code === 'PLAY' ? 0 : code === 'BORDERLINE' ? 1 : code === 'NO BET' ? 2 : 3;
}

function confidenceOf(p: UnifiedPrediction): number {
  const c = p.prediction.confidence;
  return typeof c === 'number' && Number.isFinite(c) ? c : -1;
}

/**
 * The predictions a match card shows as circles: the most confident one per market
 * family (or per market type with `byFamily: false`), strongest first (or by decision state with `byDecision`), at most `limit`. `preferredMarket` (the active market chip)
 * goes first; `exclude` drops families already shown elsewhere (tennis winner block).
 */
export function topMarkets(
  predictions: UnifiedPrediction[],
  opts: { limit?: number; preferredMarket?: string; exclude?: string[]; byFamily?: boolean; byDecision?: boolean } = {},
): UnifiedPrediction[] {
  const { limit = 3, preferredMarket, exclude = [], byFamily = true, byDecision = false } = opts;
  const best = new Map<string, UnifiedPrediction>();
  for (const p of predictions) {
    const family = marketFamily(p.prediction.type);
    if (exclude.includes(family)) continue;
    // byFamily=false keeps every market type (each cards line separately); one best per type.
    const key = byFamily ? family : p.prediction.type;
    const current = best.get(key);
    if (!current || confidenceOf(p) > confidenceOf(current)) best.set(key, p);
  }
  // byDecision: Play before Borderline before No bet, strongest first inside each state.
  const ranked = [...best.entries()].sort((a, b) => {
    if (byDecision) {
      const d = decisionRank(a[1]) - decisionRank(b[1]);
      if (d !== 0) return d;
    }
    return confidenceOf(b[1]) - confidenceOf(a[1]);
  });
  if (preferredMarket) {
    const key = byFamily ? marketFamily(preferredMarket) : preferredMarket;
    const i = ranked.findIndex(([k]) => k === key || (!byFamily && marketFamily(k) === marketFamily(preferredMarket)));
    if (i > 0) ranked.unshift(...ranked.splice(i, 1));
  }
  return ranked.slice(0, limit).map(([, p]) => p);
}

import type { Probability, UnifiedPrediction } from '../types/api.ts';
import { formatDecimal } from './numbers.ts';
import { outcomesFor } from './probability.ts';
import { selectionLabel } from './selectionLabel.ts';

/**
 * Come mostrare i mercati nuovi del dettaglio partita: risultato esatto a tabellone, multigol su
 * una scala dei gol, linee del tennis a «scala» in una sola card, Draw No Bet e doppia chance
 * ricavati dalle stesse probabilità dell'1X2.
 */

/** Percentuale intera ("46%") o con un decimale ("12,5%") per le probabilità basse. */
export function pctLabel(value: number, decimals = 0): string {
  const v = Math.max(0, Math.min(1, value)) * 100;
  return decimals > 0 ? `${formatDecimal(v, decimals)}%` : `${Math.round(v)}%`;
}

// ---------- Risultato esatto ----------

export type ExactGrid = { top: Probability | null; rest: Probability[]; other: Probability | null };

/** Il punteggio più probabile, poi gli altri (fino a 10 in tutto) e in coda "Altro risultato". */
export function exactGrid(prediction: Pick<UnifiedPrediction, 'probabilities' | 'prediction'>, shown = 10): ExactGrid {
  const all = outcomesFor(prediction);
  const other = all.find((p) => p.key.toUpperCase() === 'ALTRO') ?? null;
  const scores = all.filter((p) => p.key.toUpperCase() !== 'ALTRO').sort((a, b) => b.value - a.value).slice(0, shown);
  return { top: scores[0] ?? null, rest: scores.slice(1), other };
}

// ---------- Multigol ----------

export type MultigolBand = { key: string; low: number; high: number; value: number };

/** Fasce "1-3" lette dalla chiave, in ordine; quelle malformate si scartano. */
export function multigolBands(prediction: Pick<UnifiedPrediction, 'probabilities' | 'prediction'>): MultigolBand[] {
  const out: MultigolBand[] = [];
  for (const p of outcomesFor(prediction)) {
    const m = /^(\d{1,2})-(\d{1,2})$/.exec(p.key.trim());
    if (!m) continue;
    const low = Number(m[1]);
    const high = Number(m[2]);
    if (low > high) continue;
    out.push({ key: p.key, low, high, value: p.value });
  }
  return out.sort((a, b) => a.low - b.low || a.high - b.high);
}

/** Ultima tacca della scala dei gol: almeno 6, l'ultima vale "N+". */
export function goalScaleMax(bands: MultigolBand[]): number {
  return Math.max(6, ...bands.map((b) => b.high + 1));
}

// ---------- 1X2: Draw No Bet e doppia chance ricavati ----------

export type ThreeWay = { home: Probability; draw: Probability; away: Probability };

const SIDE: Record<string, keyof ThreeWay> = { home: 'home', '1': 'home', draw: 'draw', x: 'draw', away: 'away', '2': 'away' };

/** Le tre probabilità dell'1X2, solo se il motore le ha mandate tutte. */
export function threeWay(prediction: Pick<UnifiedPrediction, 'probabilities'>): ThreeWay | null {
  const found: Partial<ThreeWay> = {};
  for (const p of prediction.probabilities ?? []) {
    const side = SIDE[p.key.toLowerCase()];
    if (side && Number.isFinite(p.value)) found[side] = p;
  }
  return found.home && found.draw && found.away ? (found as ThreeWay) : null;
}

export type DerivedEsito = {
  dnb: { home: number; away: number };
  dc: { homeDraw: number; drawAway: number; homeAway: number };
};

/** Draw No Bet (pareggio tolto e rinormalizzato) e doppia chance (somme), dalle stesse tre probabilità. */
export function deriveFromThreeWay(t: ThreeWay): DerivedEsito | null {
  const h = t.home.value;
  const d = t.draw.value;
  const a = t.away.value;
  const total = h + d + a;
  if (!(total > 0) || !(h + a > 0)) return null;
  const nh = h / total;
  const nd = d / total;
  const na = a / total;
  return {
    dnb: { home: nh / (nh + na), away: na / (nh + na) },
    dc: { homeDraw: nh + nd, drawAway: nd + na, homeAway: nh + na },
  };
}

// ---------- Mercati a linee: una scala per famiglia ----------

/** Mercati tennis che possono avere più linee nella stessa partita. */
export const LADDER_MARKETS = new Set(['handicap_games', 'over_under_games', 'total_games']);

/**
 * La scala a cui appartiene un mercato, o null se non è a linee. Le linee della stessa famiglia
 * (O/U gol 1,5 / 2,5 / 3,5; corner 8,5 … 11,5; game totali e O/U game) finiscono in un solo blocco.
 */
export function ladderKey(type: string): string | null {
  if (type === 'over_under_games' || type === 'total_games') return 'games';
  if (type === 'handicap_games') return type;
  if (type.startsWith('combo_')) return null;
  const m = /^(under_over|team_goals_home|team_goals_away|cards_line|corners_line|corners_team_home|corners_team_away|corners_handicap_home|corners_handicap_away)_[mp]?\d+_\d+$/.exec(type);
  return m ? m[1] : null;
}

const LADDER_TITLE: Record<string, string> = {
  under_over: 'Under/Over gol',
  cards_line: 'Cartellini',
  corners_line: 'Corner totali',
  games: 'Game totali',
  handicap_games: 'Handicap game',
};

/** Titolo della scala; per le famiglie di una squadra usa il nome della squadra. */
export function ladderTitle(key: string, teams: { home?: string; away?: string } = {}): string {
  if (LADDER_TITLE[key]) return LADDER_TITLE[key];
  const team = key.endsWith('_home') ? teams.home : key.endsWith('_away') ? teams.away : undefined;
  if (key.startsWith('team_goals_')) return team ? `Gol ${team}` : key.endsWith('_home') ? 'Gol casa' : 'Gol trasferta';
  if (key.startsWith('corners_team_')) return team ? `Corner ${team}` : key.endsWith('_home') ? 'Corner casa' : 'Corner trasferta';
  if (key.startsWith('corners_handicap_')) return 'Handicap corner';
  return key.replace(/_/g, ' ');
}

/** Scala a due lati (handicap): la barra è il lato sinistro con la sua linea. */
export function isTwoSidedLadder(key: string): boolean {
  return key === 'handicap_games' || key.startsWith('corners_handicap_');
}

export type LadderRow = {
  item: UnifiedPrediction;
  /** Testo al centro della riga: la linea ("-4,5", "20,5"). */
  line: string;
  leftLabel: string;
  left: number;
  rightLabel: string;
  right: number;
  /** Lato scelto dal modello. */
  pick: 'left' | 'right' | null;
};

function lineFrom(label: string): string {
  const m = /([+-]?\d+(?:[.,]\d+)?)\s*$/.exec(label.trim());
  return m ? m[1].replace('.', ',') : '';
}

/** Linea dal codice del mercato quando l'etichetta non la porta (under_over_2_5 → "2,5"). */
function lineFromType(type: string): string {
  const m = /_([mp]?)(\d+)_(\d+)$/.exec(type);
  if (!m) return '';
  return `${m[1] === 'm' ? '-' : m[1] === 'p' ? '+' : ''}${m[2]},${m[3]}`;
}

function nameWithoutLine(label: string): string {
  return label.replace(/\s*[+-]?\d+(?:[.,]\d+)?\s*$/, '').trim();
}

/**
 * Una riga per linea. Over/Under: a sinistra Under, a destra Over, per linea crescente.
 * Handicap (game, corner): a sinistra il primo lato con la sua linea, a destra l'altro,
 * dalla linea più difficile a quella più facile per il lato sinistro.
 */
export function ladderRows(items: UnifiedPrediction[]): LadderRow[] {
  const rows: LadderRow[] = [];
  for (const item of items) {
    const probs = item.probabilities ?? [];
    const pickKey = (item.prediction.selection.id || '').toLowerCase();
    const over = probs.find((p) => p.key.toLowerCase() === 'over');
    const under = probs.find((p) => p.key.toLowerCase() === 'under');
    if (over && under) {
      rows.push({
        item,
        line: lineFrom(over.label) || lineFromType(item.prediction.type),
        leftLabel: 'Under',
        left: under.value,
        rightLabel: 'Over',
        right: over.value,
        pick: pickKey === 'under' ? 'left' : pickKey === 'over' ? 'right' : null,
      });
      continue;
    }
    if (probs.length !== 2) continue;
    const [a, b] = probs;
    rows.push({
      item,
      line: lineFrom(a.label) || lineFromType(item.prediction.type),
      leftLabel: nameWithoutLine(selectionLabel(a.label)),
      left: a.value,
      rightLabel: nameWithoutLine(selectionLabel(b.label)),
      right: b.value,
      pick: pickKey === a.key.toLowerCase() ? 'left' : pickKey === b.key.toLowerCase() ? 'right' : null,
    });
  }
  const num = (r: LadderRow) => Number(r.line.replace(',', '.'));
  if (rows.some((r) => r.leftLabel !== 'Under')) return rows.sort((a, b) => a.left - b.left);
  return rows.sort((a, b) => num(a) - num(b));
}

// ---------- Handicap -1 (calcio): barra in tre parti ----------

export type HandicapPart = { key: string; label: string; value: number; picked: boolean };

/**
 * Handicap -1 di una squadra: vittoria con 2+ gol di scarto, con 1 gol, e il resto (pari o sconfitta).
 * Null se mancano le tre probabilità.
 */
export function handicapParts(item: Pick<UnifiedPrediction, 'probabilities' | 'prediction'>): HandicapPart[] | null {
  const side = item.prediction.type === 'handicap_away_1' ? 'away' : 'home';
  const probs = item.probabilities ?? [];
  const pick = (item.prediction.selection.id || '').toLowerCase();
  const spec: [string, string][] = [
    [`${side}_2plus`, 'Vince di 2+'],
    [`${side}_1`, 'Vince di 1'],
    [`not_${side}`, 'Non vince'],
  ];
  const parts: HandicapPart[] = [];
  for (const [key, label] of spec) {
    const p = probs.find((x) => x.key.toLowerCase() === key);
    if (!p) return null;
    parts.push({ key, label, value: p.value, picked: pick === key });
  }
  return parts;
}

// ---------- Combo: matrice esito × Over/Under ----------

export type ComboMatrix = {
  line: string;
  rows: { label: string; cells: { key: string; value: number; picked: boolean }[] }[];
  cols: string[];
  max: number;
};

const COMBO_ROW_LABEL: Record<string, string> = { '1': '1', x: 'X', '2': '2', goal: 'Gol', nogoal: 'No Gol' };

/** combo_1x2_ou_2_5 / combo_gg_ou_2_5: righe = esito, colonne = Over e Under della linea. */
export function comboMatrix(item: Pick<UnifiedPrediction, 'probabilities' | 'prediction'>): ComboMatrix | null {
  const probs = item.probabilities ?? [];
  const pick = (item.prediction.selection.id || '').toLowerCase();
  const m = /_(\d+)_(\d+)$/.exec(item.prediction.type);
  const line = m ? `${m[1]},${m[2]}` : '';
  const order: string[] = [];
  const byRow = new Map<string, { over?: number; under?: number }>();
  for (const p of probs) {
    const key = p.key.toLowerCase();
    const cut = key.lastIndexOf('_');
    const row = key.slice(0, cut);
    const col = key.slice(cut + 1);
    if (col !== 'over' && col !== 'under') return null;
    if (!byRow.has(row)) {
      byRow.set(row, {});
      order.push(row);
    }
    byRow.get(row)![col] = p.value;
  }
  if (order.length < 2) return null;
  const rows = order.map((row) => {
    const r = byRow.get(row)!;
    return {
      label: COMBO_ROW_LABEL[row] ?? row,
      cells: (['over', 'under'] as const).map((col) => ({
        key: `${row}_${col}`,
        value: r[col] ?? 0,
        picked: pick === `${row}_${col}`,
      })),
    };
  });
  const max = Math.max(...rows.flatMap((r) => r.cells.map((c) => c.value)));
  return { line, rows, cols: [`Over ${line}`, `Under ${line}`], max };
}

export type MarketBlock =
  | { kind: 'single'; item: UnifiedPrediction }
  | { kind: 'ladder'; type: string; items: UnifiedPrediction[] };

/** Le previsioni di un mercato a più linee diventano un solo blocco, al posto della prima. */
export function blocksFor(items: UnifiedPrediction[]): MarketBlock[] {
  const out: MarketBlock[] = [];
  const ladders = new Map<string, UnifiedPrediction[]>();
  for (const item of items) {
    const key = ladderKey(item.prediction.type);
    if (!key) {
      out.push({ kind: 'single', item });
      continue;
    }
    const list = ladders.get(key);
    if (list) {
      list.push(item);
    } else {
      const fresh = [item];
      ladders.set(key, fresh);
      out.push({ kind: 'ladder', type: key, items: fresh });
    }
  }
  // Una sola linea: resta la card normale.
  return out.map((b) => (b.kind === 'ladder' && b.items.length === 1 ? { kind: 'single', item: b.items[0] } : b));
}

// ---------- Card della lista: riga «Risultato esatto | Multigol» ----------

/** Mercati che nella card non stanno nella fila degli anelli ma nella riga in fondo. */
export const CARD_BOARD_MARKETS = new Set(['risultato_esatto', 'multigol']);

export type CardExact = {
  item: UnifiedPrediction;
  /** Punteggio scelto dal modello (il più probabile) e la sua probabilità. */
  pick: string;
  value: number;
  /** I due punteggi successivi, per dare contesto prima del calcio d'inizio. */
  next: string[];
  /** A partita finita, se il punteggio scelto non è uscito: «uscito 2-1 · era al 9,1%». */
  actual: { score: string; value: number | null } | null;
};

export type CardMultigol = {
  item: UnifiedPrediction;
  band: MultigolBand;
  /** Tacche della mini scala (0..max, l'ultima vale "max+"). */
  max: number;
};

export function cardExact(item: UnifiedPrediction, finalScore: { home: number; away: number } | null): CardExact | null {
  const { top, rest } = exactGrid(item);
  const pickKey = (item.prediction.selection.id || '').trim();
  const all = top ? [top, ...rest] : [];
  const chosen = all.find((p) => p.key === pickKey) ?? top;
  if (!chosen) return null;
  let actual: CardExact['actual'] = null;
  if (finalScore) {
    const score = `${finalScore.home}-${finalScore.away}`;
    if (score !== chosen.key) {
      const found = (item.probabilities ?? []).find((p) => p.key === score);
      actual = { score, value: found ? found.value : null };
    }
  }
  return {
    item,
    pick: chosen.key,
    value: chosen.value,
    next: all.filter((p) => p.key !== chosen.key).slice(0, 2).map((p) => p.key),
    actual,
  };
}

export function cardMultigol(item: UnifiedPrediction): CardMultigol | null {
  const bands = multigolBands(item);
  if (bands.length === 0) return null;
  const pickKey = (item.prediction.selection.id || '').trim();
  const band = bands.find((b) => b.key === pickKey) ?? [...bands].sort((a, b) => b.value - a.value)[0];
  return { item, band, max: goalScaleMax(bands) };
}

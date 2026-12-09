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

// ---------- Tennis: linee a scala ----------

/** Mercati che possono avere più linee nella stessa partita. */
export const LADDER_MARKETS = new Set(['handicap_games', 'over_under_games']);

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

function nameWithoutLine(label: string): string {
  return label.replace(/\s*[+-]?\d+(?:[.,]\d+)?\s*$/, '').trim();
}

/**
 * Una riga per linea. Handicap: a sinistra il primo giocatore con la sua linea, a destra l'altro.
 * Over/Under: a sinistra Under, a destra Over. Ordine: dalla linea più difficile a quella più facile
 * per il lato sinistro (handicap) o per linea crescente (Over/Under).
 */
export function ladderRows(items: UnifiedPrediction[]): LadderRow[] {
  const rows: LadderRow[] = [];
  for (const item of items) {
    const probs = item.probabilities ?? [];
    const pickKey = (item.prediction.selection.id || '').toLowerCase();
    if (item.prediction.type === 'handicap_games') {
      const p1 = probs.find((p) => p.key === 'player_1');
      const p2 = probs.find((p) => p.key === 'player_2');
      if (!p1 || !p2) continue;
      rows.push({
        item,
        line: lineFrom(p1.label),
        leftLabel: nameWithoutLine(selectionLabel(p1.label)),
        left: p1.value,
        rightLabel: nameWithoutLine(selectionLabel(p2.label)),
        right: p2.value,
        pick: pickKey === 'player_1' ? 'left' : pickKey === 'player_2' ? 'right' : null,
      });
    } else {
      const over = probs.find((p) => p.key.toLowerCase() === 'over');
      const under = probs.find((p) => p.key.toLowerCase() === 'under');
      if (!over || !under) continue;
      rows.push({
        item,
        line: lineFrom(over.label),
        leftLabel: 'Under',
        left: under.value,
        rightLabel: 'Over',
        right: over.value,
        pick: pickKey === 'under' ? 'left' : pickKey === 'over' ? 'right' : null,
      });
    }
  }
  const num = (r: LadderRow) => Number(r.line.replace(',', '.'));
  if (rows[0]?.item.prediction.type === 'handicap_games') return rows.sort((a, b) => a.left - b.left);
  return rows.sort((a, b) => num(a) - num(b));
}

export type MarketBlock =
  | { kind: 'single'; item: UnifiedPrediction }
  | { kind: 'ladder'; type: string; items: UnifiedPrediction[] };

/** Le previsioni di un mercato a più linee diventano un solo blocco, al posto della prima. */
export function blocksFor(items: UnifiedPrediction[]): MarketBlock[] {
  const out: MarketBlock[] = [];
  const ladders = new Map<string, UnifiedPrediction[]>();
  for (const item of items) {
    const type = item.prediction.type;
    if (!LADDER_MARKETS.has(type)) {
      out.push({ kind: 'single', item });
      continue;
    }
    const list = ladders.get(type);
    if (list) {
      list.push(item);
    } else {
      const fresh = [item];
      ladders.set(type, fresh);
      out.push({ kind: 'ladder', type, items: fresh });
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

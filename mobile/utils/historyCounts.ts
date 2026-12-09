import type { HistoryGroup } from '../types/api.ts';

/**
 * Numeri accanto alle opzioni del pannello dello Storico, con la stessa regola del filtro del
 * backend: mercato esatto, oppure tutte le linee per i mercati salvati una riga per linea.
 * Un'opzione a zero porterebbe a una lista vuota e va spenta.
 */
/** Mercati salvati una riga per linea: il backend li filtra per famiglia (cards_line -> cards_line_4_5, ...). */
const LINE_FAMILIES = new Set(['cards_line']);

function sameMarket(stored: string, wanted: string): boolean {
  return stored === wanted || (LINE_FAMILIES.has(wanted) && stored.startsWith(`${wanted}_`));
}

export function marketCount(groups: Pick<HistoryGroup, 'market' | 'total'>[], market: string | undefined): number {
  return groups.reduce((sum, g) => (market === undefined || sameMarket(g.market, market) ? sum + g.total : sum), 0);
}

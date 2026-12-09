import type { HistoryGroup } from '../types/api.ts';

/**
 * Numeri accanto alle opzioni del pannello dello Storico. Il filtro mercato del backend confronta
 * il mercato esatto, quindi il conteggio di un'opzione è la somma dei gruppi con quel mercato:
 * un'opzione a zero porterebbe a una lista vuota e va spenta.
 */
export function marketCount(groups: Pick<HistoryGroup, 'market' | 'total'>[], market: string | undefined): number {
  return groups.reduce((sum, g) => (market === undefined || g.market === market ? sum + g.total : sum), 0);
}

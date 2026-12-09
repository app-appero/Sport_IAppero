/**
 * Mercati "colpo": risultato esatto, marcatori, cartellini giocatore. Non hanno una percentuale di successo
 * (non si puo' fare statistica): fuori da ogni conteggio, si mostra solo il colpo preso con la sua percentuale.
 * Stessi prefissi del backend (`HIT_MARKET_PREFIXES` in persistence/history.py).
 */
const HIT_MARKET_PREFIXES = [
  'risultato_esatto',
  'correct_score',
  'exact_score',
  'scorer',
  'marcator',
  'anytime_scorer',
  'first_scorer',
  'player_card',
  'player_yellow',
  'player_booking',
  // nomi reali di Soccer-Oracle: player_anytime_goalscorer, player_yellow_card
  'player_anytime',
  'player_goal',
];

export function isHitMarket(type: string | null | undefined): boolean {
  const t = (type ?? '').toLowerCase();
  return HIT_MARKET_PREFIXES.some((p) => t.startsWith(p));
}

const HIT_LABEL: Record<string, string> = {
  risultato_esatto: 'Risultato esatto',
  correct_score: 'Risultato esatto',
  exact_score: 'Risultato esatto',
};

/** Etichetta del colpo: "Risultato esatto", "Marcatore", "Cartellino giocatore". */
export function hitMarketLabel(type: string): string {
  const t = type.toLowerCase();
  if (HIT_LABEL[t]) return HIT_LABEL[t];
  // Prima i marcatori: anche player_anytime_goalscorer inizia con "player_".
  if (t.includes('scorer') || t.startsWith('marcator') || t.startsWith('player_goal')) return 'Marcatore';
  if (t.startsWith('player_')) return 'Cartellino giocatore';
  return type.replace(/_/g, ' ');
}

/** "Mario Rossi · 31%" oppure "2-1 · 11%"; senza percentuale solo la scelta. */
export function hitPickLine(selection: string, probability: number | null | undefined): string {
  return typeof probability === 'number' && Number.isFinite(probability)
    ? `${selection} · ${Math.round(probability * 100)}%`
    : selection;
}

import type { UnifiedPrediction } from '../types/api.ts';

type PickSource = Pick<UnifiedPrediction, 'prediction'>;

/** Il server manda questo id quando il modello non indica nessun esito (es. cartellini con segnale spento). */
export const NO_PICK_ID = 'no_pick';

/** False se sul mercato il modello mostra le probabilità ma non sceglie nulla: niente badge, esito o statistica. */
export function hasModelPick(pred: PickSource): boolean {
  return (pred.prediction.selection.id || '').toLowerCase() !== NO_PICK_ID;
}

/** L'1X2 del calcio viene da un modello «casa / non casa»: la scelta «non casa» è l'X2 della doppia chance. */
const H2H_DOUBLE_CHANCE: Record<string, '1X' | 'X2' | '12'> = { not_home: 'X2' };

export function h2hDoubleChancePick(pred: PickSource): '1X' | 'X2' | '12' | null {
  if (pred.prediction.type !== 'h2h') return null;
  return H2H_DOUBLE_CHANCE[(pred.prediction.selection.id || '').toLowerCase()] ?? null;
}

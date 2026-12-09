import type { Probability, UnifiedPrediction } from '../types/api.ts';

/**
 * Outcome rows of a market. When the engine sent no per-outcome probabilities the
 * single pick is shown with its confidence; with no confidence either there is
 * nothing to show (never a made-up 0%).
 */
export function outcomesFor(
  prediction: Pick<UnifiedPrediction, 'probabilities' | 'prediction'>,
): Probability[] {
  const list = prediction.probabilities ?? [];
  if (list.length > 0) return list;
  const c = prediction.prediction.confidence;
  if (typeof c !== 'number' || !Number.isFinite(c)) return [];
  return [
    {
      key: prediction.prediction.selection.id || 'sel',
      label: prediction.prediction.selection.name,
      value: c,
    },
  ];
}

/** Quanti punteggi mostra il risultato esatto prima di "Altro risultato". */
export const EXACT_SCORES_SHOWN = 6;

/**
 * Righe da mostrare nella card del mercato. Risultato esatto: i punteggi più probabili
 * (non tutti e dieci) e in coda "Altro risultato". Gli altri mercati mostrano tutte le uscite.
 */
export function displayOutcomes(
  prediction: Pick<UnifiedPrediction, 'probabilities' | 'prediction'>,
): Probability[] {
  const all = outcomesFor(prediction);
  if (prediction.prediction.type !== 'risultato_esatto') return all;
  const other = all.filter((p) => p.key.toUpperCase() === 'ALTRO');
  const scores = all
    .filter((p) => p.key.toUpperCase() !== 'ALTRO')
    .sort((a, b) => b.value - a.value)
    .slice(0, EXACT_SCORES_SHOWN);
  return [...scores, ...other];
}

/** "55%" for a 0..1 probability, "—" when it is missing or not finite. */
export function formatProbability(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

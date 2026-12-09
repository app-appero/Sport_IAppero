/** Display labels for prediction selections (Italian UI). */
export function selectionLabel(name: string | null | undefined): string {
  if (!name) return '';
  const trimmed = name.trim();
  if (/^draw$/i.test(trimmed)) return 'Pareggio';
  // Linee con la virgola italiana ("Over 21.5" -> "Over 21,5", "Sinner -3.5" -> "Sinner -3,5").
  return trimmed.replace(/(\d)\.(\d)/g, '$1,$2');
}

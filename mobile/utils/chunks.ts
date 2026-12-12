/**
 * Spezza una stringa in pezzi di al massimo `size` caratteri senza mai dividere una coppia surrogata
 * (emoji e simili): un pezzo che finisse a meta' carattere verrebbe salvato male.
 */
export function splitIntoChunks(value: string, size: number): string[] {
  if (size < 2) throw new Error('chunk size must be >= 2');
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + size, value.length);
    const last = value.charCodeAt(end - 1);
    if (end < value.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks.length > 0 ? chunks : [''];
}

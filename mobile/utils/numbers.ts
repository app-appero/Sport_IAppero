/** Numero con la virgola italiana e cifre fisse: 1.85 -> "1,85", 3.25 (1 cifra) -> "3,3". */
export function formatDecimal(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

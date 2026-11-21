/** Price with a sensible number of decimals and no exponent — "$104,210.50",
 *  "$182.44", "$0.4127", "$0.00002481". Unknown renders "—" (Sigma's rule). */
export function fmtPrice(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1000)
    return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (a >= 1) return "$" + n.toFixed(2);
  if (a >= 0.01) return "$" + n.toFixed(4);
  if (a === 0) return "$0";
  const decimals = Math.min(12, 3 - Math.floor(Math.log10(a)));
  return "$" + n.toFixed(decimals);
}

/** "78%" from 0.78. */
export const fmtConfidence = (c: number) => `${Math.round(c * 100)}%`;

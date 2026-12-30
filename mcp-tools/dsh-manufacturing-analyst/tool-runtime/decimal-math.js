// Exact base-10 arithmetic on the already bounded plotting precision domain.
function scaled(value) {
  const [whole, fraction = ''] = Math.abs(value).toFixed(6).split('.');
  return BigInt(whole + fraction) * (value < 0 ? -1n : 1n);
}
function rounded(numerator, denominator, decimals) {
  const negative = (numerator < 0n) !== (denominator < 0n);
  const magnitude = numerator < 0n ? -numerator : numerator;
  const divisor = denominator < 0n ? -denominator : denominator;
  const units = (2n * magnitude * 10n ** BigInt(decimals) + divisor) / (2n * divisor);
  return (negative ? -1 : 1) * Number(units) / 10 ** decimals || 0;
}
export function decimalCalculation(operation, values, decimals = 6) {
  const operands = values.map(scaled);
  const sum = operands.reduce((a, b) => a + b, 0n);
  if (operation === 'difference') return rounded(operands[0] - operands[1], 1000000n, decimals);
  if (operation === 'ratio_percent' || operation === 'change_percent') {
    const base = operands.at(-1);
    if (!base) return;
    const numerator = operation === 'change_percent' ? operands[0] - base : sum - base;
    return rounded(100n * numerator, base, decimals);
  }
  return rounded(sum, 1000000n, decimals);
}

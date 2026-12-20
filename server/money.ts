/**
 * Exact integer minor-unit (paise/cents) monetary arithmetic module.
 * All financial calculations use BigInt scaled by 100 to prevent floating-point drift.
 * Equivalent to Python Decimal(quantize='0.01', ROUND_HALF_UP) with deterministic residual allocation.
 */

const SCALE = 100n;

/**
 * Safely converts a numeric or string monetary amount into exact integer minor units (paise).
 */
export function toMinorUnits(value: number | string | bigint): bigint {
  if (typeof value === 'bigint') {
    return value;
  }
  const raw = typeof value === 'number' ? value.toFixed(6) : String(value).trim();
  if (!raw || !/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid monetary value: "${raw}"`);
  }

  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [intPart, fracPart = ''] = unsigned.split('.');

  const paddedFrac = (fracPart + '000').slice(0, 3);
  const kept = BigInt(paddedFrac.slice(0, 2));
  const roundDigit = Number(paddedFrac[2]);

  let total = BigInt(intPart) * SCALE + kept;
  // Standard ROUND_HALF_UP
  if (roundDigit >= 5) {
    total += 1n;
  }

  return negative ? -total : total;
}

/**
 * Converts integer minor units back to a standard 2-decimal number strictly at API output boundaries.
 */
export function fromMinorUnits(minor: bigint): number {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = abs / SCALE;
  const frac = abs % SCALE;
  const str = `${negative ? '-' : ''}${whole}.${frac.toString().padStart(2, '0')}`;
  return Number(str);
}

/**
 * Formats minor units into an INR readable string (e.g. 165000n -> "₹1,650", 38550n -> "₹385.50").
 */
export function formatMinorINR(minor: bigint): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = abs / SCALE;
  const frac = abs % SCALE;
  const formattedWhole = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = negative ? '-' : '';
  if (frac === 0n) {
    return `${sign}₹${formattedWhole}`;
  }
  return `${sign}₹${formattedWhole}.${frac.toString().padStart(2, '0')}`;
}

/**
 * Splits `total` minor units equally across `count` buckets.
 * Residual minor units (remainder after floor division) are distributed 1 paisa each
 * deterministically to the first `remainder` buckets so sum(shares) === total.
 */
export function splitEqualMinor(total: bigint, count: number): bigint[] {
  if (count <= 0) {
    throw new Error('Cannot split equally across zero or fewer participants.');
  }
  const n = BigInt(count);
  const negative = total < 0n;
  const absTotal = negative ? -total : total;
  const base = absTotal / n;
  const remainder = Number(absTotal % n);

  const result: bigint[] = [];
  for (let i = 0; i < count; i++) {
    const share = base + (i < remainder ? 1n : 0n);
    result.push(negative ? -share : share);
  }
  return result;
}

/**
 * Allocates `total` minor units proportionally across positive/non-negative `weights`
 * using Hamilton's Largest Remainder Method with deterministic tie-breaking (highest
 * fractional remainder first, then lowest index).
 * Guarantees sum(allocations) === total exactly.
 */
export function allocateProportionalMinor(total: bigint, weights: bigint[]): bigint[] {
  if (weights.length === 0) {
    return [];
  }
  if (total === 0n) {
    return weights.map(() => 0n);
  }

  let weightSum = 0n;
  for (const w of weights) {
    if (w < 0n) {
      throw new Error('Allocation weights cannot be negative.');
    }
    weightSum += w;
  }

  // If all weights are zero, fall back to equal split across buckets.
  if (weightSum === 0n) {
    return splitEqualMinor(total, weights.length);
  }

  const negative = total < 0n;
  const absTotal = negative ? -total : total;

  const floors: bigint[] = [];
  const remainders: Array<{ index: number; rem: bigint }> = [];
  let floorSum = 0n;

  for (let i = 0; i < weights.length; i++) {
    const numerator = absTotal * weights[i];
    const q = numerator / weightSum;
    const rem = numerator % weightSum;
    floors.push(q);
    floorSum += q;
    remainders.push({ index: i, rem });
  }

  const leftover = Number(absTotal - floorSum);
  remainders.sort((a, b) => {
    if (b.rem !== a.rem) {
      return b.rem > a.rem ? 1 : -1;
    }
    return a.index - b.index;
  });

  for (let k = 0; k < leftover; k++) {
    floors[remainders[k].index] += 1n;
  }

  return floors.map((v) => (negative ? -v : v));
}

/**
 * Converts positive decimal weights (e.g. [1, 2, 1.5]) to exact integer BigInt weights
 * scaled by 1000 so proportional allocation stays completely integer-based.
 */
export function toWeightUnits(values: number[]): bigint[] {
  return values.map((v) => {
    if (!Number.isFinite(v) || v < 0) {
      throw new Error(`Invalid weight value: ${v}`);
    }
    return BigInt(Math.round(v * 1000));
  });
}

export function sumMinor(values: bigint[]): bigint {
  return values.reduce((acc, v) => acc + v, 0n);
}

export function absMinor(value: bigint): bigint {
  return value < 0n ? -value : value;
}

// Fixed-point numbers on BigInt for the deep zoom's reference points: a value
// is an integer x standing for x / 2^bits. Plain JavaScript numbers run out of
// precision near a 1e15 zoom and out of range near 1e308; these never do, and
// their cost grows only with the number of bits.

/** A point of the plane at fixed-point precision: (x, y) / 2^bits. */
export interface BigPoint {
  x: bigint;
  y: bigint;
  bits: number;
}

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);

/** v = mant * 2^exp exactly, with an integer mantissa. */
export function decompose(v: number): { mant: bigint; exp: number } {
  if (!Number.isFinite(v)) throw new Error(`not a finite number: ${v}`);
  f64[0] = v;
  const hi = u32[1], lo = u32[0];
  const biased = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let exp: number;
  if (biased === 0) exp = -1074;
  else {
    mant |= 1n << 52n;
    exp = biased - 1075;
  }
  return { mant: hi >>> 31 ? -mant : mant, exp };
}

/** x * 2^k for any integer k (rounding toward minus infinity when k < 0). */
export function shift(x: bigint, k: number): bigint {
  return k >= 0 ? x << BigInt(k) : x >> BigInt(-k);
}

/** The fixed-point value of v * 2^exp at `bits` bits (exact down to 2^-bits for integer exp). */
export function fromNumber(v: number, bits: number, exp = 0): bigint {
  if (v === 0) return 0n;
  const whole = Math.floor(exp);
  if (whole !== exp) {
    v *= 2 ** (exp - whole);
    exp = whole;
  }
  const d = decompose(v);
  return shift(d.mant, d.exp + exp + bits);
}

function bitLength(x: bigint): number {
  const a = x < 0n ? -x : x;
  return a === 0n ? 0 : a.toString(2).length;
}

/** The nearest double to x / 2^bits (0 for values below the double range). */
export function toNumber(x: bigint, bits: number): number {
  const { mant, exp } = toScaled(x, bits);
  return mant * 2 ** exp;
}

/**
 * x / 2^bits as mant * 2^exp with 0.5 <= |mant| < 1, so that values far below
 * the range of a double still come out exactly (to 53 bits).
 */
export function toScaled(x: bigint, bits: number): { mant: number; exp: number } {
  if (x === 0n) return { mant: 0, exp: 0 };
  const len = bitLength(x);
  const s = len - 60;
  const top = Number(s > 0 ? x >> BigInt(s) : x << BigInt(-s));
  // top has 60 significant bits: top = x * 2^-s, so x / 2^bits = top * 2^(s - bits).
  return { mant: top / 2 ** 60, exp: s - bits + 60 };
}

/** Re-express a fixed-point value at another precision. */
export function rescale(x: bigint, from: number, to: number): bigint {
  return shift(x, to - from);
}

export function pointAt(p: BigPoint, bits: number): BigPoint {
  return { x: rescale(p.x, p.bits, bits), y: rescale(p.y, p.bits, bits), bits };
}

/** p + (dx, dy) * 2^exp, at `bits` bits (at least p's own). */
export function offsetPoint(p: BigPoint, dx: number, dy: number, exp: number, bits = p.bits): BigPoint {
  const q = pointAt(p, Math.max(bits, p.bits));
  return { x: q.x + fromNumber(dx, q.bits, exp), y: q.y + fromNumber(dy, q.bits, exp), bits: q.bits };
}

/** (a - b) as doubles scaled by 2^-exp: the offset of a from b in units of 2^exp. */
export function difference(a: BigPoint, b: BigPoint, exp: number): [number, number] {
  const bits = Math.max(a.bits, b.bits);
  const pa = pointAt(a, bits), pb = pointAt(b, bits);
  const dx = toScaled(pa.x - pb.x, bits), dy = toScaled(pa.y - pb.y, bits);
  return [dx.mant * 2 ** (dx.exp - exp), dy.mant * 2 ** (dy.exp - exp)];
}

export function pointFromNumbers(x: number, y: number, bits: number): BigPoint {
  return { x: fromNumber(x, bits), y: fromNumber(y, bits), bits };
}

/** Serialisable form (BigInt does not survive postMessage in every engine, strings do). */
export interface BigPointJson {
  x: string;
  y: string;
  bits: number;
}

export function pointToJson(p: BigPoint): BigPointJson {
  return { x: p.x.toString(16), y: p.y.toString(16), bits: p.bits };
}

export function pointFromJson(j: BigPointJson): BigPoint {
  const parse = (s: string) => (s.startsWith('-') ? -BigInt(`0x${s.slice(1)}`) : BigInt(`0x${s}`));
  return { x: parse(j.x), y: parse(j.y), bits: j.bits };
}

/** A decimal string of x / 2^bits with `digits` digits after the point (for display). */
export function toDecimal(x: bigint, bits: number, digits: number): string {
  const neg = x < 0n;
  const a = neg ? -x : x;
  const scale = 10n ** BigInt(digits);
  const v = (a * scale) >> BigInt(bits);
  const s = v.toString().padStart(digits + 1, '0');
  return `${neg ? '-' : ''}${s.slice(0, s.length - digits)}.${s.slice(s.length - digits)}`;
}

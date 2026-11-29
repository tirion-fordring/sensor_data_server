'use strict';
// Pure JavaScript numerical kernels. Inputs here are already Numbers; the realm
// facade performs the ECMAScript ToNumber operation (unary +, not Number()).
const bits = new DataView(new ArrayBuffer(8));
function decompose(x) {
  bits.setFloat64(0, x, false);
  const word = bits.getBigUint64(0, false);
  const exponent = Number((word >> 52n) & 2047n);
  const fraction = word & ((1n << 52n) - 1n);
  return { negative: (word >> 63n) !== 0n,
    significand: exponent ? fraction + (1n << 52n) : fraction,
    exponent: exponent ? exponent - 1075 : -1074 };
}
function roundedShift(n, shift) {
  if (shift <= 0) return n << BigInt(-shift);
  const s = BigInt(shift), q = n >> s, remainder = n - (q << s), halfway = 1n << (s - 1n);
  return q + (remainder > halfway || (remainder === halfway && (q & 1n)) ? 1n : 0n);
}
// Round a nonnegative integer * 2**exponent directly to the selected format.
// No intermediate float32 conversion (which would double-round half ties).
function roundBinary(n, exponent, precision = 53, minimum = -1022, maximum = 1023) {
  if (n === 0n) return 0;
  const highest = n.toString(2).length - 1 + exponent;
  if (highest > maximum) return Infinity;
  const quantum = Math.max(highest - precision + 1, minimum - precision + 1);
  const rounded = roundedShift(n, quantum - exponent);
  if (rounded !== 0n && rounded.toString(2).length - 1 + quantum > maximum) return Infinity;
  return Number(rounded) * 2 ** quantum;
}
function f16round(x) {
  if (!Number.isFinite(x) || x === 0) return x;
  const d = decompose(x);
  const rounded = roundBinary(d.significand, d.exponent, 11, -14, 15);
  return d.negative ? -rounded : rounded;
}
const ceilDiv = (a, b) => (a + b - 1n) / b;
function ratioInterval(a, b, scale) { return [a * scale / b, ceilDiv(a * scale, b)]; }
function multiply(a, b, scale) { return [a[0] * b[0] / scale, ceilDiv(a[1] * b[1], scale)]; }
function divideInteger(a, divisor) { return [a[0] / divisor, ceilDiv(a[1], divisor)]; }
// 0 <= z <= 1/3. Every arithmetic step rounds outwards. Once the next
// power is at most one fixed-point unit, the remaining tail is < 2 units.
function atanhSeries(numerator, denominator, scale) {
  const z = ratioInterval(numerator, denominator, scale), z2 = multiply(z, z, scale);
  let power = z, low = 0n, high = 0n, odd = 1n;
  for (;;) {
    const term = divideInteger(power, odd); low += term[0]; high += term[1];
    power = multiply(power, z2, scale); odd += 2n;
    if (power[1] <= 1n) return [low, high + 2n];
  }
}
const log2HalfCache = new Map();
function atanhInterval(x, precision) {
  const scale = 1n << BigInt(precision), d = decompose(x);
  const denominator = 1n << BigInt(-d.exponent);
  const numerator = denominator + d.significand;
  let divisor = denominator - d.significand;
  let k = numerator.toString(2).length - divisor.toString(2).length;
  if (numerator < (divisor << BigInt(k))) k--;
  divisor <<= BigInt(k);
  const result = atanhSeries(numerator - divisor, numerator + divisor, scale);
  if (!log2HalfCache.has(precision)) log2HalfCache.set(precision, atanhSeries(1n, 3n, scale));
  const log2Half = log2HalfCache.get(precision);
  return [result[0] + BigInt(k) * log2Half[0], result[1] + BigInt(k) * log2Half[1]];
}
// exp(y), 0 <= y <= 1/8: Taylor terms have ratio <= 1/8.
function expSmall(y, scale) {
  let term = [scale, scale], low = scale, high = scale, n = 1n;
  for (;;) {
    term = divideInteger(multiply(term, y, scale), n++);
    if (term[1] <= 1n) return [low, high + 2n];
    low += term[0]; high += term[1];
  }
}
function tanhInterval(x, precision) {
  const scale = 1n << BigInt(precision), d = decompose(x);
  let reductions = 0, y = 2 * x;
  while (y > 0.125) { y /= 2; reductions++; }
  const shift = d.exponent + 1 - reductions + precision;
  const input = shift >= 0 ? [d.significand << BigInt(shift), d.significand << BigInt(shift)]
    : [d.significand >> BigInt(-shift), ceilDiv(d.significand, 1n << BigInt(-shift))];
  let exponential = expSmall(input, scale);
  for (let i = 0; i < reductions; i++) exponential = multiply(exponential, exponential, scale);
  return [
    (exponential[0] - scale) * scale / (exponential[0] + scale),
    ceilDiv((exponential[1] - scale) * scale, exponential[1] + scale)
  ];
}
function adaptiveRound(x, kernel) {
  // Agreement of rounded enclosing bounds proves this particular rounding.
  // Precision is increased rather than applying an empirical ULP correction.
  for (let precision = 160; ; precision *= 2) {
    const interval = kernel(x, precision);
    const low = roundBinary(interval[0], -precision), high = roundBinary(interval[1], -precision);
    if (low === high) return low;
  }
}
function atanh(x) {
  if (Number.isNaN(x) || x > 1 || x < -1) return NaN;
  if (x === 1 || x === -1) return x * Infinity;
  const absolute = Math.abs(x);
  // |atanh(x)-x| < half an ulp throughout this conservative small range.
  if (absolute < 2 ** -28) return x;
  const value = adaptiveRound(absolute, atanhInterval);
  return x < 0 ? -value : value;
}
function tanh(x) {
  if (Number.isNaN(x)) return NaN;
  const absolute = Math.abs(x);
  if (absolute < 2 ** -28) return x;
  // 1-tanh(20) < 2**-54; larger arguments also round to 1.
  if (absolute >= 20) return x < 0 ? -1 : 1;
  const value = adaptiveRound(absolute, tanhInterval);
  return x < 0 ? -value : value;
}
// Numeric state only. Iterator operations live in the realm facade so even
// implicit errors (for example revoked Proxy property access) use that realm.
function createSumAccumulator() {
  let exact = 0n, negativeZeroOnly = true, positiveInfinity = false, negativeInfinity = false, nan = false;
  return {
    add(value) {
      if (!Object.is(value, -0)) negativeZeroOnly = false;
      if (Number.isNaN(value)) { nan = true; return; }
      if (value === Infinity) { positiveInfinity = true; return; }
      if (value === -Infinity) { negativeInfinity = true; return; }
      if (value === 0) return;
      const d = decompose(value), integer = d.significand << BigInt(d.exponent + 1074);
      exact += d.negative ? -integer : integer;
    },
    finish() {
      if (nan || (positiveInfinity && negativeInfinity)) return NaN;
      if (positiveInfinity) return Infinity;
      if (negativeInfinity) return -Infinity;
      if (exact === 0n) return negativeZeroOnly ? -0 : 0;
      return exact < 0n ? -roundBinary(-exact, -1074) : roundBinary(exact, -1074);
    }
  };
}
module.exports = { atanh, tanh, f16round, createSumAccumulator };

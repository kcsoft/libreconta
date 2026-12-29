/**
 * Exact base-10 fixed-point arithmetic for Romanian accounting (RON / VAT / payroll).
 * Uses BigInt scaled integers internally — zero IEEE-754 floating-point drift.
 * Rounding matches Visual FoxPro's ROUND(x, n) (half away from zero).
 */
export class Decimal {
  readonly unscaled: bigint;
  readonly scale: number;

  private constructor(unscaled: bigint, scale: number) {
    this.unscaled = unscaled;
    this.scale = scale;
  }

  static readonly ZERO = new Decimal(0n, 0);

  static from(value: string | number | bigint | Decimal): Decimal {
    if (value instanceof Decimal) return value;
    if (typeof value === "bigint") return new Decimal(value, 0);
    const s = (typeof value === "number" ? value.toString() : value).trim();
    if (!s || s === ".") return Decimal.ZERO;
    const neg = s.startsWith("-");
    const clean = neg || s.startsWith("+") ? s.slice(1) : s;
    const dot = clean.indexOf(".");
    if (dot === -1) {
      const n = BigInt(clean || "0");
      return new Decimal(neg ? -n : n, 0);
    }
    const intPart = clean.slice(0, dot) || "0";
    const fracPart = clean.slice(dot + 1);
    const n = BigInt(intPart + fracPart);
    return new Decimal(neg ? -n : n, fracPart.length);
  }

  private align(other: Decimal): [bigint, bigint, number] {
    const scale = Math.max(this.scale, other.scale);
    const a = this.unscaled * 10n ** BigInt(scale - this.scale);
    const b = other.unscaled * 10n ** BigInt(scale - other.scale);
    return [a, b, scale];
  }

  add(other: Decimal | string | number): Decimal {
    const [a, b, scale] = this.align(Decimal.from(other));
    return new Decimal(a + b, scale);
  }

  sub(other: Decimal | string | number): Decimal {
    const [a, b, scale] = this.align(Decimal.from(other));
    return new Decimal(a - b, scale);
  }

  mul(other: Decimal | string | number): Decimal {
    const o = Decimal.from(other);
    return new Decimal(this.unscaled * o.unscaled, this.scale + o.scale);
  }

  /** Round half away from zero (matching VFP ROUND(x, decimals)). */
  round(decimals = 2): Decimal {
    if (decimals >= this.scale) {
      return new Decimal(this.unscaled * 10n ** BigInt(decimals - this.scale), decimals);
    }
    const diff = this.scale - decimals;
    const factor = 10n ** BigInt(diff);
    const half = factor / 2n;
    const neg = this.unscaled < 0n;
    const abs = neg ? -this.unscaled : this.unscaled;
    const q = (abs + half) / factor;
    return new Decimal(neg ? -q : q, decimals);
  }

  div(other: Decimal | string | number, decimals = 4): Decimal {
    const o = Decimal.from(other);
    if (o.unscaled === 0n) throw new RangeError("Division by zero");
    // Scale numerator so quotient has `decimals + 1` fractional digits, then round half away from zero
    const targetScale = decimals + 1;
    const shift = targetScale + o.scale - this.scale;
    const num = shift >= 0 ? this.unscaled * 10n ** BigInt(shift) : this.unscaled / 10n ** BigInt(-shift);
    return new Decimal(num / o.unscaled, targetScale).round(decimals);
  }

  cmp(other: Decimal | string | number): -1 | 0 | 1 {
    const [a, b] = this.align(Decimal.from(other));
    return a < b ? -1 : a > b ? 1 : 0;
  }

  /** Convert to scaled integer minor units (e.g. scale=2 -> bani, scale=3 -> milli-units, scale=4 -> micro-units). */
  toMinorUnits(targetScale = 2): number {
    const r = this.round(targetScale);
    return Number(r.unscaled);
  }

  /** Construct a Decimal from scaled integer minor units (e.g. 119000 at scale=2 -> 1190.00). */
  static fromMinorUnits(units: number | bigint, scale = 2): Decimal {
    const b = typeof units === "bigint" ? units : BigInt(Math.trunc(units));
    return new Decimal(b, scale);
  }

  toFixed(decimals = 2): string {
    const r = this.round(decimals);
    const neg = r.unscaled < 0n;
    const abs = (neg ? -r.unscaled : r.unscaled).toString();
    if (decimals === 0) return (neg ? "-" : "") + abs;
    const padded = abs.padStart(decimals + 1, "0");
    const i = padded.length - decimals;
    return (neg ? "-" : "") + padded.slice(0, i) + "." + padded.slice(i);
  }

  toString(): string {
    return this.toFixed(this.scale);
  }
}

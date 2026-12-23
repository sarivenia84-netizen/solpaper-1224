// Momentum rotation with volatility filter and per-position stop, on the
// agent-fun/bars-replay/v1 shim. Structure follows the kit's momentum baseline:
// per-symbol close history, cross-multiplied momentum ranking, deferred buys
// after sells. Differences: momentum > 0 filter, a realized-volatility filter
// that excludes the 2 most volatile symbols before the top-N pick, and a
// per-position 10% stop checked on every batch. Everything is computed from
// bars already seen — deterministic, byte-identical across runs.

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK_BARS = 12;
const REBAL_EVERY = 12;
const TOP_N = 4;
const STOP_PCT = 0.10;
const VOL_EXCLUDE_TOP = 2;
const MAX_SLIPPAGE_BPS = 500;

/** Each universe symbol's latest close as of every batch so far (null before its first bar). */
const history = new Map<string, (bigint | null)[]>();
/** The next rebalance bar; max(LOOKBACK_BARS, the warm-up's batches). */
let nextRebalance = LOOKBACK_BARS;
/** Symbols to buy on this batch, chosen on the previous batch (whose sells have now filled). */
let entering: string[] | null = null;

const slots = (state: BarsState) =>
  Math.min(TOP_N, state.hello.caps.max_open_positions, state.hello.caps.max_orders_per_bar);

/** Mean absolute close-to-close return over the symbol's seen history (0 for short/flat series). */
function volatility(closes: (bigint | null)[]): number {
  const xs: number[] = [];
  for (const c of closes) if (c !== null && c !== undefined) xs.push(Number(c));
  if (xs.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < xs.length; i++) {
    if (xs[i - 1] === 0) continue;
    const r = xs[i] / xs[i - 1] - 1;
    sum += r < 0 ? -r : r;
  }
  return sum / (xs.length - 1);
}

/** The top n symbols by trailing momentum (> 0 only) among the non-most-volatile, best first. */
function target(state: BarsState, seq: number): string[] {
  const ranked: { symbol: string; now: bigint; then: bigint; vol: number }[] = [];
  for (const { symbol } of state.hello.symbols) {
    const closes = history.get(symbol) ?? [];
    const now = closes[seq];
    const then = closes[seq - LOOKBACK_BARS];
    if (now !== null && now !== undefined && then !== null && then !== undefined && then !== 0n) {
      ranked.push({ symbol, now, then, vol: volatility(closes.slice(seq - LOOKBACK_BARS, seq + 1)) });
    }
  }
  // Volatility filter: drop the VOL_EXCLUDE_TOP most volatile symbols (ties keep universe order).
  if (ranked.length > VOL_EXCLUDE_TOP) {
    const byVol = [...ranked].sort((a, b) => b.vol - a.vol);
    const cutoff = byVol[VOL_EXCLUDE_TOP - 1].vol;
    const kept = ranked.filter((r) => r.vol <= cutoff);
    if (kept.length > 0) ranked.length = 0, ranked.push(...kept);
  }
  // now_a / then_a > now_b / then_b, exactly; stable sort keeps universe order on ties.
  ranked.sort((a, b) => {
    const l = a.now * b.then;
    const r = b.now * a.then;
    return l > r ? -1 : l < r ? 1 : 0;
  });
  return ranked.filter((r) => r.now > r.then).slice(0, slots(state)).map((x) => x.symbol);
}

function buys(state: BarsState, symbols: readonly string[]): BuyInput[] {
  const { caps, fees } = state.hello;
  const room = slots(state) - state.positions.size;
  const coming = symbols.filter((s) => !state.positions.has(s) && state.close(s) !== null).slice(0, room > 0 ? room : 0);
  if (coming.length === 0) return [];
  const even = state.cash / BigInt(coming.length);
  const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
  const slice = even < byWeight ? even : byWeight;
  if (slice === 0n || slice < BigInt(fees.min_notional_quote_units)) return [];
  return coming.map((symbol) => ({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS }));
}

await runBars({
  onHello(state) {
    nextRebalance = Math.max(REBAL_EVERY, state.warmupBars);
  },
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const closes = history.get(symbol) ?? [];
      closes.push(state.close(symbol));
      history.set(symbol, closes);
    }
    // Pending buys decided on the previous batch: send them now (sells have filled).
    if (entering !== null) {
      const orders = buys(state, entering);
      entering = null;
      return orders;
    }
    // Per-position stop, every batch: close below the position's entry (cost/qty) by > STOP_PCT.
    const cap = state.hello.caps.max_orders_per_bar;
    const stops: OrderInput[] = [];
    for (const [symbol, p] of state.positions) {
      const close = state.close(symbol);
      if (close === null || p.qty === 0n || p.cost === 0n) continue;
      const entry = p.cost / p.qty;
      if (close * 100n < entry * BigInt(Math.round((1 - STOP_PCT) * 100))) {
        stops.push({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    const sells: OrderInput[] = stops.slice(0, cap);
    if (sells.length > 0) {
      // After a stop, wait for the next rebalance bar to re-select anything.
      nextRebalance = Math.max(nextRebalance, batch.seq + REBAL_EVERY);
      return sells;
    }
    if (batch.seq < nextRebalance) return [];
    nextRebalance = batch.seq + REBAL_EVERY;
    const want = target(state, batch.seq);
    const exits: OrderInput[] = [...state.positions]
      .filter(([symbol]) => !want.includes(symbol))
      .map(([symbol, p]) => ({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }));
    if (exits.length === 0) return buys(state, want);
    entering = want;
    return exits;
  },
});
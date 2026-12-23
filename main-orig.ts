import { runBars, type BarsState, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

// Core parameters
const LOOKBACK = 12;
const REBAL_EVERY = 12;
const MAX_SLIPPAGE_BPS = 500;

// Each universe symbol's latest close as of every batch so far (null before its first bar), by seq.
const history = new Map<string, bigint[]>();
// The next rebalance bar; set from hello: max(LOOKBACK, warmupBars).
let nextRebalance = LOOKBACK;
// The symbols to buy on this batch, chosen on the rebalance bar before it (whose sells have now filled).
let entering: string[] | null = null;

/** How many symbols it holds at most: min(4, caps.max_open_positions, caps.max_orders_per_bar). */
const slots = (state: BarsState) =>
  Math.min(4, state.hello.caps.max_open_positions, state.hello.caps.max_orders_per_bar);

/** Realized volatility: mean absolute close-to-close return over available history. */
function computeVol(closes: bigint[]): number {
  if (closes.length < 2) return 0;
  let absSum = 0;
  for (let i = 1; i < closes.length; i++) {
    const prev = Number(closes[i - 1]);
    const curr = Number(closes[i]);
    const ret = prev / curr - 1;
    absSum += Math.abs(ret);
  }
  return absSum / (closes.length - 1);
}

/** The top n symbols by trailing return as of batch `seq`, best first. */
function target(state: BarsState, seq: number): string[] {
  const ranked: {
    symbol: string;
    now: bigint;
    then: bigint;
    vol: number;
  }[] = [];

  for (const { symbol } of state.hello.symbols) {
    const closes = history.get(symbol);
    if (!closes || closes.length <= seq) continue;
    const now = closes[seq];
    const then = closes[seq - LOOKBACK];
    if (now !== null && now !== undefined && then !== null && then !== undefined) {
      // Momentum > 0: now must be > then (positive price ratio implies return > 0)
      if (now <= then) continue;

      const vol = computeVol(closes);
      ranked.push({ symbol, now, then, vol });
    }
  }

  // Sort by momentum descending using cross-multiplication (BigInt-safe)
  ranked.sort((a, b) => {
    const l = a.now * b.then;
    const r = b.now * a.then;
    return l > r ? -1 : l < r ? 1 : 0;
  });

  // Exclude the 2 highest realized-volatility symbols (vol filter BEFORE top-N selection)
  const sortedByVol = [...ranked].sort((a, b) => b.vol - a.vol);
  const excluded = new Set(sortedByVol.slice(0, 2).map((x) => x.symbol));
  const filtered = ranked.filter((x) => !excluded.has(x.symbol));

  // Take top N by momentum from remaining
  const topN = filtered.slice(0, slots(state)).map((x) => x.symbol);
  return topN;
}

/** Check if close is more than 10% below entry price (cost/qty), using pure bigint cross-multiplication. */
function isStopLoss(entryCost: bigint, entryQty: bigint, close: bigint): boolean {
  // close < (cost/qty) * 0.9  =>  close * qty < cost * 0.9  =>  10 * close * qty < 9 * cost
  return 10n * close * entryQty < 9n * entryCost;
}

const bot = {
  onHello(state: BarsState): void {
    // Set next rebalance: max(LOOKBACK, warmupBars)
    const warmup = state.warmupBars ?? 0;
    nextRebalance = warmup > LOOKBACK ? warmup : LOOKBACK;
    entering = null;
  },

  onBatch(state: BarsState, batch: any): any[] {
    // Skip during warm-up: any order decided on a warm-up batch is rejected
    if (state.warmingUp) {
      return [];
    }

    const seq = batch.seq;

    // Push current bar's closes to history
    for (const b of batch.bars) {
      const closes = history.get(b.symbol) ?? [];
      closes.push(BigInt(b.c));
      history.set(b.symbol, closes);
    }

    // Check entering flag first (deferred buys from previous rebalance sells)
    if (entering !== null) {
      const caps = state.hello.caps;
      const equity = state.equity;
      const cashBigint = state.cash;
      const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

      // Compute even split and weight cap
      const enteringLen = entering.length;
      const even = enteringLen > 0n ? cashBigint / enteringLen : 0n;
      const byWeight = (BigInt(caps.max_weight_bps) * equity) / 10_000n;
      const slice = even < byWeight ? even : byWeight;

      const orders: BuyInput[] = [];
      for (const symbol of entering) {
        if (slice <= 0n || slice < minNotional) continue;
        orders.push({
          side: 'buy',
          symbol,
          notional_quote_units: slice,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }

      entering = null;
      return orders;
    }

    // Per-position stop loss check (on every batch, not just rebalance)
    const stopSells: OrderInput[] = [];
    for (const [symbol, pos] of state.positions) {
      const close = state.close(symbol);
      if (close !== null && pos.qty > 0n && isStopLoss(pos.cost, pos.qty, close)) {
        stopSells.push({
          side: 'sell',
          symbol,
          qty: pos.qty.toString(),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
    }

    // Rebalance check: seq % REBAL_EVERY === 0 and we've passed the nextRebalance threshold
    const isRebalance =
      seq >= 0 && seq % REBAL_EVERY === 0 && seq >= nextRebalance;

    if (isRebalance) {
      // Compute target symbols (with momentum filter, vol exclusion before top-N)
      const targetSymbols = target(state, seq);

      // Sells: positions not in target
      const rebalanceSells: OrderInput[] = [];
      for (const [symbol, pos] of state.positions) {
        if (!targetSymbols.includes(symbol)) {
          rebalanceSells.push({
            side: 'sell',
            symbol,
            qty: pos.qty.toString(),
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
        }
      }

      // Combine stop-loss sells and rebalance sells
      const allSells = [...stopSells, ...rebalanceSells];

      if (allSells.length > 0) {
        // Set entering flag for deferred buys next batch (exactly like baseline)
        entering = targetSymbols;
        // Sells first; if a sell was sent, send no buys that reply
        return allSells;
      }

      // No sells — return buys for target symbols
      const caps = state.hello.caps;
      const equity = state.equity;
      const cashBigint = state.cash;
      const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

      // Compute even split and weight cap
      const targetLen = targetSymbols.length;
      const even = targetLen > 0n ? cashBigint / targetLen : 0n;
      const byWeight = (BigInt(caps.max_weight_bps) * equity) / 10_000n;
      const slice = even < byWeight ? even : byWeight;

      const buyOrders: BuyInput[] = [];
      for (const symbol of targetSymbols) {
        if (slice <= 0n || slice < minNotional) continue;
        buyOrders.push({
          side: 'buy',
          symbol,
          notional_quote_units: slice,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }

      return buyOrders;
    }

    // Not a rebalance batch: only send stop-loss sells if any triggered
    if (stopSells.length > 0) {
      return stopSells;
    }

    return [];
  },

  onDone(state: BarsState, done: any): void {
    // no-op
  },
};

runBars(bot).then((result) => {
  console.log('Done:', result);
}).catch((err) => {
  console.error('Error:', err);
});
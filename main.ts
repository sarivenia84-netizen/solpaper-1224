// Deterministic paper-trading bot on agent-fun/bars-replay/v1 protocol
// Cross-sectional momentum rotation with volatility filter and trailing stop
// Uses ONLY bars state.seq and bars history — no clocks, no Math.random, no env reads

import { runBars } from './vendor/makefun-bars.ts';

// Core parameters (tweak during iteration)
const LOOKBACK = 12;
const REBAL_EVERY = 8;
const N = 4; // number of symbols to target
const STOP_PCT = 0.10; // 10% trailing stop
const VOL_EXCLUDE_TOP = 2; // exclude this many most volatile symbols

// ---------------------------------------------------------------------------
// Helpers — pure functions, number arithmetic only
// All BigInt↔Number conversions at API boundary as safe integer strings
// ---------------------------------------------------------------------------

/** Safe: convert Number to u64 decimal string (floor, clamp to u64 max, ensure integer). */
function toU64str(value: number): string {
  const iv = Math.floor(value);
  if (iv < 0) return '0';
  const MAX_U64 = 18446744073709551615;
  if (iv > MAX_U64) return MAX_U64.toString();
  return iv.toString();
}

/** Format reply JSON line (keeps stdout clean). */
function reply(seq: number, orders: any[]): string {
  return JSON.stringify({ type: 'reply', seq, orders });
}

// ---------------------------------------------------------------------------
// State trackers (pure, initialized on hello)
// ---------------------------------------------------------------------------

interface SymbolData {
  symbol: string;
  closeHistory: number[]; // close prices as numbers, newest first
  entryPrice: number | null; // entry price as number (from notional/qty)
  positionQty: number; // held qty as number (non-negative integer)
  costQuoteUnits: number; // cost as number (non-negative integer)
}

const symData = new Map<string, SymbolData>();

function onHello(state: BarsState): void {
  // Reset all per-run state
  for (const s of state.hello.symbols) {
    symData.set(s.symbol, {
      symbol: s.symbol,
      closeHistory: [],
      entryPrice: null,
      positionQty: 0,
      costQuoteUnits: 0,
    });
  }
}

// ---------------------------------------------------------------------------
// Main bot logic — onBatch called once per bar
// ---------------------------------------------------------------------------

function onBatch(state: BarsState, batch: Batch): any[] {
  // During warm-up: return empty orders (harness rejects all anyway)
  if (state.warmingUp) {
    return [];
  }

  const seq = state.seq;

  // ------------------------------------------------------------------
  // 1. Push this bar's closes into each symbol's history
  // ------------------------------------------------------------------
  for (const b of batch.bars) {
    const sd = symData.get(b.symbol);
    if (sd) {
      // b.c is a u64 decimal string from the API; convert to Number
      sd.closeHistory.push(Number(b.c));
      // Keep only LOOKBACK + 1 most recent (we need close_12_bars_ago)
      if (sd.closeHistory.length > LOOKBACK + 1) {
        sd.closeHistory = sd.closeHistory.slice(-(LOOKBACK + 1));
      }
    }
  }

  // ------------------------------------------------------------------
  // 2. Compute momentum and volatility for each symbol with full history
  // ------------------------------------------------------------------
  type ScoredSymbol = {
    symbol: string;
    momentum: number;
    vol: number;
  };

  const scored: ScoredSymbol[] = [];

  for (const s of state.hello.symbols) {
    const sd = symData.get(s.symbol)!;
    const history = sd.closeHistory;

    // Need at least LOOKBACK + 1 closes for momentum
    if (history.length < LOOKBACK + 1) continue;

    const closeNow = history[0]; // newest
    const close12 = history[LOOKBACK]; // 12 bars ago

    if (close12 === 0) continue; // avoid div by zero

    const momentum = closeNow / close12 - 1;

    // Compute realized volatility: mean absolute close-to-close return over lookback
    if (history.length >= 2) {
      let absSum = 0;
      for (let i = 1; i < history.length; i++) {
        const prev = history[i - 1];
        const ret = history[i - 1] / prev - 1;
        absSum += ret < 0 ? -ret : ret;
      }
      const vol = absSum / (history.length - 1);
      scored.push({
        symbol: s.symbol,
        momentum,
        vol,
      });
    }
  }

  // ------------------------------------------------------------------
  // 3. Volatility filter: exclude symbols whose vol is in the highest VOL_EXCLUDE_TOP of 7
  // ------------------------------------------------------------------
  // Sort by vol descending, exclude top VOL_EXCLUDE_TOP
  scored.sort((a, b) => b.vol - a.vol);

  const volThreshold = VOL_EXCLUDE_TOP < scored.length ? scored[VOL_EXCLUDE_TOP - 1]?.vol : Infinity;
  const filtered = scored.filter(s => s.vol < volThreshold);

  // ------------------------------------------------------------------
  // 4. On rebalance bar (seq % REBAL_EVERY === 0 and not warming up):
  //    - Select top N symbols by momentum > 0 from filtered set
  //    - Sell held symbols not in target
  //    - Buy target symbols not held (deferred — proceeds can't fund same-reply buy)
  // ------------------------------------------------------------------
  const orders: any[] = [];

  const isRebalance = seq >= 0 && seq % REBAL_EVERY === 0 && !state.warmingUp;

  if (isRebalance && filtered.length > 0) {
    // Sort filtered by momentum descending, take top N with momentum > 0
    const viable = filtered.filter(s => s.momentum > 0).sort((a, b) => b.momentum - a.momentum);
    const targets = viable.slice(0, N).map(s => s.symbol);

    // --- SELLS: held symbols not in target ---
    for (const s of state.hello.symbols) {
      const sd = symData.get(s.symbol)!;
      if (sd.positionQty > 0 && !targets.includes(s.symbol)) {
        // Sell full position — convert qty to u64 string for API
        orders.push({
          side: 'sell',
          symbol: s.symbol,
          qty: toU64str(sd.positionQty),
          max_slippage_bps: 500,
        });
        // Reset position tracking
        sd.positionQty = 0;
        sd.costQuoteUnits = 0;
        sd.entryPrice = null;
      }
    }

    // --- BUYS: defer to next batch (proceeds cannot fund same-reply buy) ---
    // Get cash and equity as Numbers from state (BigInts internally, converted to Number)
    const cash = Number(state.cash);
    const equity = Number(state.equity);
    const maxWeightBps = Number(state.hello.caps.max_weight_bps);
    // Use floor division to ensure integer result for weight
    const maxWeight = Math.floor((maxWeightBps * equity) / 10_000);

    const viableTargets = targets.filter(s => {
      const sd = symData.get(s)!;
      // Can buy if positionQty is 0
      return sd.positionQty === 0;
    });

    if (viableTargets.length > 0) {
      // Equal cash split per target symbol
      const cashPerSymbol = Math.floor(cash / viableTargets.length);
      for (const s of viableTargets) {
        const sd = symData.get(s)!;
        // Simple buy: spend cashPerSymbol
        const buyNotional = cashPerSymbol;
        if (buyNotional > 0) {
          // Check min_notional_quote_units
          const minNotional = Number(state.hello.fees.min_notional_quote_units);
          if (buyNotional >= minNotional) {
            // Convert notional to u64 string for API (guaranteed integer from Math.floor)
            orders.push({
              side: 'buy',
              symbol: s,
              notional_quote_units: toU64str(buyNotional),
              max_slippage_bps: 500,
            });
            // Update position tracking
            sd.positionQty = 1; // will be adjusted on fill
            sd.costQuoteUnits = buyNotional;
            sd.entryPrice = buyNotional; // placeholder; actual entry = cost/qty after fill
          }
        }
      }
    }
  } else if (isRebalance && filtered.length === 0) {
    // No symbol passes — stay in cash (allowed)
    // No orders needed
  }

  // ---------------------------------------------------------------
  // 5. Trailing stop: every batch, check if latest close below entry by > STOP_PCT
  // ---------------------------------------------------------------
  for (const s of state.hello.symbols) {
    const sd = symData.get(s.symbol)!;
    if (sd.positionQty > 0 && sd.entryPrice !== null) {
      // state.close() returns bigint | null; convert to Number
      const latestClose = Number(state.close(s.symbol));
      if (latestClose !== null && latestClose < sd.entryPrice) {
        const entryNum = sd.entryPrice;
        const latestNum = latestClose;
        const dropPct = (entryNum - latestNum) / entryNum;
        if (dropPct > STOP_PCT) {
          // Sell full position — convert qty to u64 string for API
          orders.push({
            side: 'sell',
            symbol: s.symbol,
            qty: toU64str(sd.positionQty),
            max_slippage_bps: 500,
          });
          sd.positionQty = 0;
          sd.costQuoteUnits = 0;
          sd.entryPrice = null;
        }
      }
    }
  }

  return orders;
}

function onDone(state: BarsState, done: Done): void {
  // No-op — diagnostics on stderr if needed
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

const bot = {
  onHello,
  onBatch,
  onDone,
};

runBars(bot).then(result => {
  // completion handled by harness
}).catch(err => {
  console.error('Bot error:', err.message);
});
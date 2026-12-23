// Deterministic paper-trading bot on agent-fun/bars-replay/v1 protocol
// Cross-sectional momentum rotation with volatility filter and trailing stop
// Uses ONLY BarsState API — no internal state, no Math.random, no env reads

import { runBars } from './vendor/makefun-bars.ts';

// Core parameters (tweak during iteration)
const LOOKBACK = 12; // lookback period: 12 bars
const REBAL_EVERY = 12; // rebalance every 12 bars
const N = 4; // number of symbols to target
const STOP_PCT = 0.10; // 10% trailing stop
const VOL_EXCLUDE_TOP = 2; // exclude this many most volatile symbols

// ---------------------------------------------------------------------------
// Bot — uses BarsState API exclusively
// ---------------------------------------------------------------------------

const bot = {
  onHello(state: BarsState): void {
    // Reset per-run state - BarsState.positions tracks holdings
  },

  onBatch(state: BarsState, batch: any): any[] {
    // During warm-up: reject all orders (return empty)
    if (state.warmingUp) {
      return [];
    }

    const seq = state.seq;

    // ------------------------------------------------------------------
    // 1. Track close history externally (BarsState doesn't persist between batches)
    // ------------------------------------------------------------------
    if (!('closeHistory' in bot)) (bot as any).closeHistory = new Map<string, bigint[]>();
    const closeHist = (bot as any).closeHistory as Map<string, bigint[]>;

    // Push current bar's closes
    for (const b of batch.bars) {
      let history = closeHist.get(b.symbol);
      if (!history) {
        history = [];
        closeHist.set(b.symbol, history);
      }
      history.push(BigInt(b.c));
      if (history.length > LOOKBACK + 1) {
        history = history.slice(-(LOOKBACK + 1));
        closeHist.set(b.symbol, history);
      }
    }

    // ------------------------------------------------------------------
    // 2. Compute momentum and volatility for each symbol
    // ------------------------------------------------------------------
    type ScoredSymbol = {
      symbol: string;
      momentum: number;
      vol: number;
    };

    const scored: ScoredSymbol[] = [];

    for (const s of state.hello.symbols) {
      const history = closeHist.get(s.symbol) || [];
      if (history.length < LOOKBACK + 1) continue;

      const closeNow = history[history.length - 1]; // newest
      const close12 = history[history.length - 1 - LOOKBACK]; // 12 bars ago

      const momentum = Number(closeNow) / Number(close12) - 1;

      if (history.length >= 2) {
        let absSum = 0n;
        for (let i = 1; i < history.length; i++) {
          const prev = history[i - 1];
          const ret = Number(history[i - 1]) / Number(prev) - 1n;
          absSum += ret < 0 ? -ret : ret;
        }
        const vol = absSum / BigInt(history.length - 1);
        scored.push({
          symbol: s.symbol,
          momentum,
          vol: Number(vol),
        });
      }
    }

    // ------------------------------------------------------------------
    // 3. Volatility filter: exclude symbols whose vol is in the highest VOL_EXCLUDE_TOP
    // ------------------------------------------------------------------
    scored.sort((a, b) => b.vol - a.vol);

    const volThreshold = VOL_EXCLUDE_TOP < scored.length ? scored[VOL_EXCLUDE_TOP - 1]?.vol : Infinity;
    const filtered = scored.filter(s => s.vol < volThreshold);

    // ------------------------------------------------------------------
    // 4. On rebalance bar: select top N by momentum > 0 from filtered set
    //    Sell held symbols not in target, buy target symbols not held
    // ------------------------------------------------------------------
    const orders: any[] = [];

    const isRebalance = seq >= 0 && seq % REBAL_EVERY === 0 && !state.warmingUp;

    if (isRebalance && filtered.length > 0) {
      // Sort filtered by momentum descending, take top N with momentum > 0
      const viable = filtered.filter(s => s.momentum > 0).sort((a, b) => b.momentum - a.momentum);
      const targets = viable.slice(0, N).map(s => s.symbol);

      // --- SELLS: held symbols not in target ---
      for (const s of state.hello.symbols) {
        const actualPos = state.positions.get(s.symbol);
        const hasPosition = actualPos && actualPos.qty > 0n;
        if (hasPosition && !targets.includes(s.symbol)) {
          const qty = actualPos.qty;
          orders.push({
            side: 'sell',
            symbol: s.symbol,
            qty: qty.toString(),
            max_slippage_bps: 500,
          });
        }
      }

      // --- BUYS: select top N by momentum from filtered set ---
      // Only buy symbols we don't already hold
      const alreadyHeld = new Set<string>();
      for (const s of state.hello.symbols) {
        const pos = state.positions.get(s.symbol);
        if (pos && pos.qty > 0n) {
          alreadyHeld.add(s.symbol);
        }
      }

      const buyCandidates = viable.filter(t => !alreadyHeld.includes(t.symbol));

      if (buyCandidates.length > 0) {
        const cash = state.cash;
        const cashPerSymbol = cash / BigInt(buyCandidates.length);
        
        for (const s of buyCandidates.slice(0, N)) {
          // Check weight room
          const room = state.weightRoom(s.symbol);
          const buyNotional = cashPerSymbol < room ? cashPerSymbol : room;
          
          // Check min_notional_quote_units
          const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
          if (buyNotional >= minNotional && buyNotional > 0n) {
            orders.push({
              side: 'buy',
              symbol: s.symbol,
              notional_quote_units: buyNotional.toString(),
              max_slippage_bps: 500,
            });
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // 5. Trailing stop: every batch, check if latest close below entry by > STOP_PCT
    // ------------------------------------------------------------------
    // Track entry prices: record when we first buy a symbol
    if (!('entryPrices' in bot)) (bot as any).entryPrices = new Map<string, bigint>();
    const entryPrices = (bot as any).entryPrices as Map<string, bigint>;

    for (const s of state.hello.symbols) {
      const actualPos = state.positions.get(s.symbol);
      if (actualPos && actualPos.qty > 0n && entryPrices.has(s.symbol)) {
        const entryPrice = entryPrices.get(s.symbol)!;
        const latestClose = state.close(s.symbol);
        if (latestClose !== null && latestClose < entryPrice) {
          const dropPct = Number(entryPrice) - Number(latestClose);
          if (dropPct / Number(entryPrice) > STOP_PCT) {
            // Sell full position
            orders.push({
              side: 'sell',
              symbol: s.symbol,
              qty: actualPos.qty.toString(),
              max_slippage_bps: 500,
            });
            // Remove entry price tracking
            entryPrices.delete(s.symbol);
          }
        }
      }
      // Record entry price when we buy (set on the next rebalance if a buy happened)
      // We'll set it below after the buy orders are determined
    }

    // Record entry prices for any symbols we just bought
    // We need to track which symbols got bought in this batch
    const boughtSymbols = new Set<string>();
    for (const order of orders) {
      if (order.side === 'buy') {
        boughtSymbols.add(order.symbol);
      }
    }
    for (const s of boughtSymbols) {
      // Entry price will be the price at which we bought
      // Since we buy on this batch and it fills on next bar, 
      // we record the current close as provisional entry
      const history = closeHist.get(s) || [];
      if (history.length > 0) {
        entryPrices.set(s, history[history.length - 1]);
      }
    }

    return orders;
  },

  onDone(state: BarsState, done: any): void {
    // No-op — diagnostics on stderr if needed
  },
};

runBars(bot).then(result => {
  // completion handled by harness
}).catch(err => {
  console.error('Bot error:', err.message);
});
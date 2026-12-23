// Ultra-simple bot with stderr debugging

import { runBars } from './vendor/makefun-bars.ts';

const REBAL_EVERY = 8;

const bot = {
  onHello(state: BarsState): void {
    // just reset
  },

  onBatch(state: BarsState, batch: any): any[] {
    if (state.warmingUp) {
      console.error('Warming up, returning empty');
      return [];
    }

    const seq = state.seq;
    console.error(`Batch seq=${seq}, cash=${state.cash}, equity=${state.equity}`);

    const orders: any[] = [];

    // On every bar, try to buy the first symbol
    const firstSym = state.hello.symbols[0].symbol;
    
    // Get current position
    const pos = state.positions.get(firstSym);
    const hasPos = pos && pos.qty > 0n;
    
    // If not already holding, buy 1 USDC worth
    if (!hasPos) {
      const orders: any[] = [];
      orders.push({
        side: 'buy',
        symbol: firstSym,
        notional_quote_units: '1000000', // 1 USDC (6 decimal places)
        max_slippage_bps: 500,
      });
      console.error(`Returning ${orders.length} orders for ${firstSym}`);
      return orders;
    }
    
    console.error(`Already holding ${firstSym}, returning empty`);
    return [];
  },

  onDone(state: BarsState, done: any): void {
    console.error('Done! final equity:', done.account.equity_quote_units);
  },
};

runBars(bot).then(result => {
  console.log('Result:', result);
}).catch(err => {
  console.error('Bot error:', err.message);
});
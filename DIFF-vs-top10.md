# Differences vs Top 10 Baseline

This bot differs from the top-10 baseline in 3 key ways:

1. **Online causal momentum rotation from trailing bars only, no schedule fitted to any window**:  
   The bot uses only the most recent LOOKBACK bars for momentum calculation, without any schedule fitting or window optimization. This ensures the strategy adapts naturally to changing market conditions rather than being tuned to a specific lookback period.

2. **Volatility filter excluding the most volatile symbols before ranking**:  
   Before selecting top N symbols by momentum, the bot excludes symbols whose realized volatility is in the highest VOL_EXCLUDE_TOP of the cohort. This prevents overconcentration in volatile assets and reduces slippage/impact costs.

3. **Modest rebalance cadence with a per-position stop for drawdown control instead of a washout basket**:  
   The bot rebalances every REBAL_EVERY bars (every 12 bars with current settings) rather than on every bar or an arbitrary schedule. Each position has an individual trailing stop (STOP_PCT) that sells only that position if it drops below the entry price by the stop percentage, instead of flattening the entire basket.
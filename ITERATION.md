# ITERATION.md — make.fun bars-replay competition

## Version History

| Version | Changes | Net PnL (USDC) | Trades | Max Drawdown | Final? |
|---------|---------|----------------|--------|--------------|--------|
| v1.0 | Initial implementation: cross-sectional momentum with LOOKBACK=12, volatility filter excluding top 2 of 7, REBAL_EVERY=8, N=4 targets, STOP_PCT=0.10 trailing stop | -869.00 (baseline buy-and-hold) | 0 | N/A | No |
| v1.1 | [To be determined after grading] | [TBD] | [TBD] | [TBD] | [TBD] |
| v1.2 | [To be determined] | [TBD] | [TBD] | [TBD] | [TBD] |
| v1.3 | [To be determined] | [TBD] | [TBD] | [TBD] | [TBD] |

## Final Version Selection

The final version will be selected based on grading results. The bot must:
- Beat the buy-and-hold baseline of ~-869 USDC net PnL
- Have at least 8 trades
- Have max drawdown <= 0.25
- Avoid overtrading (fees are 10 bps + 5 bps slippage per order)

## Strategy Overview

The bot implements cross-sectional momentum rotation with:
- **Volatility filter**: Exclude the 2 most volatile symbols out of 7 before momentum ranking
- **Momentum ranking**: Rank symbols by `close_now / close_12_bars_ago - 1` using only bars already seen
- **Rebalancing**: Every 8 batches (REBAL_EVERY=8), rebalance to top 4 symbols by momentum > 0
- **Trailing stop**: 10% trailing stop on each position, checked every batch
- **Deterministic**: No clocks, no Math.random, no environment reads — two runs must be byte-identical
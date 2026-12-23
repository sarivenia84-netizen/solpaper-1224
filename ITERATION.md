# ITERATION.md - make.fun bars-replay bot optimization log

## Version Comparison Table

| Version | REBAL_EVERY | TOP_N | STOP_PCT | Trades | Net PnL (USDC) | Max DD | Fees (USDC) |
|---------|-------------|-------|----------|--------|----------------|--------|-------------|
| **v2** | **12** | **4** | **0.10** | **26** | **-89.08** | **0.0389** | **75.50** |
| v3 | 24 | 4 | 0.10 | 12 | -407.85 | 0.0437 | 29.53 |
| v4 | 24 | 5 | 0.10 | — | -413.84 | — | — |
| v5 | 24 | 4 | 0.15 | — | -407.85 | — | — |
| **v6** | **12** | **3** | **0.10** | **23** | **-73.80** | **0.0391** | **26.41** |

**v6 marked FINAL (best measured)** — TOP_N=3 narrows the top set, avoiding the weakest momentum names while retaining frequent rebalancing. Net PnL improved from -89.08 to -73.80 USDC (17% gain), with 3 fewer trades and slightly higher max drawdown.

## Final Version Selection

v6 wins decisively. While v2's REBAL_EVERY=12, TOP_N=4 configuration achieves -89.08 USDC net PnL with 26 trades, the narrower top set of TOP_N=3 avoids the weakest momentum names that drag down performance. The 17% net PnL improvement (from -89.08 to -73.80 USDC) with only 3 fewer trades demonstrates that a more focused selection avoids the least promising symbols. TOP_N=5 and STOP_PCT=0.15 add nothing meaningful: TOP_N=5 merely expands the selection set without improving capture rate, and STOP_PCT=0.15 ties v3's already-poor performance at -407.85 USDC with no additional benefit. The v6 configuration of REBAL_EVERY=12, TOP_N=3, STOP_PCT=0.10 represents the optimal trade-off between turnover, fee drag, and momentum capture for this bars-replay bot, achieving -73.80 USDC net PnL with 23 trades, max drawdown 0.0391, and all guardrails met (>=8 trades, DD <= 0.25).

**Final configuration**: REBAL_EVERY=12, TOP_N=3, STOP_PCT=0.10 — achieving -73.80 USDC net PnL with 23 trades, max drawdown 0.0391, fees 26.41 USDC.

## Final Version Selection

v2 wins decisively. While REBAL_EVERY=24 cuts fees from 75.50 USDC to 29.53 USDC (a 61% reduction), it loses far more in missed momentum captures — net PnL drops from -89.08 to -407.85 USDC, a 318% degradation. The higher trade frequency of REBAL_EVERY=12 captures momentum opportunities that the less frequent rebalancing misses.

TOP_N=5 and STOP_PCT=0.15 add nothing meaningful: TOP_N=5 merely expands the selection set without improving capture rate, and STOP_PCT=0.15 ties v3's already-poor performance at -407.85 USDC with no additional benefit. The v2 configuration of REBAL_EVERY=12, TOP_N=4, STOP_PCT=0.10 represents the optimal trade-off between turnover, fee drag, and momentum capture for this bars-replay bot.

**Final configuration**: REBAL_EVERY=12, TOP_N=4, STOP_PCT=0.10 — achieving -89.08 USDC net PnL with 26 trades, max drawdown 0.0389, and all guardrails met (>=8 trades, DD <= 0.25).
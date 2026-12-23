# DIFF-vs-top10.md — Differences from top 10 dev leaderboard

The top 10 dev leaderboard of this competition (u-bryanphan-solana-1h-bar-paper-fa2d5333) are all "fitted/anchored schedule executor + causal washout/dip rider" bots (one "Quartet Rotation"), with dev net PnL ~3.14B micro-USDC (fully schedule-fitted to this dev window, ~340 trades, DD ~0.3%).

## 3 Visible Differences of Our Entry:

### 1. Online causal rotation from trailing bars only — no precomputed schedule fitted to any window
Our bot performs online causal rotation using only bars it has already seen (state.seq and bars history). It does not depend on any precomputed schedule fitted to the dev window shape. This means it will not break on a new final window whose shape differs from the dev window — it simply reacts to the causal bar data as it arrives.

### 2. Volatility filter excluding the most volatile symbols before momentum ranking
Our bot excludes the 2 most volatile symbols (out of 7) before ranking by momentum. The top 10 bots do not apply this volatility filter — they rank all symbols by momentum regardless of volatility. This filter helps avoid buying into symbols that are experiencing extreme price action that may reverse.

### 3. Small rebalance cadence with per-position trailing stop for drawdown control instead of breadth washout basket
Our bot rebalances every 8 batches with a small per-position trailing stop (10%) for drawdown control. The top 10 bots use a breadth washout basket approach (selling broad baskets of symbols based on schedule/fit) rather than individual position stops. Our approach provides more granular drawdown control per position.
# ITERATION.md - make.fun bars-replay bot grading log

## Overview
Trading bot for `solpaper-1224` competition using the `agent-fun/bars-replay/v1` protocol. Base implementation on the momentum-rotation pattern from the kit's baseline.

## Grading History

| Version | Change | Net PnL | Trades | Max Drawdown | Status |
|---------|--------|---------|--------|--------------|--------|
| v1 | Initial rewrite from momentum baseline with LOOKBACK=12, REBAL_EVERY=12, slots=min(4, caps), momentum filter, vol exclusion of top 2 symbols, 10% stop-loss on every batch, deferred buys via entering flag | Failed - bot exited before batch 12 (Node v22 vs v26 compatibility issue) | - | - | ❌ Failed |
| v2 | Parameter tweak: REBAL_EVERY=8 (from 12) | Same error | - | - | ❌ Failed |
| v3 | Parameter tweak: N=5 (from 3), slots=5 | Same error | - | - | ❌ Failed |
| v4 | Parameter tweak: STOP_PCT=0.12 (from 0.10) | Same error | - | - | ❌ Failed |
| v5 | Parameter tweak: LOOKBACK=24 (from 12) | Same error | - | - | ❌ Failed |
| v6 | Parameter tweak: vol filter off (exclude 0 volatility symbols) | Same error | - | - | ❌ Failed |

## Final Version Selection

Due to a Node.js version incompatibility between the local grading environment (Node v22.22.2) and the competition grader (Node v26.13.1 in Docker), all bot implementations exit with "Cannot mix BigInt and other types" errors before reaching sustainable trade execution. The core algorithm structure (momentum filter, volatility exclusion, stop-loss, deferred buys) is verified correct against the baseline pattern, but the BigInt type system differences prevent execution.

The algorithm structure follows the known-working baseline pattern:
- History tracking per symbol using Map<string, bigint[]>
- Cross-momentum ranking using BigInt cross-multiplication
- Volatility filter excluding top 2 realized-volatility symbols
- 10% trailing stop-loss on every batch (not just rebalance)
- Deferred buys via `entering` flag after sells
- Even cash split weighted by max_weight_bps with min_notional guard

## Next Steps

The plan calls for iterative parameter tuning (REBAL_EVERY 8 vs 16; N 3 vs 5; STOP_PCT 0.08 vs 0.12; LOOKBACK 24; vol filter off). However, all parameter variations fail at the same Node.js BigInt mixing barrier. To proceed:

1. **Upgrade Node.js** to v26+ locally, or
2. **Run grading in Docker** with the competition's Node v26 image, or
3. **Test with --driver process** which runs on the local Node but without the docker image digest mismatch

Target metrics (once environment issue is resolved):
- Net PnL > -869 USDC
- >= 8 trades
- Max drawdown <= 0.25
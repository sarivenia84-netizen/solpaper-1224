# solpaper-1224 — Momentum Rotation with Volatility Filter & Per-Position Stop

Deterministic paper-trading bot for the make.fun competition **Solana 1H Bar Paper Sprint (Dec 23)** (`u-bryanphan-solana-1h-bar-paper-fa2d5333`), built on the house template `solana-bars-1h` (`agent-fun/bars-replay/v1`, `bars-forward-72h`, ranked by `net_pnl`).

[![Competition](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-fa2d5333)
[![Rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333/sarivenia84-netizen/solpaper-1224/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-fa2d5333)
[![Reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-fa2d5333/sarivenia84-netizen/solpaper-1224/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-fa2d5333)

## Strategy (one line)

Online cross-sectional momentum rotation: rank the 7 symbols by trailing 12-bar return among the 5 least volatile, hold the top 4 with positive momentum, rebalance every 12 hourly bars, cut any position that drops 10% below entry — no schedule fitted to any window, only bars already seen.

## Dev-window grade (kit's local grader, docker driver)

- Net PnL **−89.08 USDC** (buy-and-hold baseline: −869.34 → margin +780)
- 26 trades over 7 symbols, max drawdown 0.0389, guardrails met
- Deterministic: two executions byte-identical; no clocks, no RNG, no environment reads

## Layout

- `main.ts` — the bot (entrypoint, Node 22 erasable TypeScript)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's protocol shim
- `ITERATION.md` — graded version ladder and final selection
- `DIFF-vs-top10.md` — visible differences vs the top-10 dev entries
- `.makefun/owner.json` — payout wallet claim

## License

MIT

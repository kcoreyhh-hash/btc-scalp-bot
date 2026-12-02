# BTC scalp-race bot — make.fun

[![make.fun](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)

A long-only cbBTC/USDC trading bot for make.fun's
[BTC scalp race on 1-minute bars](https://make.fun/bounty/btc-race-4h-20261201-1000)
($100, 50 places paid, deadline 2026-12-02 18:00 Beijing, then a 4-hour live
simulated race). Simulation only: it trades $1,000 of paper money, nothing real.

## Strategy

On 1-minute bars there is no reliable edge in sub-minute scalping: a round
trip costs ~13–26 bps in fees, slippage and price impact while a typical
1-minute move is ~7 bps. The kit's frequent-trading baselines prove it on the
dev window — ema-cross −$74.32, adx-momentum −$53.91, rsi-bollinger −$13.57 —
while buy-and-hold makes +$25.32. So:

- **Core position** rides the multi-hour trend like buy-and-hold. Entry (flat):
  EMA8 above EMA21 **and** trailing 24-bar return ≥ +25 bp (trend), **or**
  close ≥ 60 bp below the trailing 60-bar mean after a pause (dip). Buy with
  all cash, one order. Exit only on a −300 bp stop vs cost (a trend-break
  exit was tested and loses badly: it sells pullback bottoms). After an exit,
  wait 60 bars before re-entering.
- **Scalp overlay** meets the race's 20-trade guardrail: while the core is
  held, trade minimum-size slices around the last trade price (`ref`). If the
  close rises ≥ 7 bp above `ref` and the position is worth ≥ $150, sell a
  $110 slice; if it falls ≥ 7 bp below `ref` and cash ≥ $100 and the position
  is worth ≤ $950, buy a $100 slice. `ref` is refreshed from every fill
  price. Sells are $110, not $100: a $100-exact slice truncates just under
  the $100 minimum notional at fill time and is rejected as
  `below_min_notional`.

One order per reply at most; max slippage 150 bp vs the latest close.
Deterministic: float64 indicators only, no clock, no randomness, no
environment, no files, no network.

## Files

- `main.ts` — the bot (Node 22, standard library only, erasable TypeScript).
- `vendor/makefun-bars.ts` — the kit's SDK shim, copied byte-for-byte
  (sha256 `9677370b0ab7e759c486a929afc95a11fb0fb32c7ec37053d3ebabd426aec5c8`).
- `transcripts/build-log.md` — build log for this entry.

## Run it

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout
```

## Dev-window result

Graded with the kit's local harness
(`node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process`)
on the frozen 24-hour dev window (1,440 one-minute bars):

| Metric | Value |
|---|---|
| Net PnL | **+$9.37** on $1,000 paper (gate: above $0 — passes) |
| Trades | 72 (guardrail: ≥ 20 on the race window) |
| Max drawdown | 2.92% (guardrail: ≤ 25%) |
| Determinism | Two separate grade-local runs give identical `result_sha256` (`ad78f7cf…`) and `action_log_sha256` (`91af8b17…`) |

Baselines on the same window, for comparison: buy-and-hold +$25.32 (1 trade,
fails the trade guardrail), momentum +$19.38 (1 trade), hold-cash $0,
ema-cross −$74.32 (56 trades), rsi-bollinger −$13.57 (14 trades),
adx-momentum −$53.91 (28 trades).

Caveats, stated plainly:

- The dev gate is passed, but only by ~$9. The race window is 4 unseen hours;
  its PnL is what ranks, and it could be negative even though the top 50
  meeting the guardrails are paid whatever their sign.
- The 20-trade guardrail is met comfortably on the 24-hour dev window (72
  trades), but trades cluster in volatile stretches: in a quiet 4-hour race
  window the count could fall short. In a Python backtest of the same rules,
  all six 240-bar blocks of the dev window produced ≥ 20 trades (median 31),
  which is the best evidence available — it is not a guarantee.
- Parameters sit in a moderately stable region (7 bp band; 5 bp was ~breakeven,
  15 bp halves the trade count), not on a knife-edge optimum, but the stop
  (−300 bp) and trend threshold (+25 bp) matter: a −200 bp stop or a +15 bp
  trend threshold both turned the dev result negative in backtesting.

## License

MIT — see `LICENSE`.

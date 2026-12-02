# Build log — BTC scalp-race bot (btc-race-4h-20261201-1000)

> NOTE: this is a hand-written build log, not a Claude Code / Codex JSONL
> harness session transcript. The survival-game entry in the same bounty
> series was rejected for exactly this reason ("not a Claude Code or Codex
> JSONL transcript"), so this log on its own may not satisfy the transcript
> gate — flagging that here rather than claiming otherwise.

## 2026-12-02 ~12:01 UTC — kit and rules

- Downloaded the official kit from
  `https://make.fun/c/btc-race-4h-20261201-1000/kit` (18.9 MB tarball) and
  read `RULES.txt`, `kit.json`, `protocol.schema.json`, the SDK shim
  (`sdk/makefun-bars.ts`) and the baselines.
- Verified the contract: bot at repo root as `main.ts` (Node 22), protocol
  `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin/stdout),
  $1,000 USDC start, long-only, max 1 position, max 16 orders/reply,
  min buy $100, fills at the next bar's open, fee 4 bps + slippage 2 bps +
  constant-product price impact against the bar's open depth, positions
  flattened at the last close. Dev gate: net PnL > $0 on the frozen 24 h
  dev window (1,440 bars). Race guardrails: ≥ 20 trades, max drawdown
  ≤ 25% on the 240-bar race window. Ranking by race-window net PnL.

## Data exploration

- Dev window: cbBTC 59,207 → 60,926 USDC (+2.90%), mostly one up-leg in
  the third quarter. 1-minute return stdev 7.5 bp, p95 |move| 15 bp.
  Round trip costs ~13–26 bp, so 1-minute scalping has no edge.
- Return lag-1 autocorrelation +0.108 (slight momentum); dip mean-reversion
  is weak (after a ≥30 bp dip vs the 20-bar mean, mean 10-bar forward
  return is only +5.8 bp, median −1.3 bp — below round-trip cost).
- Baselines graded locally (`grade-local --driver process`): buy-and-hold
  +$25.32 (1 trade), momentum +$19.38 (1), hold-cash $0, ema-cross
  −$74.32 (56 trades), rsi-bollinger −$13.57 (14), adx-momentum −$53.91 (28).

## Strategy iterations (Python backtest mirroring the harness fill model)

1. Full-size dip bot (dip 60 bp vs 60-bar mean, TP 50 bp, stop 200 bp):
   +$15.64 but only 8 trades in 24 h — would fail the race's 20-trade bar.
2. Tranche dip/trend bot: negative (−$9 to −$15); exits dominated by
   mean-cross/trend-break selling.
3. Core + scalp overlay: core rides the trend, $100 slices scalp ±5 bp
   around the last trade price. First Python version said +$11.23, but it
   set the scalp reference to the decision close — a 1-bar lookahead
   advantage the real harness does not give.
4. Fixed the backtest to set the reference from the fill price (as the
   real bot does): 5 bp band fell to ≈ breakeven (−$0.46 Python /
   −$2.53 official grader). 7 bp band: +$10.66 Python.
5. Two real bugs found by grading the TS bot (not by the backtest):
   - `ref` was divided by 100,000 while closes are raw price units, so
     the scalp-sell condition was always true.
   - A $100-exact sell slice truncates just under the $100 minimum
     notional and is rejected as `below_min_notional` on every bar.
     Sells are now $110.

## Final result (official kit grader, process driver)

```
node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process
status finished, valid True, error None
net PnL  +$9.369896   (dev gate: > $0 — PASS)
trades   72           (race guardrail: >= 20)
max DD   2.92%        (race guardrail: <= 25%)
result_sha256     ad78f7cf6096a6fc90089e9050d8328f7c3f44ea69feb7f9da929c9b83aeffa1
action_log_sha256 91af8b17860416e854374d4c5566a4270dd999db2e50a2915d9cc15c1d993923
```

Two separate grade-local runs produced identical `result_sha256` and
`action_log_sha256` — deterministic.

## Files

- `main.ts` — the bot. `vendor/makefun-bars.ts` — kit SDK shim, copied
  byte-for-byte (sha256 `9677370b…`). `README.md`, `LICENSE` (MIT).

## Known limits (honest)

- Dev gate passes by ~$9 only; the race window is unseen and its PnL is
  what ranks.
- Trade count clusters in volatile stretches; the 20-trade race guardrail
  is met on the dev window (72 trades) and in all six 240-bar blocks of a
  Python backtest (median 31), but a quiet 4-hour race window could fall short.
- A −200 bp stop or a +15 bp trend threshold both turned the dev result
  negative in backtesting — the parameters are in a moderately stable
  region, not a wide one.

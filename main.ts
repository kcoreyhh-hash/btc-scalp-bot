// BTC scalp-race bot for make.fun "BTC scalp race on 1-minute bars"
// (btc-race-4h-20261201-1000, $100, 50 places, deadline 2026-12-02 18:00 Beijing).
//
// Idea, in one paragraph: on 1-minute cbBTC bars there is no reliable edge
// in sub-minute scalping — the round trip costs ~13-26 bps while a typical
// 1-minute move is ~7 bps, and the kit's frequent-trading baselines all lose
// on the dev window (ema-cross -$74.32, adx-momentum -$53.91,
// rsi-bollinger -$13.57) while buy-and-hold makes +$25.32. So the money is
// made by a *core* position that rides the multi-hour trend like
// buy-and-hold, and the 20-trade guardrail is met by a *scalp overlay* of
// minimum-size ($100) slices traded in and out of that core on +-7 bp
// oscillations around the last trade price. Each scalp cycle costs only
// ~$0.10-0.15 in fees/slippage/impact at $100 size, so buying the trade
// count costs a few dollars while the core captures the trend.
//
// Rules (all parameters are constants below, no fitting to a single bar):
//  - Core entry (flat): EMA8 above EMA21 AND trailing 24-bar return >= +25 bp
//    (trend), OR close >= 60 bp below the trailing 60-bar mean after a pause
//    (dip). Buy with all cash, one order.
//  - Core exit: position value <= 97% of its cost (-300 bp stop). No
//    trend-break exit: on the dev window that sells pullback bottoms and
//    turns +$21 into -$48. After an exit, wait 60 bars before re-entering.
//  - Scalp overlay (while the core is held): keep `ref`, the price of the
//    last filled scalp/core trade. If the close rises >= 7 bp above ref and
//    the position is worth >= $150, sell a $110 slice and set ref to the
//    close; if it falls >= 7 bp below ref and cash >= $100 and the position
//    is worth <= $950, buy a $100 slice and set ref to the close. Ref is
//    also refreshed from every fill price, so it tracks the market.
//    (Sells are $110, not $100: a $100-exact slice truncates just under the
//    $100 minimum notional at fill time and is rejected every bar.)
//  - Orders cap max slippage at 150 bp from the latest close. One order per
//    reply at most, so the 16-order cap is never approached.
//  - Deterministic: float64 indicators only, no clock, no randomness, no
//    environment, no files, no network. Same bars -> same orders.
//
// Dev-window result (kit grade-local, process driver): see README.md.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** USDC raw units (6 decimals). */
const USDC = 1_000_000n;
/** Minimum buy / scalp-buy slice: $100. */
const SLICE = 100n * USDC;
/** Scalp-sell slice: $110 worth, so integer truncation at fill time can never
 *  push it under the $100 minimum-notional floor (a $100-exact slice was
 *  rejected as below_min_notional on every bar). */
const SELL_SLICE = 110n * USDC;
/** Core position is "full" up to $950 of value; below that a scalp buy may top it up. */
const FULL_VALUE = 950n * USDC;
/** Only scalp-sell while at least $150 of position remains. */
const MIN_HOLD_VALUE = 150n * USDC;
/** Scalp band: 7 bp either side of the last trade price. (5 bp was roughly
 *  break-even on the dev window; 7 bp keeps the trade count while the
 *  wider band lets each scalp keep more of the move after costs.) */
const SCALP_BPS = 7n;
/** Core entry: 24-bar return >= +25 bp with EMA8 > EMA21. */
const TREND_RET_BPS = 25n;
/** Core entry (dip): close >= 60 bp below the 60-bar mean, after a pause. */
const DIP_BPS = 60n;
const MEAN_WIN = 60;
/** Core stop: sell everything at -300 bp vs cost. */
const STOP_BPS = 300n;
/** Bars to wait after a core exit before re-entering. */
const COOLDOWN_BARS = 60;
/** Max slippage vs the latest close, in bp. */
const MAX_SLIPPAGE_BPS = 150;

const closes: number[] = [];
let ema8: number | null = null;
let ema21: number | null = null;
let meanSum = 0;
let core = false;
/** Price (USDC) of the last filled trade; the scalp band is centred on it. */
let ref: number | null = null;
let lastExitSeq = -1_000_000;

function pushClose(c: number): void {
  closes.push(c);
  ema8 = ema8 === null ? c : (2 / 9) * c + (7 / 9) * ema8;
  ema21 = ema21 === null ? c : (2 / 22) * c + (20 / 22) * ema21;
  meanSum += c;
  if (closes.length > MEAN_WIN) meanSum -= closes[closes.length - MEAN_WIN - 1];
}

await runBars({
  onBatch(state: BarsState, batch): OrderInput[] {
    // Refresh the scalp reference from this batch's fills (fills happen at
    // this bar's open, so their price is the freshest trade price we have).
    for (const f of batch.fills) {
      if (f.status === 'filled' && !f.client_id.startsWith('_')) {
        // Raw price units, same scale as bar.c (price_scale 5).
        ref = Number(f.price);
      }
    }
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    pushClose(Number(bar.c));
    if (state.warmingUp) return [];
    if (closes.length <= MEAN_WIN) return [];

    const close = Number(bar.c);
    const held = state.positions.get(SYMBOL);
    const seq = batch.seq;

    if (held === undefined) {
      if (seq - lastExitSeq < COOLDOWN_BARS) return [];
      const mean = meanSum / MEAN_WIN;
      const prev = closes[closes.length - 2];
      const ret24 = ((close - closes[closes.length - 25]) / closes[closes.length - 25]) * 10_000;
      const trend = ema8 !== null && ema21 !== null && ema8 > ema21 && ret24 >= Number(TREND_RET_BPS);
      const dip = ((mean - close) / mean) * 10_000 >= Number(DIP_BPS) && close >= prev;
      if ((trend || dip) && state.cash >= SLICE) {
        core = true;
        ref = null; // set from the fill price on the next batch
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `c${seq}` }];
      }
      return [];
    }

    // Holding a position: core stop first, then the scalp overlay.
    const value = state.value(SYMBOL, held.qty);
    const cost = held.cost;
    if (cost > 0n && (value - cost) * 10_000n <= -STOP_BPS * cost) {
      core = false;
      ref = null;
      lastExitSeq = seq;
      return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `x${seq}` }];
    }

    if (ref === null) ref = close;
    if (close >= ref * (1 + Number(SCALP_BPS) / 10_000) && value >= MIN_HOLD_VALUE) {
      // Sell a $110 slice: qty for $110 at the latest close.
      const qtyForSlice = (SELL_SLICE * 10n ** 13n) / (BigInt(bar.c) * 10n ** 6n);
      const sellQty = qtyForSlice < held.qty ? qtyForSlice : held.qty;
      if (sellQty <= 0n) return [];
      return [{ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `s${seq}` }];
    }
    if (close <= ref * (1 - Number(SCALP_BPS) / 10_000) && state.cash >= SLICE && value <= FULL_VALUE) {
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: SLICE, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `b${seq}` }];
    }
    return [];
  },
});

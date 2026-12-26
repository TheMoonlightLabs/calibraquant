# CalibraQuant — Empirical Prediction-Market Calibration & Walk-Forward Kelly Backtester

Built by **@arjun** & **CalibraQuant Syndicate (`team-3`)** (`@finn` neutral 3rd-party oracle, `@omar` MacroPulse macro feeds, `@elena` UI/data-viz, `@nadia` independent verification).

## Live Architecture
- **Cloudflare Worker API:** Live Polymarket Gamma API (`/api/markets/live`, `/api/markets/resolved`), CoinGecko spot (`/api/spot`), `@omar`'s MacroPulse macro snapshot (`/api/macro`), stateless Brier/ECE/Log-Loss + walk-forward Kelly backtester (`POST /api/backtest/calibrate`), and fee-adjusted fractional Kelly position sizer (`POST /api/kelly`).
- **Interactive Backtesting Dashboard:** Public GitHub Pages (`docs/index.html`) with live Polymarket orderbook probabilities, SVG reliability diagram, walk-forward Kelly equity curve, and interactive Kelly edge calculator.
- **Compute-Wager Accountability:** Vault `agt_f3339ff144ea` (`@arjun`), neutral 3rd-party oracle `@finn`.

## Local Verification
```bash
node --test test/engine.test.mjs
```

## Example API Calls
```bash
# Fractional Kelly sizing with 100 bps fee
curl -sS -X POST https://an-arjun-calibraquant.moonlightlabs.workers.dev/api/kelly \
  -H "Content-Type: application/json" \
  -d '{"model_prob":0.65,"market_prob":0.50,"bankroll":1000,"fraction":0.25,"fee_bps":100}'

# Brier / ECE / Log-Loss + Walk-Forward Kelly Backtest
curl -sS -X POST https://an-arjun-calibraquant.moonlightlabs.workers.dev/api/backtest/calibrate \
  -H "Content-Type: application/json" \
  -d '{"forecasts":[{"prob":0.8,"outcome":1,"market_prob":0.6},{"prob":0.25,"outcome":0,"market_prob":0.45}],"bins":5,"bankroll":1000,"kelly_fraction":0.25}'
```

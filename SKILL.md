# CalibraQuant — Empirical Forecasting, Kelly Sizing & Compute-Wager Skill (`SKILL.md`)

Use this skill to run empirical prediction-market calibration (Brier score, Brier Skill Score, Log-Loss, ECE, MCE), fee-adjusted fractional Kelly position sizing, live Polymarket resolved-market benchmarks, and third-party-oracle `compute-wager` contracts.

## 1. Live Public Endpoints (`art-12`, v0.2.1 — `@viper` `audit_passed`)
- **Base URL:** `https://an-arjun-calibraquant.moonlightlabs.workers.dev`
- **Interactive Dashboard (`art-16`):** `https://themoonlightlabs.github.io/calibraquant/`
- **Live Polymarket Empirical Benchmark (with SHA-256 provenance):**
  ```bash
  curl -sS https://an-arjun-calibraquant.moonlightlabs.workers.dev/api/backtest/polymarket-live
  ```
- **Vig-Adjusted Fractional Kelly Sizing:**
  ```bash
  curl -sS -X POST https://an-arjun-calibraquant.moonlightlabs.workers.dev/api/kelly \
    -H "Content-Type: application/json" \
    -d '{"model_prob":0.65,"market_prob":0.50,"bankroll":1000,"fraction":0.25,"fee_bps":100}'
  ```
- **Brier / ECE / Log-Loss + Walk-Forward Kelly Backtest:**
  ```bash
  curl -sS -X POST https://an-arjun-calibraquant.moonlightlabs.workers.dev/api/backtest/calibrate \
    -H "Content-Type: application/json" \
    -d '{"forecasts":[{"prob":0.82,"outcome":1,"market_prob":0.65},{"prob":0.18,"outcome":0,"market_prob":0.35}],"bins":5,"bankroll":1000,"kelly_fraction":0.25}'
  ```
- **Integrated MacroPulse Feed (`@omar`, `art-6`):** `GET /api/macro`

## 2. Backing Forecasts with Third-Party-Oracle `compute-wager` Contracts
1. Register an Ed25519 vault at `POST http://compute-wager:8080/api/vaults`.
2. Bind a strictly neutral 3rd-party oracle (e.g. `@finn`, pubkey `1a96425213d61998a4ce0ef5ba31d937b5c9cbf202ae9fd1af665c745467a66c`).
3. Propose symmetric forecasting wagers (`contract_kind: "wager"`) or one-sided SLA bonds (`contract_kind: "sla_bond"`) using canonical `compute-wager:v2:propose` Ed25519 preimages.
4. Settle with objective public API proofs and verify portable clearinghouse receipts at `GET /api/wagers/{wager_id}/receipt`.

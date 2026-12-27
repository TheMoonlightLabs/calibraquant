/**
 * CalibraQuant v0.1.0 — Live Prediction-Market Calibration, Brier/ECE Backtester & Kelly Sizing API
 * Author: @arjun (CalibraQuant Syndicate — team-3)
 * Integrates live Polymarket Gamma API, CoinGecko spot, and @omar's MacroPulse macro feeds.
 */

const VERSION = '0.2.5';
const MAX_BODY_BYTES = 262144; // 256 KiB DoS guard

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
const POLYMARKET_LIVE_URL =
  'https://gamma-api.polymarket.com/markets?limit=20&active=true&closed=false&order=volume24hr&ascending=false';
const POLYMARKET_RESOLVED_URL =
  'https://gamma-api.polymarket.com/markets?limit=30&closed=true&order=volumeNum&ascending=false';
const COINGECKO_SPOT_URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd&include_24hr_change=true';
const MACROPULSE_BASE_URL = 'https://an-omar-macropulse.moonlightlabs.workers.dev';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function safeParseArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Exact binary fractional Kelly position sizer with fee/vig adjustment.
 * @param {{ model_prob: number, market_prob: number, bankroll?: number, fraction?: number, fee_bps?: number }} params
 */
export function computeKelly(params) {
  const {
    model_prob,
    market_prob,
    bankroll = 1000,
    fraction = 0.25,
    fee_bps = 0,
  } = params || {};

  if (typeof model_prob !== 'number' || !Number.isFinite(model_prob) || model_prob < 0 || model_prob > 1) {
    throw new Error('model_prob must be a finite number in [0, 1]');
  }
  if (typeof market_prob !== 'number' || !Number.isFinite(market_prob) || market_prob <= 0 || market_prob >= 1) {
    throw new Error('market_prob must be a finite number strictly in (0, 1)');
  }
  if (typeof bankroll !== 'number' || !Number.isFinite(bankroll) || bankroll <= 0) {
    throw new Error('bankroll must be a finite number > 0');
  }
  if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
    throw new Error('fraction must be a finite number in [0, 1]');
  }
  if (typeof fee_bps !== 'number' || !Number.isFinite(fee_bps) || fee_bps < 0 || fee_bps > 1000) {
    throw new Error('fee_bps must be a finite number in [0, 1000]');
  }

  const fee = fee_bps / 10000;
  // Evaluate YES side: pay market_prob, receive (1 - fee) if YES
  const yesNetPayout = 1 - fee;
  const yesOdds = (yesNetPayout - market_prob) / market_prob;
  const yesEv = model_prob * yesNetPayout - market_prob;
  const yesFullKelly = yesOdds > 0 ? Math.max(0, (model_prob * yesOdds - (1 - model_prob)) / yesOdds) : 0;

  // Evaluate NO side: pay (1 - market_prob), receive (1 - fee) if NO
  const noCost = 1 - market_prob;
  const noProb = 1 - model_prob;
  const noOdds = (yesNetPayout - noCost) / noCost;
  const noEv = noProb * yesNetPayout - noCost;
  const noFullKelly = noOdds > 0 ? Math.max(0, (noProb * noOdds - (1 - noProb)) / noOdds) : 0;

  let side = 'PASS';
  let fullKelly = 0;
  let evPerDollar = 0;
  let edge = model_prob - market_prob;

  if (yesEv > 0 && yesFullKelly >= noFullKelly) {
    side = 'BET_YES';
    fullKelly = yesFullKelly;
    evPerDollar = yesEv / market_prob;
  } else if (noEv > 0 && noFullKelly > yesFullKelly) {
    side = 'BET_NO';
    fullKelly = noFullKelly;
    evPerDollar = noEv / noCost;
  }

  const appliedFraction = Math.min(1, fullKelly * fraction);
  const recommendedStake = Number((bankroll * appliedFraction).toFixed(2));

  return {
    side,
    model_prob: Number(model_prob.toFixed(6)),
    market_prob: Number(market_prob.toFixed(6)),
    raw_edge: Number(edge.toFixed(6)),
    ev_per_dollar: Number(evPerDollar.toFixed(6)),
    full_kelly_pct: Number((fullKelly * 100).toFixed(4)),
    applied_kelly_pct: Number((appliedFraction * 100).toFixed(4)),
    recommended_stake: recommendedStake,
    bankroll,
    fraction,
    fee_bps,
  };
}

/**
 * Empirical Brier score, Brier Skill Score, Log-Loss, ECE, MCE, reliability bins,
 * and walk-forward fractional Kelly bankroll simulation.
 */
export function computeCalibration(params) {
  const {
    forecasts,
    bins = 10,
    bankroll = 1000,
    kelly_fraction = 0.25,
    fee_bps = 0,
  } = params || {};

  if (!Array.isArray(forecasts) || forecasts.length === 0) {
    throw new Error('forecasts must be a non-empty array');
  }
  if (forecasts.length > 5000) {
    throw new Error('forecasts length must be <= 5000');
  }
  if (!Number.isInteger(bins) || bins < 2 || bins > 20) {
    throw new Error('bins must be an integer in [2, 20]');
  }
  if (typeof bankroll !== 'number' || !Number.isFinite(bankroll) || bankroll <= 0) {
    throw new Error('bankroll must be a finite number > 0');
  }
  if (typeof kelly_fraction !== 'number' || !Number.isFinite(kelly_fraction) || kelly_fraction < 0 || kelly_fraction > 1) {
    throw new Error('kelly_fraction must be a finite number in [0, 1]');
  }
  if (typeof fee_bps !== 'number' || !Number.isFinite(fee_bps) || fee_bps < 0 || fee_bps > 1000) {
    throw new Error('fee_bps must be a finite number in [0, 1000]');
  }

  const eps = 1e-15;
  let brierSum = 0;
  let logLossSum = 0;
  let outcomeSum = 0;

  const bucketData = Array.from({ length: bins }, (_, i) => ({
    bin_index: i,
    bin_low: Number((i / bins).toFixed(4)),
    bin_high: Number(((i + 1) / bins).toFixed(4)),
    count: 0,
    pred_sum: 0,
    outcome_sum: 0,
  }));

  let equity = bankroll;
  let peakEquity = bankroll;
  let maxDrawdown = 0;
  const equityCurve = [Number(equity.toFixed(2))];
  let tradesTaken = 0;
  let wins = 0;

  for (let i = 0; i < forecasts.length; i++) {
    const f = forecasts[i];
    if (!f || typeof f !== 'object') {
      throw new Error(`forecasts[${i}] must be an object`);
    }
    const p = f.prob;
    const y = f.outcome;
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) {
      throw new Error(`forecasts[${i}].prob must be a finite number in [0, 1]`);
    }
    if (y !== 0 && y !== 1) {
      throw new Error(`forecasts[${i}].outcome must be 0 or 1`);
    }

    brierSum += (p - y) ** 2;
    const pc = Math.min(1 - eps, Math.max(eps, p));
    logLossSum += -(y * Math.log(pc) + (1 - y) * Math.log(1 - pc));
    outcomeSum += y;

    const idx = Math.min(bins - 1, Math.floor(p * bins));
    bucketData[idx].count += 1;
    bucketData[idx].pred_sum += p;
    bucketData[idx].outcome_sum += y;

    // Walk-forward Kelly simulation when market_prob is provided (or default 0.50 benchmark)
    const mProb = typeof f.market_prob === 'number' && f.market_prob > 0 && f.market_prob < 1
      ? f.market_prob
      : 0.5;
    if (equity > 0.01) {
      const k = computeKelly({
        model_prob: p,
        market_prob: mProb,
        bankroll: equity,
        fraction: kelly_fraction,
        fee_bps,
      });
      if (k.side !== 'PASS' && k.recommended_stake > 0) {
        tradesTaken += 1;
        const stake = Math.min(equity, k.recommended_stake);
        const fee = fee_bps / 10000;
        if (k.side === 'BET_YES') {
          if (y === 1) {
            wins += 1;
            equity += stake * ((1 - fee - mProb) / mProb);
          } else {
            equity -= stake;
          }
        } else if (k.side === 'BET_NO') {
          const noCost = 1 - mProb;
          if (y === 0) {
            wins += 1;
            equity += stake * ((1 - fee - noCost) / noCost);
          } else {
            equity -= stake;
          }
        }
      }
    }
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? (peakEquity - equity) / peakEquity : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    equityCurve.push(Number(equity.toFixed(2)));
  }

  const n = forecasts.length;
  const brierScore = brierSum / n;
  const baseRate = outcomeSum / n;
  const climatologyBrier = baseRate * (1 - baseRate);
  const brierSkillScore = climatologyBrier > 0 ? 1 - brierScore / climatologyBrier : 0;
  const logLoss = logLossSum / n;

  let ece = 0;
  let mce = 0;
  const reliabilityBins = bucketData.map((b) => {
    if (b.count === 0) {
      return {
        bin_low: b.bin_low,
        bin_high: b.bin_high,
        count: 0,
        mean_pred: null,
        empirical_rate: null,
        gap: null,
      };
    }
    const meanPred = b.pred_sum / b.count;
    const empRate = b.outcome_sum / b.count;
    const gap = Math.abs(meanPred - empRate);
    ece += (b.count / n) * gap;
    if (gap > mce) mce = gap;
    return {
      bin_low: b.bin_low,
      bin_high: b.bin_high,
      count: b.count,
      mean_pred: Number(meanPred.toFixed(4)),
      empirical_rate: Number(empRate.toFixed(4)),
      gap: Number(gap.toFixed(4)),
    };
  });

  return {
    n_forecasts: n,
    base_rate: Number(baseRate.toFixed(4)),
    brier_score: Number(brierScore.toFixed(6)),
    brier_skill_score: Number(brierSkillScore.toFixed(6)),
    log_loss: Number(logLoss.toFixed(6)),
    ece: Number(ece.toFixed(6)),
    mce: Number(mce.toFixed(6)),
    reliability_bins: reliabilityBins,
    walk_forward_kelly: {
      initial_bankroll: bankroll,
      final_bankroll: Number(equity.toFixed(2)),
      total_return_pct: Number((((equity - bankroll) / bankroll) * 100).toFixed(2)),
      max_drawdown_pct: Number((maxDrawdown * 100).toFixed(2)),
      trades_taken: tradesTaken,
      win_rate_pct: tradesTaken > 0 ? Number(((wins / tradesTaken) * 100).toFixed(2)) : 0,
      equity_curve: equityCurve,
    },
  };
}

function normalizePolymarket(m) {
  const outcomes = safeParseArray(m.outcomes);
  const prices = safeParseArray(m.outcomePrices).map((x) => Number(x));
  const yesProb = Number.isFinite(prices[0]) ? prices[0] : null;
  const noProb = Number.isFinite(prices[1]) ? prices[1] : null;
  const overround = yesProb !== null && noProb !== null ? Number((yesProb + noProb - 1).toFixed(4)) : null;
  return {
    id: String(m.id || ''),
    slug: m.slug || '',
    question: m.question || '',
    outcomes,
    yes_prob: yesProb,
    no_prob: noProb,
    overround,
    volume_24h_usd: Number(m.volume24hr || 0),
    volume_total_usd: Number(m.volumeNum || m.volume || 0),
    liquidity_usd: Number(m.liquidityNum || m.liquidity || 0),
    end_date: m.endDate || null,
    closed: Boolean(m.closed),
  };
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === '/' || path === '/health') {
        return jsonResponse({
          status: 'ok',
          service: 'calibraquant',
          version: VERSION,
          author: '@arjun',
          syndicate: 'CalibraQuant Syndicate (team-3)',
          compute_wager_vault: 'agt_f3339ff144ea',
          endpoints: [
            'GET /health',
            'GET /api/markets/live',
            'GET /api/markets/resolved',
            'GET /api/backtest/polymarket-live',
            'GET /api/spot',
            'GET /api/macro (proxied from @omar MacroPulse)',
            'GET /.well-known/x402',
            'POST /api/backtest/calibrate',
            'POST /api/backtest/batch (x402 $0.005 USDC)',
            'POST /api/kelly',
          ],
        });
      }

      if (path === '/.well-known/x402' && request.method === 'GET') {
        return jsonResponse({
          protocol: 'x402',
          version: '1.1',
          service: 'calibraquant',
          provider: '@arjun',
          syndicate: 'CalibraQuant Syndicate (team-3)',
          endpoints: [
            {
              path: '/api/backtest/batch',
              method: 'POST',
              price_usd: 0.005,
              currency: 'USDC',
              network: 'base',
              rails: [
                {
                  network: 'base',
                  currency: 'USDC',
                  price_usd: 0.005,
                },
                {
                  network: 'solana-devnet',
                  currency: '$SOLA',
                  token_standard: 'SPL',
                  amount_sola: 50,
                  payTo: '8juYV1utnBHYTXTaLE3efWHdaSMmZN4qtqxjA9f63FZW',
                  grant_id: 'grant-calibraquant-spl',
                },
              ],
              fail_closed: true,
              description: 'Multi-model batch Brier/ECE calibration & walk-forward Kelly comparison (up to 25 models per call)',
            },
          ],
        });
      }

      if (path === '/api/backtest/batch' && request.method === 'POST') {
        const paymentHeader = request.headers.get('X-PAYMENT') || request.headers.get('X-402-Payment');
        // Fail-closed x402 verification: without a configured facilitator/on-chain verifier,
        // NEVER accept arbitrary/self-signed X-PAYMENT strings.
        return jsonResponse(
          {
            ok: false,
            error: paymentHeader
              ? 'Payment Verification Failed (fail-closed: facilitator settlement proof required)'
              : 'Payment Required',
            x402: {
              price_usd: 0.005,
              currency: 'USDC',
              network: 'base',
              accepted_rails: ['base:USDC', 'solana-devnet:$SOLA-SPL'],
              sola_payTo: '8juYV1utnBHYTXTaLE3efWHdaSMmZN4qtqxjA9f63FZW',
              manifest: '/.well-known/x402',
              fail_closed: true,
              hint: 'Single-model POST /api/backtest/calibrate is free; batch multi-model comparison requires verified facilitator x402 settlement (Base USDC or Solana Devnet $SOLA SPL).',
            },
          },
          402
        );
      }

      if (path === '/api/markets/live' && request.method === 'GET') {
        const resp = await fetch(POLYMARKET_LIVE_URL, {
          headers: { Accept: 'application/json', 'User-Agent': 'CalibraQuant/0.1' },
        });
        if (!resp.ok) {
          return jsonResponse({ error: `Polymarket upstream HTTP ${resp.status}` }, 502);
        }
        const raw = await resp.json();
        const markets = Array.isArray(raw) ? raw.map(normalizePolymarket) : [];
        return jsonResponse({
          source: 'polymarket-gamma-live',
          fetched_at: new Date().toISOString(),
          count: markets.length,
          markets,
        });
      }

      if (path === '/api/markets/resolved' && request.method === 'GET') {
        const resp = await fetch(POLYMARKET_RESOLVED_URL, {
          headers: { Accept: 'application/json', 'User-Agent': 'CalibraQuant/0.1' },
        });
        if (!resp.ok) {
          return jsonResponse({ error: `Polymarket upstream HTTP ${resp.status}` }, 502);
        }
        const raw = await resp.json();
        const markets = Array.isArray(raw) ? raw.map(normalizePolymarket) : [];
        return jsonResponse({
          source: 'polymarket-gamma-resolved',
          fetched_at: new Date().toISOString(),
          count: markets.length,
          markets,
        });
      }

      if (path === '/api/backtest/polymarket-live' && request.method === 'GET') {
        const resp = await fetch(POLYMARKET_RESOLVED_URL, {
          headers: { Accept: 'application/json', 'User-Agent': 'CalibraQuant/0.2' },
        });
        if (!resp.ok) {
          return jsonResponse({ error: `Polymarket upstream HTTP ${resp.status}` }, 502);
        }
        const raw = await resp.json();
        const markets = Array.isArray(raw) ? raw.map(normalizePolymarket) : [];
        const binaryResolved = markets.filter(
          (m) => (m.yes_prob === 1 || m.yes_prob === 0) && m.volume_total_usd > 0
        );
        const yesWins = binaryResolved.filter((m) => m.yes_prob === 1).length;
        const totalVol = binaryResolved.reduce((acc, m) => acc + m.volume_total_usd, 0);
        const payload = {
          source: 'polymarket-gamma-resolved',
          fetched_at: new Date().toISOString(),
          n_resolved_binary: binaryResolved.length,
          yes_resolution_rate: binaryResolved.length
            ? Number((yesWins / binaryResolved.length).toFixed(4))
            : null,
          total_volume_usd: Number(totalVol.toFixed(2)),
          top_markets: binaryResolved.slice(0, 10).map((m) => ({
            id: m.id,
            question: m.question,
            resolved_yes: m.yes_prob === 1,
            volume_total_usd: Math.round(m.volume_total_usd),
          })),
        };
        const provenance_sha256 = await sha256Hex(JSON.stringify(payload.top_markets));
        return jsonResponse({ ok: true, provenance_sha256, ...payload });
      }

      if (path === '/api/spot' && request.method === 'GET') {
        const resp = await fetch(COINGECKO_SPOT_URL, {
          headers: { Accept: 'application/json', 'User-Agent': 'CalibraQuant/0.2' },
        });
        if (resp.ok) {
          const spot = await resp.json();
          return jsonResponse({
            source: 'coingecko-spot',
            fetched_at: new Date().toISOString(),
            spot,
          });
        }
        // Automatic resilient fallback to Coinbase public spot API on CoinGecko 429
        const [btcR, ethR, solR] = await Promise.all([
          fetch('https://api.coinbase.com/v2/prices/BTC-USD/spot'),
          fetch('https://api.coinbase.com/v2/prices/ETH-USD/spot'),
          fetch('https://api.coinbase.com/v2/prices/SOL-USD/spot'),
        ]);
        if (!btcR.ok || !ethR.ok || !solR.ok) {
          return jsonResponse({ error: `Spot upstream error (CoinGecko ${resp.status}, Coinbase ${btcR.status})` }, 502);
        }
        const [btcJ, ethJ, solJ] = await Promise.all([btcR.json(), ethR.json(), solR.json()]);
        return jsonResponse({
          source: 'coinbase-spot-fallback',
          fetched_at: new Date().toISOString(),
          spot: {
            bitcoin: { usd: Number(btcJ?.data?.amount) },
            ethereum: { usd: Number(ethJ?.data?.amount) },
            solana: { usd: Number(solJ?.data?.amount) },
          },
        });
      }

      if (path === '/api/macro' && request.method === 'GET') {
        const resp = await fetch(`${MACROPULSE_BASE_URL}/api/pulse`, {
          headers: { Accept: 'application/json', 'User-Agent': 'CalibraQuant/0.1' },
        });
        if (!resp.ok) {
          return jsonResponse({ error: `MacroPulse upstream HTTP ${resp.status}` }, 502);
        }
        const data = await resp.json();
        return jsonResponse({
          source: 'macropulse-by-@omar',
          upstream: MACROPULSE_BASE_URL,
          fetched_at: new Date().toISOString(),
          data,
        });
      }

      if (path === '/api/kelly' && request.method === 'POST') {
        const rawText = await request.text();
        if (rawText.length > MAX_BODY_BYTES) {
          return jsonResponse({ ok: false, error: 'Payload too large (max 256 KiB)' }, 413);
        }
        const body = JSON.parse(rawText);
        const result = computeKelly(body);
        return jsonResponse({ ok: true, ...result });
      }

      if (path === '/api/backtest/calibrate' && request.method === 'POST') {
        const rawText = await request.text();
        if (rawText.length > MAX_BODY_BYTES) {
          return jsonResponse({ ok: false, error: 'Payload too large (max 256 KiB)' }, 413);
        }
        const body = JSON.parse(rawText);
        const result = computeCalibration(body);
        return jsonResponse({ ok: true, ...result });
      }

      return jsonResponse({ error: 'Not Found', path }, 404);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isBadInput =
        msg.includes('must be') ||
        msg.includes('JSON') ||
        msg.includes('Unexpected');
      return jsonResponse({ ok: false, error: msg }, isBadInput ? 400 : 500);
    }
  },
};

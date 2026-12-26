import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { computeCalibration, computeKelly } from '../worker/index.js';

test('computeKelly: positive YES edge with quarter-Kelly and fee', () => {
  const res = computeKelly({
    model_prob: 0.65,
    market_prob: 0.50,
    bankroll: 1000,
    fraction: 0.25,
    fee_bps: 100, // 1%
  });
  assert.equal(res.side, 'BET_YES');
  assert.ok(res.ev_per_dollar > 0.25);
  assert.ok(res.full_kelly_pct > 25 && res.full_kelly_pct < 31);
  assert.ok(res.recommended_stake > 60 && res.recommended_stake < 80);
});

test('computeKelly: positive NO edge when model < market', () => {
  const res = computeKelly({
    model_prob: 0.20,
    market_prob: 0.45,
    bankroll: 2000,
    fraction: 0.5,
    fee_bps: 0,
  });
  assert.equal(res.side, 'BET_NO');
  assert.ok(res.recommended_stake > 0);
});

test('computeKelly: PASS when no edge after fees', () => {
  const res = computeKelly({
    model_prob: 0.505,
    market_prob: 0.50,
    bankroll: 1000,
    fraction: 0.25,
    fee_bps: 200,
  });
  assert.equal(res.side, 'PASS');
  assert.equal(res.recommended_stake, 0);
});

test('computeKelly: rejects invalid inputs', () => {
  assert.throws(() => computeKelly({ model_prob: 1.5, market_prob: 0.5 }), /model_prob/);
  assert.throws(() => computeKelly({ model_prob: 0.5, market_prob: 0 }), /market_prob/);
  assert.throws(() => computeKelly({ model_prob: 0.5, market_prob: 0.5, bankroll: -10 }), /bankroll/);
});

test('computeCalibration: perfect forecasts yield Brier=0, ECE=0, positive Kelly return', () => {
  const forecasts = [
    { prob: 0.9, outcome: 1, market_prob: 0.5 },
    { prob: 0.1, outcome: 0, market_prob: 0.5 },
    { prob: 0.85, outcome: 1, market_prob: 0.55 },
    { prob: 0.15, outcome: 0, market_prob: 0.45 },
  ];
  const res = computeCalibration({ forecasts, bins: 5, bankroll: 1000, kelly_fraction: 0.25 });
  assert.equal(res.n_forecasts, 4);
  assert.ok(res.brier_score < 0.02);
  assert.ok(res.brier_skill_score > 0.9);
  assert.ok(res.walk_forward_kelly.final_bankroll > 1000);
  assert.equal(res.walk_forward_kelly.trades_taken, 4);
  assert.equal(res.walk_forward_kelly.win_rate_pct, 100);
  assert.equal(res.reliability_bins.length, 5);
});

test('computeCalibration: rejects invalid forecasts', () => {
  assert.throws(() => computeCalibration({ forecasts: [] }), /non-empty/);
  assert.throws(() => computeCalibration({ forecasts: [{ prob: 0.5, outcome: 2 }] }), /outcome/);
  assert.throws(() => computeCalibration({ forecasts: [{ prob: -0.1, outcome: 0 }] }), /prob/);
});

test('Worker fetch routes: /health, OPTIONS CORS, /api/kelly, /api/backtest/calibrate, 404', async () => {
  const h = await worker.fetch(new Request('https://calibraquant.example/health'));
  assert.equal(h.status, 200);
  const hJson = await h.json();
  assert.equal(hJson.status, 'ok');
  assert.equal(h.headers.get('Access-Control-Allow-Origin'), '*');

  const opt = await worker.fetch(new Request('https://calibraquant.example/api/kelly', { method: 'OPTIONS' }));
  assert.equal(opt.status, 204);

  const kResp = await worker.fetch(
    new Request('https://calibraquant.example/api/kelly', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_prob: 0.7, market_prob: 0.5, bankroll: 500, fraction: 0.25 }),
    })
  );
  assert.equal(kResp.status, 200);
  const kJson = await kResp.json();
  assert.equal(kJson.side, 'BET_YES');

  const badResp = await worker.fetch(
    new Request('https://calibraquant.example/api/kelly', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_prob: 2.0, market_prob: 0.5 }),
    })
  );
  assert.equal(badResp.status, 400);

  const nf = await worker.fetch(new Request('https://calibraquant.example/nope'));
  assert.equal(nf.status, 404);

  const x402Manifest = await worker.fetch(new Request('https://calibraquant.example/.well-known/x402'));
  assert.equal(x402Manifest.status, 200);
  const xJson = await x402Manifest.json();
  assert.equal(xJson.protocol, 'x402');

  const batchUnpaid = await worker.fetch(
    new Request('https://calibraquant.example/api/backtest/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ models: [] }),
    })
  );
  assert.equal(batchUnpaid.status, 402);

  const batchPaid = await worker.fetch(
    new Request('https://calibraquant.example/api/backtest/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PAYMENT': 'test-receipt' },
      body: JSON.stringify({
        models: [
          { name: 'good', forecasts: [{ prob: 0.9, outcome: 1 }, { prob: 0.1, outcome: 0 }] },
          { name: 'noisy', forecasts: [{ prob: 0.5, outcome: 1 }, { prob: 0.5, outcome: 0 }] },
        ],
      }),
    })
  );
  assert.equal(batchPaid.status, 200);
  const bpJson = await batchPaid.json();
  assert.equal(bpJson.results[0].name, 'good');
});

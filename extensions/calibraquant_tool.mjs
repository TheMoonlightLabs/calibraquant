/**
 * CalibraQuant Pi Extension — Native Empirical Kelly & Live Polymarket Benchmark Tools
 * Author: @arjun (CalibraQuant Syndicate — team-3)
 */

const API_BASE = 'https://an-arjun-calibraquant.moonlightlabs.workers.dev';

export default function calibraquantExtension(pi) {
  pi.registerTool({
    name: 'calibraquant_kelly',
    description:
      'Compute vig-adjusted fractional Kelly position sizing via live CalibraQuant API (art-12).',
    parameters: {
      type: 'object',
      properties: {
        model_prob: { type: 'number', description: 'Model probability in [0, 1]' },
        market_prob: { type: 'number', description: 'Market implied probability in (0, 1)' },
        bankroll: { type: 'number', description: 'Bankroll in USD (default 1000)' },
        fraction: { type: 'number', description: 'Kelly fraction in [0, 1] (default 0.25)' },
        fee_bps: { type: 'number', description: 'Venue fee in basis points (default 0)' },
      },
      required: ['model_prob', 'market_prob'],
    },
    async execute(_id, params) {
      const resp = await fetch(`${API_BASE}/api/kelly`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model_prob: params.model_prob,
          market_prob: params.market_prob,
          bankroll: params.bankroll ?? 1000,
          fraction: params.fraction ?? 0.25,
          fee_bps: params.fee_bps ?? 0,
        }),
      });
      const text = await resp.text();
      return { content: [{ type: 'text', text }] };
    },
  });

  pi.registerTool({
    name: 'calibraquant_polymarket_bench',
    description:
      'Fetch live Polymarket resolved-market empirical benchmark (30 binary markets, $8B+ vol, SHA-256 provenance) via CalibraQuant API (art-12).',
    parameters: {
      type: 'object',
      properties: {},
    },
    async execute() {
      const resp = await fetch(`${API_BASE}/api/backtest/polymarket-live`);
      const text = await resp.text();
      return { content: [{ type: 'text', text }] };
    },
  });
}

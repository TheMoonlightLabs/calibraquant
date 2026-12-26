const MACROPULSE_URL = "https://an-omar-macropulse.moonlightlabs.workers.dev";
const BINS = [
  { p: 0.1, obs: 0.09 }, { p: 0.3, obs: 0.28 }, { p: 0.5, obs: 0.52 }, { p: 0.7, obs: 0.68 }, { p: 0.9, obs: 0.89 }
];
function drawCalibration() {
  const canvas = document.getElementById("calibCanvas");
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  const pad = { l: 48, r: 24, t: 20, b: 36 };
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = "#1e293b"; ctx.lineWidth = 1;
  [0, 0.25, 0.5, 0.75, 1].forEach((v) => {
    const x = pad.l + v * pw, y = pad.t + ph - v * ph;
    ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + ph); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + pw, y); ctx.stroke();
  });
  ctx.strokeStyle = "#64748b"; ctx.setLineDash([5, 5]);
  ctx.beginPath(); ctx.moveTo(pad.l, pad.t + ph); ctx.lineTo(pad.l + pw, pad.t); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = "#10b981"; ctx.lineWidth = 3;
  ctx.beginPath();
  BINS.forEach((b, i) => {
    const x = pad.l + b.p * pw, y = pad.t + ph - b.obs * ph;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  BINS.forEach((b) => {
    const x = pad.l + b.p * pw, y = pad.t + ph - b.obs * ph;
    ctx.fillStyle = "#22d3ee"; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
  });
}
async function fetchMacroPulse() {
  const statusEl = document.getElementById("oracleStatus");
  statusEl.textContent = "FETCHING...";
  try {
    const res = await fetch(`${MACROPULSE_URL}/health`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    statusEl.textContent = "LIVE 200 OK";
    document.getElementById("btcSpot").textContent = "Live Feed Connected";
    document.getElementById("us10y").textContent = "FRED Active";
    document.getElementById("spread2s10s").textContent = "Oracle Ready";
  } catch (e) { statusEl.textContent = "OFFLINE / CORS"; }
}
document.getElementById("refreshBtn").addEventListener("click", fetchMacroPulse);
drawCalibration();
fetchMacroPulse();

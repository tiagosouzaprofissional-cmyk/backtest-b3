import { loadIndex, loadTickerData } from './dataLoader.js';
import { donchianStrategy, DONCHIAN_DEFAULTS } from './strategies/donchian.js';
import { runBacktest } from './engine.js';
import { renderEquityAndDrawdown, renderPriceChart } from './charts.js';

const els = {
  tickerSelect: document.getElementById('tickerSelect'),
  startDate: document.getElementById('startDate'),
  endDate: document.getElementById('endDate'),
  initialCapital: document.getElementById('initialCapital'),
  feePct: document.getElementById('feePct'),
  entryPeriod: document.getElementById('entryPeriod'),
  exitPeriod: document.getElementById('exitPeriod'),
  emaPeriod: document.getElementById('emaPeriod'),
  trailingStopPct: document.getElementById('trailingStopPct'),
  circuitBreakerPct: document.getElementById('circuitBreakerPct'),
  sizingMode: document.getElementById('sizingMode'),
  atrRiskGroup: document.getElementById('atrRiskGroup'),
  atrRiskPct: document.getElementById('atrRiskPct'),
  atrPeriod: document.getElementById('atrPeriod'),
  runBtn: document.getElementById('runBtn'),
  resetBtn: document.getElementById('resetBtn'),
  toggleControlsBtn: document.getElementById('toggleControlsBtn'),
  controlsPanel: document.getElementById('controlsPanel'),
  demoBanner: document.getElementById('demoBanner'),
  errorBanner: document.getElementById('errorBanner'),
  metaTicker: document.getElementById('metaTicker'),
  metaRange: document.getElementById('metaRange'),
  metaUpdated: document.getElementById('metaUpdated'),
  kpiReturn: document.getElementById('kpiReturn'),
  kpiReturnSub: document.getElementById('kpiReturnSub'),
  kpiDrawdown: document.getElementById('kpiDrawdown'),
  kpiDrawdownSub: document.getElementById('kpiDrawdownSub'),
  kpiSharpe: document.getElementById('kpiSharpe'),
  kpiSharpeSub: document.getElementById('kpiSharpeSub'),
  kpiWinRate: document.getElementById('kpiWinRate'),
  kpiWinRateSub: document.getElementById('kpiWinRateSub'),
  kpiTrades: document.getElementById('kpiTrades'),
  kpiTradesSub: document.getElementById('kpiTradesSub'),
  equityCanvas: document.getElementById('equityChart'),
  drawdownCanvas: document.getElementById('drawdownChart'),
  priceContainer: document.getElementById('priceChart'),
  reasonFilter: document.getElementById('reasonFilter'),
  exportCsvBtn: document.getElementById('exportCsvBtn'),
  tradeTableBody: document.getElementById('tradeTableBody'),
  tradeTableFoot: document.getElementById('tradeTableFoot'),
};

let currentDataset = null;
let lastResult = null;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function fmtPct(value, showSign = true) {
  if (!Number.isFinite(value)) return '—';
  const sign = showSign && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2).replace('.', ',')}%`;
}

function fmtNum(value, digits = 2) {
  if (!Number.isFinite(value)) return '∞';
  return value.toFixed(digits).replace('.', ',');
}

function showError(message) {
  els.errorBanner.textContent = message;
  els.errorBanner.hidden = false;
}

function clearError() {
  els.errorBanner.hidden = true;
  els.errorBanner.textContent = '';
}

function readParams() {
  return {
    startDate: els.startDate.value,
    endDate: els.endDate.value,
    initialCapital: Number(els.initialCapital.value) || 10000,
    feePct: Math.max(0, Number(els.feePct.value) || 0),
    entryPeriod: Math.max(2, Number(els.entryPeriod.value) || DONCHIAN_DEFAULTS.entryPeriod),
    exitPeriod: Math.max(2, Number(els.exitPeriod.value) || DONCHIAN_DEFAULTS.exitPeriod),
    emaPeriod: Math.max(5, Number(els.emaPeriod.value) || DONCHIAN_DEFAULTS.emaPeriod),
    trailingStopPct: Math.max(0, Number(els.trailingStopPct.value) || 0),
    circuitBreakerPct: Math.max(0, Number(els.circuitBreakerPct.value) || 0),
    sizingMode: els.sizingMode.value === 'full' ? 'full' : 'atr',
    atrRiskPct: Math.max(0.1, Number(els.atrRiskPct.value) || DONCHIAN_DEFAULTS.atrRiskPct),
    atrPeriod: Math.max(2, Number(els.atrPeriod.value) || DONCHIAN_DEFAULTS.atrPeriod),
  };
}

function applyDefaults() {
  els.initialCapital.value = '10000';
  els.feePct.value = '0.05';
  els.entryPeriod.value = String(DONCHIAN_DEFAULTS.entryPeriod);
  els.exitPeriod.value = String(DONCHIAN_DEFAULTS.exitPeriod);
  els.emaPeriod.value = String(DONCHIAN_DEFAULTS.emaPeriod);
  els.trailingStopPct.value = String(DONCHIAN_DEFAULTS.trailingStopPct);
  els.circuitBreakerPct.value = String(DONCHIAN_DEFAULTS.circuitBreakerPct);
  els.sizingMode.value = DONCHIAN_DEFAULTS.sizingMode;
  els.atrRiskPct.value = String(DONCHIAN_DEFAULTS.atrRiskPct);
  els.atrPeriod.value = String(DONCHIAN_DEFAULTS.atrPeriod);
  syncSizingVisibility();
}

function syncSizingVisibility() {
  els.atrRiskGroup.hidden = els.sizingMode.value !== 'atr';
}

function setDefaultDateRange(candles) {
  const first = candles[0].time;
  const last = candles[candles.length - 1].time;
  els.startDate.min = first;
  els.startDate.max = last;
  els.endDate.min = first;
  els.endDate.max = last;

  // Inicia 1 ano após o começo quando há histórico longo, dando aquecimento imediato para EMA 200
  const idealIdx = candles.length > 260 ? Math.min(220, candles.length - 60) : 0;
  els.startDate.value = candles[idealIdx].time;
  els.endDate.value = last;
}

function renderKpis(result) {
  const m = result.metrics;

  els.kpiReturn.textContent = fmtPct(m.netReturnPct);
  els.kpiReturn.className = `kpi-value ${m.netReturnPct >= 0 ? 'is-positive' : 'is-negative'}`;
  els.kpiReturnSub.textContent = `${brl.format(m.finalEquity)} | Buy & Hold ${fmtPct(m.bhReturnPct)}`;

  els.kpiDrawdown.textContent = `-${fmtPct(m.maxDrawdownPct, false)}`;
  els.kpiDrawdownSub.textContent = `Buy & Hold -${fmtPct(m.bhMaxDrawdownPct, false)} | ${m.breakerTrips} breaker(s)`;

  els.kpiSharpe.textContent = fmtNum(m.sharpe, 2);
  els.kpiSharpeSub.textContent = `Buy & Hold ${fmtNum(m.bhSharpe, 2)} | CAGR ${fmtPct(m.cagrPct)}`;

  els.kpiWinRate.textContent = fmtPct(m.winRatePct, false);
  els.kpiWinRateSub.textContent = `Payoff ${fmtNum(m.payoff, 2)}x | Fator lucro ${fmtNum(m.profitFactor, 2)}`;

  const openNote = m.hasOpenTrade ? ' (+1 aberta)' : '';
  els.kpiTrades.textContent = `${m.totalTrades}${openNote}`;
  els.kpiTradesSub.textContent = `Taxas ${brl.format(m.totalFees)} | Mão média ${fmtNum(m.avgAllocationPct, 0)}%`;
}

function badgeClass(reason) {
  if (reason === 'Trailing Stop') return 'badge badge-ts';
  if (reason === 'Circuit Breaker') return 'badge badge-cb';
  if (reason === 'Em aberto') return 'badge badge-open';
  return 'badge badge-donchian';
}

function renderTradeTable() {
  if (!lastResult) return;
  const filter = els.reasonFilter.value;
  const rows = lastResult.trades.filter((t) => filter === 'all' || t.exitReason === filter);

  if (rows.length === 0) {
    els.tradeTableBody.innerHTML =
      '<tr><td colspan="9" class="empty-cell">Nenhuma operação encontrada para os critérios atuais.</td></tr>';
    els.tradeTableFoot.textContent = '0 operações exibidas.';
    return;
  }

  const html = rows
    .slice()
    .reverse()
    .map((t) => {
      const pnlClass = t.netPnl >= 0 ? 'is-positive' : 'is-negative';
      return `
        <tr>
          <td class="num">${t.id}</td>
          <td>${t.entryDate}</td>
          <td>${t.isOpen ? 'Em aberto' : t.exitDate}</td>
          <td class="num">${brl.format(t.entryPrice)}</td>
          <td class="num">${brl.format(t.exitPrice)}</td>
          <td class="num">${fmtNum(t.allocationPct, 0)}%</td>
          <td class="num">${t.holdingDays} d</td>
          <td><span class="${badgeClass(t.exitReason)}">${t.exitReason}</span></td>
          <td class="num ${pnlClass}">${brl.format(t.netPnl)} (${fmtPct(t.returnPct)})</td>
        </tr>
      `;
    })
    .join('');

  els.tradeTableBody.innerHTML = html;
  const m = lastResult.metrics;
  els.tradeTableFoot.textContent =
    `${rows.length} operação(ões) exibida(s) | Ganho médio ${brl.format(m.avgWin)} (${fmtNum(m.avgWinDays, 1)} d) | Perda média -${brl.format(m.avgLoss)} (${fmtNum(m.avgLossDays, 1)} d)`;
}

function executeSimulation() {
  if (!currentDataset) return;
  clearError();
  try {
    const params = readParams();
    const result = runBacktest(currentDataset.candles, donchianStrategy, params);
    lastResult = result;

    els.metaTicker.textContent = `${currentDataset.ticker} (${currentDataset.name})`;
    els.metaRange.textContent = `${result.period.start} a ${result.period.end} (${result.period.bars} pregões)`;

    renderKpis(result);
    renderEquityAndDrawdown(els.equityCanvas, els.drawdownCanvas, result);
    renderPriceChart(els.priceContainer, result);
    renderTradeTable();
  } catch (err) {
    showError(err.message || 'Erro ao executar a simulação.');
  }
}

async function handleTickerChange() {
  clearError();
  const ticker = els.tickerSelect.value;
  if (!ticker) return;
  try {
    currentDataset = await loadTickerData(ticker);
    setDefaultDateRange(currentDataset.candles);
    executeSimulation();
  } catch (err) {
    showError(err.message);
  }
}

function exportCsv() {
  if (!lastResult || !currentDataset || lastResult.trades.length === 0) return;

  const headers = [
    'ID',
    'Ativo',
    'Entrada',
    'Saida',
    'PrecoEntrada',
    'PrecoSaida',
    'AlocacaoPct',
    'Dias',
    'MotivoSaida',
    'LucroBruto',
    'Taxas',
    'LucroLiquido',
    'RetornoPct',
  ];

  const lines = [headers.join(';')];
  for (const t of lastResult.trades) {
    lines.push([
      t.id,
      currentDataset.ticker,
      t.entryDate,
      t.isOpen ? 'EM_ABERTO' : t.exitDate,
      t.entryPrice.toFixed(4),
      t.exitPrice.toFixed(4),
      t.allocationPct.toFixed(2),
      t.holdingDays,
      `"${t.exitReason}"`,
      t.grossPnl.toFixed(2),
      t.fees.toFixed(2),
      t.netPnl.toFixed(2),
      t.returnPct.toFixed(2),
    ].join(';'));
  }

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `backtest-${currentDataset.ticker}-${lastResult.period.start}-${lastResult.period.end}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function bindEvents() {
  els.tickerSelect.addEventListener('change', handleTickerChange);
  els.sizingMode.addEventListener('change', () => {
    syncSizingVisibility();
    executeSimulation();
  });

  const liveInputs = [
    els.startDate,
    els.endDate,
    els.initialCapital,
    els.feePct,
    els.entryPeriod,
    els.exitPeriod,
    els.emaPeriod,
    els.trailingStopPct,
    els.circuitBreakerPct,
    els.atrRiskPct,
    els.atrPeriod,
  ];
  for (const input of liveInputs) {
    input.addEventListener('change', executeSimulation);
  }

  els.runBtn.addEventListener('click', executeSimulation);
  els.resetBtn.addEventListener('click', () => {
    applyDefaults();
    if (currentDataset) setDefaultDateRange(currentDataset.candles);
    executeSimulation();
  });
  els.reasonFilter.addEventListener('change', renderTradeTable);
  els.exportCsvBtn.addEventListener('click', exportCsv);

  els.toggleControlsBtn.addEventListener('click', () => {
    const isOpen = els.controlsPanel.classList.toggle('is-open');
    els.toggleControlsBtn.setAttribute('aria-expanded', String(isOpen));
    els.toggleControlsBtn.textContent = isOpen ? 'Fechar parâmetros' : 'Ajustar parâmetros';
  });
}

async function init() {
  applyDefaults();
  bindEvents();

  try {
    const index = await loadIndex();
    els.demoBanner.hidden = !index.isDemo;
    els.metaUpdated.textContent = index.updatedAt ? `Atualizado em ${index.updatedAt}` : '';

    els.tickerSelect.innerHTML = index.tickers
      .map(
        (item) =>
          `<option value="${item.ticker}">${item.ticker} — ${item.name} (${item.type})</option>`
      )
      .join('');

    await handleTickerChange();
  } catch (err) {
    showError(
      `${err.message} Se abriu o index.html direto pelo computador (file://), publique no GitHub Pages ou use um servidor HTTP local.`
    );
  }
}

init();

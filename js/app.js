import { loadIndex, loadTickerData } from './dataLoader.js';
import { STRATEGIES, getStrategyDefaults } from './strategies.js';
import { runBacktest } from './engine.js';
import {
  renderEquityAndDrawdown,
  renderPriceChart,
  renderOscillatorChart,
} from './charts.js';

const STRATEGY_MAP = new Map(STRATEGIES.map((s) => [s.id, s]));

const els = {
  brandSubtitle: document.getElementById('brandSubtitle'),
  strategySelect: document.getElementById('strategySelect'),
  strategyControls: document.getElementById('strategyControls'),

  tickerSelect: document.getElementById('tickerSelect'),
  startDate: document.getElementById('startDate'),
  endDate: document.getElementById('endDate'),
  initialCapital: document.getElementById('initialCapital'),
  feePct: document.getElementById('feePct'),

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
  priceLegend: document.getElementById('priceLegend'),
  oscillatorPane: document.getElementById('oscillatorPane'),
  oscillatorTitle: document.getElementById('oscillatorTitle'),
  oscillatorCanvas: document.getElementById('oscillatorChart'),

  reasonFilter: document.getElementById('reasonFilter'),
  exportCsvBtn: document.getElementById('exportCsvBtn'),
  tradeTableBody: document.getElementById('tradeTableBody'),
  tradeTableFoot: document.getElementById('tradeTableFoot'),
};

let currentDataset = null;
let lastResult = null;
let activeFieldBindings = []; // [{ field, wrapper, input }]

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

function getActiveStrategy() {
  return STRATEGY_MAP.get(els.strategySelect.value) || STRATEGIES[0];
}

function createFieldElement(field) {
  const inputId = `strat-field-${field.key}`;

  if (field.type === 'checkbox') {
    const label = document.createElement('label');
    label.className = 'checkbox-field';
    label.htmlFor = inputId;

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = inputId;
    input.checked = Boolean(field.default);

    const span = document.createElement('span');
    span.textContent = field.label;

    label.append(input, span);
    return { wrapper: label, input };
  }

  const wrap = document.createElement('div');
  wrap.className = 'field';

  const label = document.createElement('label');
  label.htmlFor = inputId;
  label.textContent = field.label;

  let input;
  if (field.type === 'select') {
    input = document.createElement('select');
    input.id = inputId;
    for (const opt of field.options || []) {
      const optionEl = document.createElement('option');
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      if (opt.value === field.default) optionEl.selected = true;
      input.appendChild(optionEl);
    }
  } else {
    input = document.createElement('input');
    input.type = 'number';
    input.id = inputId;
    input.value = String(field.default);
    if (field.min !== undefined) input.min = String(field.min);
    if (field.max !== undefined) input.max = String(field.max);
    if (field.step !== undefined) input.step = String(field.step);
  }

  wrap.append(label, input);
  return { wrapper: wrap, input };
}

function readStrategyParams() {
  const params = {};
  for (const { field, input } of activeFieldBindings) {
    if (field.type === 'checkbox') {
      params[field.key] = Boolean(input.checked);
    } else if (field.type === 'select') {
      params[field.key] = input.value;
    } else {
      let val = Number(input.value);
      if (!Number.isFinite(val)) val = field.default;
      if (field.min !== undefined) val = Math.max(field.min, val);
      if (field.max !== undefined) val = Math.min(field.max, val);
      if (field.integer) val = Math.floor(val);
      params[field.key] = val;
    }
  }
  return params;
}

function syncConditionalVisibility() {
  const params = readStrategyParams();
  for (const { field, wrapper } of activeFieldBindings) {
    if (typeof field.showWhen === 'function') {
      wrapper.hidden = !field.showWhen(params);
    }
  }
  for (const rowEl of els.strategyControls.querySelectorAll('.field-row')) {
    const allHidden = Array.from(rowEl.children).every((child) => child.hidden);
    rowEl.hidden = allHidden;
  }
}

function renderStrategyControls(strategy) {
  els.strategyControls.innerHTML = '';
  activeFieldBindings = [];

  for (const section of strategy.sections || []) {
    const secEl = document.createElement('section');
    secEl.className = 'control-section';

    const h2 = document.createElement('h2');
    h2.className = 'section-heading';
    h2.textContent = section.title;
    secEl.appendChild(h2);

    for (const row of section.rows || []) {
      const fields = Array.isArray(row) ? row : [row];
      const container = fields.length > 1 ? document.createElement('div') : secEl;
      if (fields.length > 1) {
        container.className = 'field-row';
        secEl.appendChild(container);
      }

      for (const field of fields) {
        const { wrapper, input } = createFieldElement(field);
        input.addEventListener('change', () => {
          syncConditionalVisibility();
          executeSimulation();
        });
        container.appendChild(wrapper);
        activeFieldBindings.push({ field, wrapper, input });
      }
    }

    if (section.hint) {
      const p = document.createElement('p');
      p.className = 'field-hint';
      p.textContent = section.hint;
      secEl.appendChild(p);
    }

    els.strategyControls.appendChild(secEl);
  }

  syncConditionalVisibility();
}

function syncStrategyUI() {
  const strategy = getActiveStrategy();
  els.brandSubtitle.textContent = strategy.subtitle;
  renderStrategyControls(strategy);

  const reasons = strategy.exitReasons || ['Em aberto'];
  const options = ['<option value="all">Todas as saídas</option>'].concat(
    reasons.map((r) => `<option value="${r}">${r}</option>`)
  );
  els.reasonFilter.innerHTML = options.join('');
}

function readAllParams() {
  return {
    startDate: els.startDate.value,
    endDate: els.endDate.value,
    initialCapital: Number(els.initialCapital.value) || 10000,
    feePct: Math.max(0, Number(els.feePct.value) || 0),
    ...readStrategyParams(),
  };
}

function resetCurrentForm() {
  els.initialCapital.value = '10000';
  els.feePct.value = '0.05';

  const defaults = getStrategyDefaults(getActiveStrategy());
  for (const { field, input } of activeFieldBindings) {
    const val = defaults[field.key];
    if (field.type === 'checkbox') {
      input.checked = Boolean(val);
    } else {
      input.value = String(val);
    }
  }
  syncConditionalVisibility();
}

function setDefaultDateRange(candles) {
  const first = candles[0].time;
  const last = candles[candles.length - 1].time;
  els.startDate.min = first;
  els.startDate.max = last;
  els.endDate.min = first;
  els.endDate.max = last;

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
  const notePart = m.drawdownNote ? ` | ${m.drawdownNote}` : '';
  els.kpiDrawdownSub.textContent = `Buy & Hold -${fmtPct(m.bhMaxDrawdownPct, false)}${notePart}`;

  els.kpiSharpe.textContent = fmtNum(m.sharpe, 2);
  els.kpiSharpeSub.textContent = `Buy & Hold ${fmtNum(m.bhSharpe, 2)} | CAGR ${fmtPct(m.cagrPct)}`;

  els.kpiWinRate.textContent = fmtPct(m.winRatePct, false);
  els.kpiWinRateSub.textContent = `Payoff ${fmtNum(m.payoff, 2)}x | Fator lucro ${fmtNum(m.profitFactor, 2)}`;

  const openNote = m.hasOpenTrade ? ' (+1 aberta)' : '';
  els.kpiTrades.textContent = `${m.totalTrades}${openNote}`;
  els.kpiTradesSub.textContent = `Taxas ${brl.format(m.totalFees)} | Mão média ${fmtNum(m.avgAllocationPct, 0)}%`;
}

function renderPriceLegend(result) {
  const overlayItems = (result.series.priceOverlays || [])
    .map((ov) => `<span><i class="swatch" style="background:${ov.color}"></i>${ov.name}</span>`)
    .join('');
  els.priceLegend.innerHTML = `${overlayItems}<span>${result.series.markerLegend}</span>`;
}

function badgeClass(reason) {
  if (reason === 'Take Profit') return 'badge badge-tp';
  if (reason === 'Stop Loss' || reason === 'Circuit Breaker') return 'badge badge-cb';
  if (reason === 'Trailing Stop') return 'badge badge-ts';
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
    const strategy = getActiveStrategy();
    const params = readAllParams();
    const result = runBacktest(currentDataset.candles, strategy, params);
    lastResult = result;

    els.metaTicker.textContent = `${currentDataset.ticker} (${currentDataset.name})`;
    els.metaRange.textContent = `${result.period.start} a ${result.period.end} (${result.period.bars} pregões)`;

    renderKpis(result);
    renderPriceLegend(result);
    renderEquityAndDrawdown(els.equityCanvas, els.drawdownCanvas, result);
    renderPriceChart(els.priceContainer, result);

    if (result.series.oscillator) {
      els.oscillatorPane.hidden = false;
      els.oscillatorTitle.textContent = result.series.oscillator.title;
      renderOscillatorChart(els.oscillatorCanvas, result.series.oscillator);
    } else {
      els.oscillatorPane.hidden = true;
      renderOscillatorChart(els.oscillatorCanvas, null);
    }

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
    'Estrategia',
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
      lastResult.strategyId,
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
  link.download = `backtest-${lastResult.strategyId}-${currentDataset.ticker}-${lastResult.period.start}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function bindEvents() {
  els.strategySelect.addEventListener('change', () => {
    syncStrategyUI();
    executeSimulation();
  });

  els.tickerSelect.addEventListener('change', handleTickerChange);

  for (const input of [els.startDate, els.endDate, els.initialCapital, els.feePct]) {
    input.addEventListener('change', executeSimulation);
  }

  els.runBtn.addEventListener('click', executeSimulation);
  els.resetBtn.addEventListener('click', () => {
    resetCurrentForm();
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
  els.strategySelect.innerHTML = STRATEGIES.map(
    (s) => `<option value="${s.id}">${s.label}</option>`
  ).join('');

  syncStrategyUI();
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

let equityChartInstance = null;
let drawdownChartInstance = null;
let oscillatorChartInstance = null;
let priceChartInstance = null;
let priceResizeObserver = null;

const COLORS = {
  strategy: '#0B6E4F',
  strategyFill: 'rgba(11, 110, 79, 0.08)',
  benchmark: '#A66E1B',
  risk: '#C4322B',
  riskFill: 'rgba(196, 50, 43, 0.14)',
  riskBench: 'rgba(166, 110, 27, 0.45)',
  grid: '#E8EDF2',
  ink: '#14191F',
  muted: '#576370',
};

function formatCurrencyCompact(value) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  }).format(value);
}

function sampleIndices(length, maxPoints = 900) {
  if (length <= maxPoints) {
    return Array.from({ length }, (_, i) => i);
  }
  const step = (length - 1) / (maxPoints - 1);
  const indices = [];
  for (let i = 0; i < maxPoints; i++) {
    indices.push(Math.round(i * step));
  }
  return indices;
}

export function renderEquityAndDrawdown(equityCanvas, drawdownCanvas, result) {
  if (typeof window.Chart === 'undefined') {
    throw new Error('Biblioteca Chart.js não carregou. Verifique sua conexão ou bloqueador de scripts.');
  }

  const eq = result.series.equity;
  const bh = result.series.buyHold;
  const dd = result.series.drawdown;
  const bhDd = result.series.bhDrawdown;
  const idxs = sampleIndices(eq.length);

  const labels = idxs.map((i) => eq[i].time);
  const eqData = idxs.map((i) => Number(eq[i].value.toFixed(2)));
  const bhData = idxs.map((i) => Number(bh[i].value.toFixed(2)));
  const ddData = idxs.map((i) => Number(dd[i].value.toFixed(2)));
  const bhDdData = idxs.map((i) => Number(bhDd[i].value.toFixed(2)));

  if (equityChartInstance) equityChartInstance.destroy();
  equityChartInstance = new window.Chart(equityCanvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: result.strategyLabel || 'Estratégia',
          data: eqData,
          borderColor: COLORS.strategy,
          backgroundColor: COLORS.strategyFill,
          borderWidth: 2.2,
          pointRadius: 0,
          pointHoverRadius: 4,
          fill: true,
          tension: 0.05,
        },
        {
          label: 'Buy & Hold',
          data: bhData,
          borderColor: COLORS.benchmark,
          borderWidth: 1.7,
          borderDash: [5, 4],
          pointRadius: 0,
          pointHoverRadius: 4,
          fill: false,
          tension: 0.05,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          align: 'start',
          labels: {
            color: COLORS.ink,
            usePointStyle: true,
            boxWidth: 8,
            font: { family: "'IBM Plex Sans', sans-serif", size: 12 },
          },
        },
        tooltip: {
          backgroundColor: '#14191F',
          titleFont: { family: "'IBM Plex Sans', sans-serif", size: 12 },
          bodyFont: { family: "'IBM Plex Sans', sans-serif", size: 12 },
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${formatCurrencyCompact(ctx.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: COLORS.muted,
            maxTicksLimit: 8,
            font: { family: "'IBM Plex Sans', sans-serif", size: 11 },
          },
        },
        y: {
          position: 'right',
          grid: { color: COLORS.grid },
          ticks: {
            color: COLORS.muted,
            font: { family: "'IBM Plex Sans', sans-serif", size: 11 },
            callback: (val) => formatCurrencyCompact(val),
          },
        },
      },
    },
  });

  if (drawdownChartInstance) drawdownChartInstance.destroy();
  drawdownChartInstance = new window.Chart(drawdownCanvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Drawdown Estratégia (%)',
          data: ddData,
          borderColor: COLORS.risk,
          backgroundColor: COLORS.riskFill,
          borderWidth: 1.6,
          pointRadius: 0,
          fill: true,
          tension: 0.05,
        },
        {
          label: 'Drawdown Buy & Hold (%)',
          data: bhDdData,
          borderColor: COLORS.riskBench,
          borderWidth: 1.3,
          borderDash: [4, 4],
          pointRadius: 0,
          fill: false,
          tension: 0.05,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          align: 'start',
          labels: {
            color: COLORS.ink,
            usePointStyle: true,
            boxWidth: 8,
            font: { family: "'IBM Plex Sans', sans-serif", size: 12 },
          },
        },
        tooltip: {
          backgroundColor: '#14191F',
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y.toFixed(2)}%`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: COLORS.muted,
            maxTicksLimit: 8,
            font: { family: "'IBM Plex Sans', sans-serif", size: 11 },
          },
        },
        y: {
          position: 'right',
          max: 0,
          grid: { color: COLORS.grid },
          ticks: {
            color: COLORS.muted,
            font: { family: "'IBM Plex Sans', sans-serif", size: 11 },
            callback: (val) => `${val}%`,
          },
        },
      },
    },
  });
}

export function renderPriceChart(container, result) {
  if (typeof window.LightweightCharts === 'undefined') {
    container.innerHTML =
      '<div class="chart-fallback">Biblioteca TradingView Lightweight Charts não carregou. Verifique sua conexão ou bloqueador de scripts.</div>';
    return;
  }

  if (priceResizeObserver) {
    priceResizeObserver.disconnect();
    priceResizeObserver = null;
  }
  if (priceChartInstance) {
    priceChartInstance.remove();
    priceChartInstance = null;
  }
  container.innerHTML = '';

  const chart = window.LightweightCharts.createChart(container, {
    width: container.clientWidth || 720,
    height: 360,
    layout: {
      background: { type: 'solid', color: '#FFFFFF' },
      textColor: COLORS.muted,
      fontFamily: "'IBM Plex Sans', sans-serif",
      fontSize: 12,
    },
    grid: {
      vertLines: { color: '#F0F3F6' },
      horzLines: { color: '#E8EDF2' },
    },
    rightPriceScale: {
      borderColor: '#DCE2E8',
    },
    timeScale: {
      borderColor: '#DCE2E8',
      timeVisible: false,
    },
    crosshair: {
      mode: window.LightweightCharts.CrosshairMode.Normal,
    },
  });

  const candleSeries = chart.addCandlestickSeries({
    upColor: COLORS.strategy,
    downColor: COLORS.risk,
    borderUpColor: COLORS.strategy,
    borderDownColor: COLORS.risk,
    wickUpColor: COLORS.strategy,
    wickDownColor: COLORS.risk,
  });

  const candles = result.series.candles;
  candleSeries.setData(
    candles.map((c) => ({
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }))
  );

  if (result.series.markers.length > 0) {
    candleSeries.setMarkers(result.series.markers);
  }

  const overlays = result.series.priceOverlays || [];
  for (const ov of overlays) {
    const lineSeries = chart.addLineSeries({
      color: ov.color,
      lineWidth: ov.lineWidth || 1,
      lineStyle: ov.lineStyle || 0,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const points = [];
    for (let i = 0; i < candles.length; i++) {
      const val = ov.values[i];
      if (val !== null && val !== undefined) {
        points.push({ time: candles[i].time, value: val });
      }
    }
    lineSeries.setData(points);
  }

  chart.timeScale().fitContent();
  priceChartInstance = chart;

  if (typeof ResizeObserver !== 'undefined') {
    priceResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = Math.floor(entry.contentRect.width);
        if (width > 0 && priceChartInstance) {
          priceChartInstance.applyOptions({ width });
        }
      }
    });
    priceResizeObserver.observe(container);
  }
}

export function renderOscillatorChart(canvas, oscillator) {
  if (oscillatorChartInstance) {
    oscillatorChartInstance.destroy();
    oscillatorChartInstance = null;
  }
  if (!oscillator || typeof window.Chart === 'undefined') return;

  const idxs = sampleIndices(oscillator.times.length);
  const labels = idxs.map((i) => oscillator.times[i]);

  const datasets = oscillator.lines.map((line) => ({
    label: line.label,
    data: idxs.map((i) => {
      const v = line.values[i];
      return v === null || v === undefined ? null : Number(v.toFixed(2));
    }),
    borderColor: line.color,
    borderWidth: line.width,
    pointRadius: 0,
    fill: false,
    tension: 0.05,
  }));

  datasets.push({
    label: `Gatilho (${oscillator.triggerLevel})`,
    data: labels.map(() => oscillator.triggerLevel),
    borderColor: '#008080',
    borderWidth: 1.5,
    borderDash: [6, 4],
    pointRadius: 0,
    fill: false,
  });

  oscillatorChartInstance = new window.Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          align: 'start',
          labels: {
            color: COLORS.ink,
            usePointStyle: true,
            boxWidth: 8,
            font: { family: "'IBM Plex Sans', sans-serif", size: 12 },
          },
        },
        tooltip: {
          backgroundColor: '#14191F',
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: COLORS.muted,
            maxTicksLimit: 8,
            font: { family: "'IBM Plex Sans', sans-serif", size: 11 },
          },
        },
        y: {
          position: 'right',
          min: 0,
          max: 100,
          grid: { color: COLORS.grid },
          ticks: {
            color: COLORS.muted,
            stepSize: 20,
            font: { family: "'IBM Plex Sans', sans-serif", size: 11 },
          },
        },
      },
    },
  });
}

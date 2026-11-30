const TRADING_DAYS_PER_YEAR = 252;

function computeSharpe(equityValues) {
  if (equityValues.length < 2) return 0;
  const returns = [];
  for (let i = 1; i < equityValues.length; i++) {
    const prev = equityValues[i - 1];
    if (prev > 0) {
      returns.push((equityValues[i] - prev) / prev);
    }
  }
  if (returns.length < 2) return 0;

  const mean = returns.reduce((acc, r) => acc + r, 0) / returns.length;
  let variance = 0;
  for (const r of returns) {
    const diff = r - mean;
    variance += diff * diff;
  }
  const std = Math.sqrt(variance / (returns.length - 1));
  if (std === 0) return 0;
  return (mean / std) * Math.sqrt(TRADING_DAYS_PER_YEAR);
}

function daysBetween(startIso, endIso) {
  const a = Date.parse(`${startIso}T00:00:00Z`);
  const b = Date.parse(`${endIso}T00:00:00Z`);
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

/**
 * Executa o backtest diário delegando as regras para a estratégia selecionada
 * e consolidando Buy & Hold e métricas de desempenho.
 */
export function runBacktest(candles, strategy, rawParams) {
  if (!Array.isArray(candles) || candles.length < 2) {
    throw new Error('Histórico insuficiente para simulação.');
  }

  const params = {
    ...strategy.defaults,
    ...rawParams,
  };
  const initialCapital = Math.max(100, Number(params.initialCapital) || 10_000);
  const feeRate = Math.max(0, Number(params.feePct) || 0) / 100;
  const startDate = params.startDate || candles[0].time;
  const endDate = params.endDate || candles[candles.length - 1].time;

  let startIdx = candles.findIndex((c) => c.time >= startDate);
  if (startIdx === -1) startIdx = 0;
  let endIdx = candles.length - 1;
  while (endIdx >= startIdx && candles[endIdx].time > endDate) {
    endIdx--;
  }
  if (endIdx - startIdx < 5) {
    throw new Error('O intervalo selecionado tem menos de 6 pregões. Amplie as datas.');
  }

  // 1. Rodar a estratégia selecionada
  const sim = strategy.simulate(candles, startIdx, endIdx, params, {
    initialCapital,
    feeRate,
    daysBetween,
  });

  // 2. Buy & Hold de referência na mesma janela
  const bhFirstPrice = candles[startIdx].close;
  const bhEntryFee = initialCapital * (feeRate / (1 + feeRate));
  const bhShares = (initialCapital - bhEntryFee) / bhFirstPrice;
  let bhPeak = initialCapital;
  let bhMaxDrawdownPct = 0;
  const bhSeries = [];
  const bhDrawdownSeries = [];

  for (let i = startIdx; i <= endIdx; i++) {
    const bar = candles[i];
    const bhEquity = bhShares * bar.close;
    if (bhEquity > bhPeak) bhPeak = bhEquity;
    const bhDdPct = bhPeak > 0 ? ((bhEquity - bhPeak) / bhPeak) * 100 : 0;
    if (Math.abs(bhDdPct) > bhMaxDrawdownPct) bhMaxDrawdownPct = Math.abs(bhDdPct);

    bhSeries.push({ time: bar.time, value: bhEquity });
    bhDrawdownSeries.push({ time: bar.time, value: bhDdPct });
  }

  // 3. Estatísticas consolidadas
  const closedTrades = sim.trades.filter((t) => !t.isOpen);
  const winners = closedTrades.filter((t) => t.netPnl > 0);
  const losers = closedTrades.filter((t) => t.netPnl <= 0);

  const sumWins = winners.reduce((acc, t) => acc + t.netPnl, 0);
  const sumLossesAbs = losers.reduce((acc, t) => acc + Math.abs(t.netPnl), 0);
  const avgWin = winners.length ? sumWins / winners.length : 0;
  const avgLoss = losers.length ? sumLossesAbs / losers.length : 0;
  const avgWinDays = winners.length
    ? winners.reduce((acc, t) => acc + t.holdingDays, 0) / winners.length
    : 0;
  const avgLossDays = losers.length
    ? losers.reduce((acc, t) => acc + t.holdingDays, 0) / losers.length
    : 0;

  const finalEquity = sim.equitySeries[sim.equitySeries.length - 1].value;
  const bhFinalEquity = bhSeries[bhSeries.length - 1].value;
  const netReturnPct = ((finalEquity - initialCapital) / initialCapital) * 100;
  const bhReturnPct = ((bhFinalEquity - initialCapital) / initialCapital) * 100;

  const lastBar = candles[endIdx];
  const years = Math.max(1 / 252, daysBetween(candles[startIdx].time, lastBar.time) / 365.25);
  const cagrPct =
    finalEquity > 0 ? (Math.pow(finalEquity / initialCapital, 1 / years) - 1) * 100 : -100;

  const avgAllocationPct = closedTrades.length
    ? closedTrades.reduce((acc, t) => acc + t.allocationPct, 0) / closedTrades.length
    : 0;

  return {
    strategyId: strategy.id,
    strategyLabel: strategy.label,
    params,
    period: {
      start: candles[startIdx].time,
      end: lastBar.time,
      bars: endIdx - startIdx + 1,
    },
    metrics: {
      initialCapital,
      finalEquity,
      netProfit: finalEquity - initialCapital,
      netReturnPct,
      cagrPct,
      maxDrawdownPct: sim.maxDrawdownPct,
      sharpe: computeSharpe(sim.equitySeries.map((p) => p.value)),
      bhFinalEquity,
      bhReturnPct,
      bhMaxDrawdownPct,
      bhSharpe: computeSharpe(bhSeries.map((p) => p.value)),
      totalTrades: closedTrades.length,
      hasOpenTrade: sim.hasOpenTrade,
      winRatePct: closedTrades.length ? (winners.length / closedTrades.length) * 100 : 0,
      profitFactor: sumLossesAbs > 0 ? sumWins / sumLossesAbs : sumWins > 0 ? Infinity : 0,
      payoff: avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? Infinity : 0,
      avgWin,
      avgLoss,
      avgWinDays,
      avgLossDays,
      totalFees: sim.totalFees,
      avgAllocationPct,
      breakerTrips: sim.extraMeta?.breakerTrips ?? 0,
      extraSignals: sim.extraMeta?.extraSignals ?? 0,
    },
    series: {
      equity: sim.equitySeries,
      buyHold: bhSeries,
      drawdown: sim.drawdownSeries,
      bhDrawdown: bhDrawdownSeries,
      candles: candles.slice(startIdx, endIdx + 1),
      priceOverlays: sim.priceOverlays,
      markers: sim.markers,
      markerLegend: sim.markerLegend,
      oscillator: sim.oscillator,
    },
    trades: sim.trades,
  };
}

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
 * Executa o backtest diário sobre um ativo e estratégia fornecidos.
 * Os indicadores são calculados no histórico inteiro antes do corte [startDate, endDate]
 * para preservar o aquecimento da EMA e dos canais.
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

  // 1. Calcular indicadores no histórico completo (warm-up)
  const indicators = strategy.prepare(candles, params);

  // 2. Identificar índices dentro da janela escolhida
  let startIdx = candles.findIndex((c) => c.time >= startDate);
  if (startIdx === -1) startIdx = 0;
  let endIdx = candles.length - 1;
  while (endIdx >= startIdx && candles[endIdx].time > endDate) {
    endIdx--;
  }
  if (endIdx - startIdx < 5) {
    throw new Error('O intervalo selecionado tem menos de 6 pregões. Amplie as datas.');
  }

  // 3. Estado da simulação
  let cash = initialCapital;
  let position = null;
  let totalFees = 0;

  // Pico de patrimônio global (para relatório de drawdown) e pico do circuit breaker (reinicia ao rearmar)
  let globalPeak = initialCapital;
  let maxDrawdownPct = 0;
  let breakerPeak = initialCapital;
  const breakerState = {
    breakerActive: false,
    breakerSawBelowEma: false,
    trips: 0,
  };

  // Buy & Hold de referência (compra no fechamento do primeiro dia da janela)
  const bhFirstPrice = candles[startIdx].close;
  const bhEntryFee = initialCapital * (feeRate / (1 + feeRate));
  const bhShares = (initialCapital - bhEntryFee) / bhFirstPrice;
  let bhPeak = initialCapital;
  let bhMaxDrawdownPct = 0;

  const equitySeries = [];
  const bhSeries = [];
  const drawdownSeries = [];
  const bhDrawdownSeries = [];
  const trades = [];
  const markers = [];

  for (let i = startIdx; i <= endIdx; i++) {
    const bar = candles[i];
    const close = bar.close;

    // Atualiza maior fechamento desde a entrada se estiver posicionado
    if (position) {
      if (close > position.highestClose) {
        position.highestClose = close;
      }
    }

    // Avalia patrimônio a mercado antes de decisões do fechamento
    const markEquity = cash + (position ? position.shares * close : 0);
    if (markEquity > breakerPeak) {
      breakerPeak = markEquity;
    }

    // Checagem do Circuit Breaker
    let trippedNow = false;
    if (params.circuitBreakerPct > 0 && !breakerState.breakerActive && breakerPeak > 0) {
      const ddFromBreakerPeak = ((breakerPeak - markEquity) / breakerPeak) * 100;
      if (ddFromBreakerPeak >= params.circuitBreakerPct) {
        breakerState.breakerActive = true;
        const emaVal = indicators.ema[i];
        breakerState.breakerSawBelowEma = emaVal !== null && close < emaVal;
        breakerState.trips += 1;
        trippedNow = true;
      }
    }

    // Regras de saída ou entrada no fechamento do dia
    if (position) {
      const reason = trippedNow
        ? 'Circuit Breaker'
        : strategy.exitReason(i, candles, indicators, position, params);

      if (reason) {
        const grossProceeds = position.shares * close;
        const exitFee = grossProceeds * feeRate;
        const netProceeds = grossProceeds - exitFee;
        cash += netProceeds;
        totalFees += exitFee;

        const tradeFees = position.entryFee + exitFee;
        const grossPnl = grossProceeds - position.entryCost;
        const netPnl = netProceeds - position.totalDeployed;
        const returnPct = (netPnl / position.totalDeployed) * 100;

        trades.push({
          id: trades.length + 1,
          entryDate: position.entryDate,
          exitDate: bar.time,
          entryPrice: position.entryPrice,
          exitPrice: close,
          shares: position.shares,
          allocationPct: position.allocationPct,
          grossPnl,
          fees: tradeFees,
          netPnl,
          returnPct,
          holdingDays: daysBetween(position.entryDate, bar.time),
          exitReason: reason,
          isOpen: false,
        });

        markers.push({
          time: bar.time,
          position: 'aboveBar',
          color: '#C4322B',
          shape: 'arrowDown',
          text: reason === 'Circuit Breaker' ? 'CB' : reason === 'Trailing Stop' ? 'TS' : 'V',
        });

        position = null;
      }
    } else {
      // Sem posição: checa rearme do circuit breaker ou nova entrada
      if (breakerState.breakerActive) {
        const restarted = strategy.updateBreakerReset(i, candles, indicators, breakerState);
        if (restarted) {
          breakerPeak = cash;
        }
      }

      if (!breakerState.breakerActive && strategy.shouldEnter(i, candles, indicators, breakerState)) {
        const fraction = strategy.positionFraction(i, candles, indicators, params);
        const capitalToDeploy = cash * fraction;
        if (capitalToDeploy > 0) {
          const entryCost = capitalToDeploy / (1 + feeRate);
          const entryFee = capitalToDeploy - entryCost;
          const shares = entryCost / close;

          cash -= capitalToDeploy;
          totalFees += entryFee;

          position = {
            entryDate: bar.time,
            entryPrice: close,
            shares,
            entryCost,
            entryFee,
            totalDeployed: capitalToDeploy,
            allocationPct: fraction * 100,
            highestClose: close,
          };

          markers.push({
            time: bar.time,
            position: 'belowBar',
            color: '#0B6E4F',
            shape: 'arrowUp',
            text: 'C',
          });
        }
      }
    }

    // Registro de patrimônio e drawdown pós-execução do dia
    const dayEquity = cash + (position ? position.shares * close : 0);
    if (dayEquity > globalPeak) globalPeak = dayEquity;
    const ddPct = globalPeak > 0 ? ((dayEquity - globalPeak) / globalPeak) * 100 : 0;
    if (Math.abs(ddPct) > maxDrawdownPct) maxDrawdownPct = Math.abs(ddPct);

    const bhEquity = bhShares * close;
    if (bhEquity > bhPeak) bhPeak = bhEquity;
    const bhDdPct = bhPeak > 0 ? ((bhEquity - bhPeak) / bhPeak) * 100 : 0;
    if (Math.abs(bhDdPct) > bhMaxDrawdownPct) bhMaxDrawdownPct = Math.abs(bhDdPct);

    equitySeries.push({ time: bar.time, value: dayEquity });
    bhSeries.push({ time: bar.time, value: bhEquity });
    drawdownSeries.push({ time: bar.time, value: ddPct });
    bhDrawdownSeries.push({ time: bar.time, value: bhDdPct });
  }

  // Se houver posição em aberto no último pregão, adiciona ao log com flag isOpen
  const lastBar = candles[endIdx];
  if (position) {
    const markValue = position.shares * lastBar.close;
    const estExitFee = markValue * feeRate;
    const netPnl = markValue - estExitFee - position.totalDeployed;
    trades.push({
      id: trades.length + 1,
      entryDate: position.entryDate,
      exitDate: lastBar.time,
      entryPrice: position.entryPrice,
      exitPrice: lastBar.close,
      shares: position.shares,
      allocationPct: position.allocationPct,
      grossPnl: markValue - position.entryCost,
      fees: position.entryFee,
      netPnl,
      returnPct: (netPnl / position.totalDeployed) * 100,
      holdingDays: daysBetween(position.entryDate, lastBar.time),
      exitReason: 'Em aberto',
      isOpen: true,
    });
  }

  // 4. Estatísticas consolidadas
  const closedTrades = trades.filter((t) => !t.isOpen);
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

  const finalEquity = equitySeries[equitySeries.length - 1].value;
  const bhFinalEquity = bhSeries[bhSeries.length - 1].value;
  const netReturnPct = ((finalEquity - initialCapital) / initialCapital) * 100;
  const bhReturnPct = ((bhFinalEquity - initialCapital) / initialCapital) * 100;

  const years = Math.max(1 / 252, daysBetween(candles[startIdx].time, lastBar.time) / 365.25);
  const cagrPct =
    finalEquity > 0 ? (Math.pow(finalEquity / initialCapital, 1 / years) - 1) * 100 : -100;

  const avgAllocationPct = closedTrades.length
    ? closedTrades.reduce((acc, t) => acc + t.allocationPct, 0) / closedTrades.length
    : 0;

  const slicedCandles = candles.slice(startIdx, endIdx + 1);
  const slicedIndicators = {
    ema: indicators.ema.slice(startIdx, endIdx + 1),
    donchianHigh: indicators.donchianHigh.slice(startIdx, endIdx + 1),
    donchianLow: indicators.donchianLow.slice(startIdx, endIdx + 1),
  };

  return {
    params,
    period: {
      start: candles[startIdx].time,
      end: lastBar.time,
      bars: slicedCandles.length,
    },
    metrics: {
      initialCapital,
      finalEquity,
      netProfit: finalEquity - initialCapital,
      netReturnPct,
      cagrPct,
      maxDrawdownPct,
      sharpe: computeSharpe(equitySeries.map((p) => p.value)),
      bhFinalEquity,
      bhReturnPct,
      bhMaxDrawdownPct,
      bhSharpe: computeSharpe(bhSeries.map((p) => p.value)),
      totalTrades: closedTrades.length,
      hasOpenTrade: Boolean(position),
      winRatePct: closedTrades.length ? (winners.length / closedTrades.length) * 100 : 0,
      profitFactor: sumLossesAbs > 0 ? sumWins / sumLossesAbs : sumWins > 0 ? Infinity : 0,
      payoff: avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? Infinity : 0,
      avgWin,
      avgLoss,
      avgWinDays,
      avgLossDays,
      totalFees,
      avgAllocationPct,
      breakerTrips: breakerState.trips,
    },
    series: {
      equity: equitySeries,
      buyHold: bhSeries,
      drawdown: drawdownSeries,
      bhDrawdown: bhDrawdownSeries,
      candles: slicedCandles,
      indicators: slicedIndicators,
      markers,
    },
    trades,
  };
}

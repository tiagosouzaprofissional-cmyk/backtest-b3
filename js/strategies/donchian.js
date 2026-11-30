import {
  computeEMA,
  computeDonchianHigh,
  computeDonchianLow,
  computeATR,
} from '../indicators.js';

export const DONCHIAN_DEFAULTS = Object.freeze({
  entryPeriod: 20,
  exitPeriod: 10,
  emaPeriod: 200,
  trailingStopPct: 8,
  circuitBreakerPct: 15,
  sizingMode: 'atr', // 'atr' | 'full'
  atrPeriod: 14,
  atrRiskPct: 1,
});

function positionFraction(i, candles, ind, params) {
  if (params.sizingMode !== 'atr') return 1;
  const atrVal = ind.atr[i];
  const close = candles[i].close;
  if (!atrVal || atrVal <= 0 || close <= 0) return 1;
  const riskFraction = Math.max(0.001, params.atrRiskPct / 100);
  const atrPct = atrVal / close;
  return Math.min(1, riskFraction / atrPct);
}

function exitReason(i, candles, ind, position, params) {
  const close = candles[i].close;

  if (params.trailingStopPct > 0) {
    const stopLevel = position.highestClose * (1 - params.trailingStopPct / 100);
    if (close <= stopLevel) return 'Trailing Stop';
  }

  const lowBand = ind.donchianLow[i];
  if (lowBand !== null && close <= lowBand) return 'Donchian';

  return null;
}

export const donchianStrategy = {
  id: 'donchian-ema200',
  label: 'Estratégia Donchian',
  subtitle: 'Rompimento Donchian com filtro de tendência e controle de risco',
  defaults: DONCHIAN_DEFAULTS,
  exitReasons: ['Donchian', 'Trailing Stop', 'Circuit Breaker', 'Em aberto'],

  simulate(candles, startIdx, endIdx, params, ctx) {
    const { initialCapital, feeRate, daysBetween } = ctx;
    const closes = candles.map((c) => c.close);
    const ind = {
      ema: computeEMA(closes, params.emaPeriod),
      donchianHigh: computeDonchianHigh(closes, params.entryPeriod),
      donchianLow: computeDonchianLow(closes, params.exitPeriod),
      atr: computeATR(candles, params.atrPeriod),
    };

    let cash = initialCapital;
    let position = null;
    let totalFees = 0;

    let globalPeak = initialCapital;
    let maxDrawdownPct = 0;
    let breakerPeak = initialCapital;
    const breakerState = {
      breakerActive: false,
      breakerSawBelowEma: false,
      trips: 0,
    };

    const equitySeries = [];
    const drawdownSeries = [];
    const trades = [];
    const markers = [];

    for (let i = startIdx; i <= endIdx; i++) {
      const bar = candles[i];
      const close = bar.close;

      if (position && close > position.highestClose) {
        position.highestClose = close;
      }

      const markEquity = cash + (position ? position.shares * close : 0);
      if (markEquity > breakerPeak) breakerPeak = markEquity;

      let trippedNow = false;
      if (params.circuitBreakerPct > 0 && !breakerState.breakerActive && breakerPeak > 0) {
        const ddFromPeak = ((breakerPeak - markEquity) / breakerPeak) * 100;
        if (ddFromPeak >= params.circuitBreakerPct) {
          breakerState.breakerActive = true;
          const emaVal = ind.ema[i];
          breakerState.breakerSawBelowEma = emaVal !== null && close < emaVal;
          breakerState.trips += 1;
          trippedNow = true;
        }
      }

      if (position) {
        const reason = trippedNow
          ? 'Circuit Breaker'
          : exitReason(i, candles, ind, position, params);

        if (reason) {
          const grossProceeds = position.shares * close;
          const exitFee = grossProceeds * feeRate;
          const netProceeds = grossProceeds - exitFee;
          cash += netProceeds;
          totalFees += exitFee;

          const tradeFees = position.entryFee + exitFee;
          const grossPnl = grossProceeds - position.entryCost;
          const netPnl = netProceeds - position.totalDeployed;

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
            returnPct: (netPnl / position.totalDeployed) * 100,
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
        if (breakerState.breakerActive && ind.ema[i] !== null) {
          if (close < ind.ema[i]) {
            breakerState.breakerSawBelowEma = true;
          } else if (breakerState.breakerSawBelowEma && close > ind.ema[i]) {
            breakerState.breakerActive = false;
            breakerState.breakerSawBelowEma = false;
            breakerPeak = cash;
          }
        }

        const highBand = ind.donchianHigh[i];
        const emaVal = ind.ema[i];
        if (
          !breakerState.breakerActive &&
          highBand !== null &&
          emaVal !== null &&
          close > highBand &&
          close > emaVal
        ) {
          const fraction = positionFraction(i, candles, ind, params);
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

      const dayEquity = cash + (position ? position.shares * close : 0);
      if (dayEquity > globalPeak) globalPeak = dayEquity;
      const ddPct = globalPeak > 0 ? ((dayEquity - globalPeak) / globalPeak) * 100 : 0;
      if (Math.abs(ddPct) > maxDrawdownPct) maxDrawdownPct = Math.abs(ddPct);

      equitySeries.push({ time: bar.time, value: dayEquity });
      drawdownSeries.push({ time: bar.time, value: ddPct });
    }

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

    return {
      equitySeries,
      drawdownSeries,
      maxDrawdownPct,
      trades,
      hasOpenTrade: Boolean(position),
      totalFees,
      markers,
      extraMeta: {
        breakerTrips: breakerState.trips,
        extraSignals: 0,
      },
      priceOverlays: [
        { name: `EMA ${params.emaPeriod}`, color: '#A66E1B', lineWidth: 2, lineStyle: 0, values: ind.ema.slice(startIdx, endIdx + 1) },
        { name: `Donchian sup (${params.entryPeriod})`, color: '#4D7EA8', lineWidth: 1, lineStyle: 2, values: ind.donchianHigh.slice(startIdx, endIdx + 1) },
        { name: `Donchian inf (${params.exitPeriod})`, color: '#8AA6BF', lineWidth: 1, lineStyle: 2, values: ind.donchianLow.slice(startIdx, endIdx + 1) },
      ],
      markerLegend: 'C = Compra / V = Donchian / TS = Trailing Stop / CB = Circuit Breaker',
      oscillator: null,
    };
  },
};

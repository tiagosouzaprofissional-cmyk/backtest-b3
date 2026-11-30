import { computeRSI, computeEMA } from '../indicators.js';

export const RSI_STEROIDS_DEFAULTS = Object.freeze({
  rsiLen: 7,
  ema1Len: 3,
  ema2Len: 10,
  usarRompimento: true,
  nivelCompra: 40,
  degrauQueda: 10,
  tpPerc: 10,
  slPerc: 5,
});

function crossedUnder(series, i, level) {
  if (i <= 0) return false;
  const prev = series[i - 1];
  const curr = series[i];
  return prev !== null && curr !== null && prev >= level && curr < level;
}

export const rsiSteroidsStrategy = {
  id: 'rsi-steroids',
  label: 'Estratégia RSI on Steroids',
  subtitle: 'RSI com gatilho de rompimento da máxima anterior, Take Profit, Stop Loss e degraus de queda',
  defaults: RSI_STEROIDS_DEFAULTS,
  exitReasons: ['Take Profit', 'Stop Loss', 'Em aberto'],

  simulate(candles, startIdx, endIdx, params, ctx) {
    const { initialCapital, feeRate, daysBetween } = ctx;
    const closes = candles.map((c) => c.close);

    // Pré-cálculo no histórico inteiro para manter o aquecimento fiel ao TradingView
    const rsi = computeRSI(closes, params.rsiLen);
    const ema1 = computeEMA(rsi, params.ema1Len);
    const ema2 = computeEMA(rsi, params.ema2Len);

    let cash = initialCapital;
    let position = null;
    let pendingEntry = null; // { type: 'market' } | { type: 'stop', price: number }
    let totalFees = 0;

    let armedExtraV2 = false;
    let nextStep = 1;
    let extraSignals = 0;

    let globalPeak = initialCapital;
    let maxDrawdownPct = 0;

    const equitySeries = [];
    const drawdownSeries = [];
    const trades = [];
    const markers = [];

    for (let i = startIdx; i <= endIdx; i++) {
      const bar = candles[i];

      // 1. Execução de ordens pendentes no decorrer do pregão `i` (sem look-ahead)
      if (position) {
        let exitPrice = null;
        let reason = null;

        // Prioridade conservadora: gaps na abertura primeiro; em caso de toque duplo no dia, Stop Loss vence
        if (bar.open <= position.slPrice) {
          exitPrice = bar.open;
          reason = 'Stop Loss';
        } else if (bar.open >= position.tpPrice) {
          exitPrice = bar.open;
          reason = 'Take Profit';
        } else if (bar.low <= position.slPrice) {
          exitPrice = position.slPrice;
          reason = 'Stop Loss';
        } else if (bar.high >= position.tpPrice) {
          exitPrice = position.tpPrice;
          reason = 'Take Profit';
        }

        if (reason) {
          const grossProceeds = position.shares * exitPrice;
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
            exitPrice,
            shares: position.shares,
            allocationPct: 100,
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
            color: reason === 'Take Profit' ? '#0B6E4F' : '#C4322B',
            shape: 'arrowDown',
            text: reason === 'Take Profit' ? 'TP' : 'SL',
          });

          position = null;
        }
      } else if (pendingEntry) {
        let fillPrice = null;
        if (pendingEntry.type === 'market') {
          fillPrice = bar.open;
        } else if (pendingEntry.type === 'stop' && bar.high >= pendingEntry.price) {
          fillPrice = Math.max(bar.open, pendingEntry.price);
        }
        pendingEntry = null;

        if (fillPrice !== null && fillPrice > 0 && cash > 0) {
          const capitalToDeploy = cash;
          const entryCost = capitalToDeploy / (1 + feeRate);
          const entryFee = capitalToDeploy - entryCost;
          const shares = entryCost / fillPrice;

          cash = 0;
          totalFees += entryFee;

          position = {
            entryDate: bar.time,
            entryPrice: fillPrice,
            shares,
            entryCost,
            entryFee,
            totalDeployed: capitalToDeploy,
            tpPrice: fillPrice * (1 + params.tpPerc / 100),
            slPrice: fillPrice * (1 - params.slPerc / 100),
          };

          armedExtraV2 = false;
          nextStep = 1;

          markers.push({
            time: bar.time,
            position: 'belowBar',
            color: '#0B6E4F',
            shape: 'arrowUp',
            text: 'C',
          });
        }
      }

      // 2. Avaliação das regras no fechamento do pregão `i` (espelhando Pine Script v6)
      const currRsi = rsi[i];
      const prevRsi = i > 0 ? rsi[i - 1] : null;

      if (!position) {
        armedExtraV2 = false;
        nextStep = 1;

        if (!params.usarRompimento) {
          // Versão 1: compra a mercado na abertura seguinte após RSI cruzar abaixo do nível
          if (crossedUnder(rsi, i, params.nivelCompra)) {
            pendingEntry = { type: 'market' };
          }
        } else {
          // Versão 2: acompanha a queda enquanto RSI < nível e arma stop na máxima do candle atual
          if (currRsi !== null && currRsi < params.nivelCompra) {
            pendingEntry = { type: 'stop', price: bar.high };
          } else {
            pendingEntry = null;
          }
        }
      } else {
        // Sinais visuais extras em degraus de queda (-10%, -20%, -30%...) durante posição aberta
        const quedaAtual = ((position.entryPrice - bar.close) / position.entryPrice) * 100;
        let gatilhoExtra = false;

        if (!params.usarRompimento) {
          if (crossedUnder(rsi, i, params.nivelCompra)) {
            gatilhoExtra = true;
          }
        } else {
          if (crossedUnder(rsi, i, params.nivelCompra)) {
            armedExtraV2 = true;
          } else if (
            currRsi !== null &&
            currRsi >= params.nivelCompra &&
            !(prevRsi !== null && prevRsi < params.nivelCompra)
          ) {
            armedExtraV2 = false;
          }

          if (
            armedExtraV2 &&
            i > 0 &&
            bar.high >= candles[i - 1].high &&
            prevRsi !== null &&
            prevRsi < params.nivelCompra
          ) {
            gatilhoExtra = true;
            armedExtraV2 = false;
          }
        }

        if (
          gatilhoExtra &&
          params.degrauQueda > 0 &&
          quedaAtual >= nextStep * params.degrauQueda
        ) {
          markers.push({
            time: bar.time,
            position: 'belowBar',
            color: '#008C00',
            shape: 'circle',
            text: `✔ -${quedaAtual.toFixed(1)}%`,
          });
          extraSignals += 1;
          nextStep = Math.floor(quedaAtual / params.degrauQueda) + 1;
        }
      }

      // 3. Marcação a mercado no fechamento
      const dayEquity = cash + (position ? position.shares * bar.close : 0);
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
        allocationPct: 100,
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
        breakerTrips: 0,
        extraSignals,
      },
      priceOverlays: [],
      markerLegend: 'C = Compra / TP = Take Profit / SL = Stop Loss / ✔ = Novo sinal em degrau de queda',
      oscillator: {
        title: `Painel RSI (${params.rsiLen}) com EMA ${params.ema1Len} e EMA ${params.ema2Len}`,
        times: candles.slice(startIdx, endIdx + 1).map((c) => c.time),
        triggerLevel: params.nivelCompra,
        lines: [
          { label: `RSI (${params.rsiLen})`, color: '#14191F', width: 2, values: rsi.slice(startIdx, endIdx + 1) },
          { label: `EMA 1 (${params.ema1Len})`, color: '#1D63B8', width: 1.4, values: ema1.slice(startIdx, endIdx + 1) },
          { label: `EMA 2 (${params.ema2Len})`, color: '#C4322B', width: 1.4, values: ema2.slice(startIdx, endIdx + 1) },
        ],
        referenceLevels: [15, 25, 36, 50, 63, 75, 85],
      },
    };
  },
};

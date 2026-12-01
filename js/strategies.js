import {
  computeEMA,
  computeRSI,
  computeDonchianHigh,
  computeDonchianLow,
  computeATR,
} from './indicators.js';

function crossedUnder(series, i, level) {
  if (i <= 0) return false;
  const prev = series[i - 1];
  const curr = series[i];
  return prev !== null && curr !== null && prev >= level && curr < level;
}

/**
 * Extrai automaticamente os valores padrão de uma estratégia a partir de `sections`.
 */
export function getStrategyDefaults(strategy) {
  const defaults = {};
  for (const section of strategy.sections || []) {
    for (const row of section.rows || []) {
      const fields = Array.isArray(row) ? row : [row];
      for (const field of fields) {
        defaults[field.key] = field.default;
      }
    }
  }
  return defaults;
}

/* ============================================================================
 * CATÁLOGO DE ESTRATÉGIAS
 * Para adicionar uma estratégia nova no futuro, basta incluir um novo objeto
 * neste array `STRATEGIES` — nenhum outro arquivo precisa ser alterado.
 * ============================================================================ */
export const STRATEGIES = [
  // --------------------------------------------------------------------------
  // 1. DONCHIAN + EMA 200 + GESTÃO DE RISCO
  // --------------------------------------------------------------------------
  {
    id: 'donchian-ema200',
    label: 'Donchian + EMA 200 + Risco',
    subtitle: 'Rompimento Donchian com filtro de tendência e controle de risco',
    exitReasons: ['Donchian', 'Trailing Stop', 'Circuit Breaker', 'Em aberto'],
    sections: [
      {
        title: 'Regras Donchian e tendência',
        hint: 'Compra no fechamento acima da máxima dos últimos N fechamentos e acima da EMA. Sem look-ahead.',
        rows: [
          [
            { key: 'entryPeriod', label: 'Entrada (candles)', type: 'number', default: 20, min: 2, max: 200, step: 1, integer: true },
            { key: 'exitPeriod', label: 'Saída (candles)', type: 'number', default: 10, min: 2, max: 200, step: 1, integer: true },
          ],
          { key: 'emaPeriod', label: 'Filtro de tendência EMA (candles)', type: 'number', default: 200, min: 5, max: 400, step: 1, integer: true },
        ],
      },
      {
        title: 'Gestão de risco',
        hint: 'Use 0 em Trailing stop ou Circuit breaker para desativar a trava. O Circuit breaker só rearma após o preço cruzar abaixo e voltar acima da EMA.',
        rows: [
          [
            { key: 'trailingStopPct', label: 'Trailing stop (%)', type: 'number', default: 8, min: 0, max: 50, step: 0.5 },
            { key: 'circuitBreakerPct', label: 'Circuit breaker (%)', type: 'number', default: 15, min: 0, max: 60, step: 1 },
          ],
          {
            key: 'sizingMode',
            label: 'Tamanho da posição',
            type: 'select',
            default: 'atr',
            options: [
              { value: 'atr', label: 'Volatilidade (risco por ATR)' },
              { value: 'full', label: '100% do capital' },
            ],
          },
          [
            {
              key: 'atrRiskPct',
              label: 'Risco por ATR (%)',
              type: 'number',
              default: 1,
              min: 0.1,
              max: 10,
              step: 0.1,
              showWhen: (p) => p.sizingMode === 'atr',
            },
            {
              key: 'atrPeriod',
              label: 'Período ATR',
              type: 'number',
              default: 14,
              min: 2,
              max: 60,
              step: 1,
              integer: true,
              showWhen: (p) => p.sizingMode === 'atr',
            },
          ],
        ],
      },
    ],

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
          let reason = null;
          if (trippedNow) {
            reason = 'Circuit Breaker';
          } else if (
            params.trailingStopPct > 0 &&
            close <= position.highestClose * (1 - params.trailingStopPct / 100)
          ) {
            reason = 'Trailing Stop';
          } else if (ind.donchianLow[i] !== null && close <= ind.donchianLow[i]) {
            reason = 'Donchian';
          }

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
            let fraction = 1;
            if (params.sizingMode === 'atr' && ind.atr[i] > 0 && close > 0) {
              const riskFraction = Math.max(0.001, params.atrRiskPct / 100);
              fraction = Math.min(1, riskFraction / (ind.atr[i] / close));
            }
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
        drawdownNote: `${breakerState.trips} breaker(s)`,
        priceOverlays: [
          { name: `EMA ${params.emaPeriod}`, color: '#A66E1B', lineWidth: 2, lineStyle: 0, values: ind.ema.slice(startIdx, endIdx + 1) },
          { name: `Donchian sup (${params.entryPeriod})`, color: '#4D7EA8', lineWidth: 1, lineStyle: 2, values: ind.donchianHigh.slice(startIdx, endIdx + 1) },
          { name: `Donchian inf (${params.exitPeriod})`, color: '#8AA6BF', lineWidth: 1, lineStyle: 2, values: ind.donchianLow.slice(startIdx, endIdx + 1) },
        ],
        markerLegend: 'C = Compra / V = Donchian / TS = Trailing Stop / CB = Circuit Breaker',
        oscillator: null,
      };
    },
  },

  // --------------------------------------------------------------------------
  // 2. RSI ON STEROIDS (V1 / V2)
  // --------------------------------------------------------------------------
  {
    id: 'rsi-steroids',
    label: 'RSI on Steroids (V1 / V2)',
    subtitle: 'RSI com gatilho de rompimento da máxima anterior, Take Profit, Stop Loss e degraus de queda',
    exitReasons: ['Take Profit', 'Stop Loss', 'Em aberto'],
    sections: [
      {
        title: 'Indicador RSI on Steroids',
        hint: 'Desmarcado = Versão 1 (compra na abertura seguinte ao cruzar abaixo do nível). Marcado = Versão 2 (acompanha RSI abaixo do nível e compra via stop na máxima do dia anterior).',
        rows: [
          [
            { key: 'rsiLen', label: 'Período do RSI', type: 'number', default: 7, min: 1, max: 100, step: 1, integer: true },
            { key: 'nivelCompra', label: 'Nível de gatilho', type: 'number', default: 40, min: 1, max: 99, step: 1 },
          ],
          [
            { key: 'ema1Len', label: 'Período EMA 1', type: 'number', default: 3, min: 1, max: 100, step: 1, integer: true },
            { key: 'ema2Len', label: 'Período EMA 2', type: 'number', default: 10, min: 1, max: 100, step: 1, integer: true },
          ],
          { key: 'usarRompimento', label: 'Versão 2: comprar no rompimento da máxima anterior', type: 'checkbox', default: true },
        ],
      },
      {
        title: 'Alvos e degraus de queda',
        hint: 'TP e SL verificam máxima/mínima a partir do pregão seguinte à entrada (Stop Loss tem prioridade em caso de toque duplo no mesmo dia).',
        rows: [
          [
            { key: 'tpPerc', label: 'Take Profit (%)', type: 'number', default: 10, min: 0.1, max: 300, step: 0.5 },
            { key: 'slPerc', label: 'Stop Loss (%)', type: 'number', default: 5, min: 0.1, max: 99, step: 0.5 },
          ],
          { key: 'degrauQueda', label: 'Degrau para novo sinal ✔ (%)', type: 'number', default: 10, min: 1, max: 90, step: 1 },
        ],
      },
    ],

    simulate(candles, startIdx, endIdx, params, ctx) {
      const { initialCapital, feeRate, daysBetween } = ctx;
      const closes = candles.map((c) => c.close);

      const rsi = computeRSI(closes, params.rsiLen);
      const ema1 = computeEMA(rsi, params.ema1Len);
      const ema2 = computeEMA(rsi, params.ema2Len);

      let cash = initialCapital;
      let position = null;
      let pendingEntry = null;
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

        if (position) {
          let exitPrice = null;
          let reason = null;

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

        const currRsi = rsi[i];
        const prevRsi = i > 0 ? rsi[i - 1] : null;

        if (!position) {
          armedExtraV2 = false;
          nextStep = 1;

          if (!params.usarRompimento) {
            if (crossedUnder(rsi, i, params.nivelCompra)) {
              pendingEntry = { type: 'market' };
            }
          } else if (currRsi !== null && currRsi < params.nivelCompra) {
            pendingEntry = { type: 'stop', price: bar.high };
          } else {
            pendingEntry = null;
          }
        } else {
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
        drawdownNote: `${extraSignals} sinal(is) ✔`,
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
  },

  // --------------------------------------------------------------------------
  // 3. QUEDA NO FECHAMENTO (SWING SEM DAYTRADE)
  // --------------------------------------------------------------------------
  {
    id: 'queda-fechamento',
    label: 'Queda no fechamento (Swing)',
    subtitle: 'Compra no fechamento em queda forte frente à abertura e segura até o alvo a partir do dia seguinte',
    exitReasons: ['Take Profit', 'Stop Loss', 'Em aberto'],
    sections: [
      {
        title: 'Regras de entrada e alvo',
        hint: 'Compra no fechamento do candle que cair X% ou mais em relação à própria abertura. Saídas só são verificadas a partir da abertura do pregão seguinte para evitar daytrade.',
        rows: [
          [
            { key: 'dropPct', label: 'Queda abaixo da abertura (%)', type: 'number', default: 5, min: 0.5, max: 50, step: 0.5 },
            { key: 'tpPerc', label: 'Alvo de venda / TP (%)', type: 'number', default: 10, min: 0.5, max: 300, step: 0.5 },
          ],
        ],
      },
      {
        title: 'Stop Loss opcional',
        hint: 'Se o Stop Loss estiver desativado, a posição segue aberta até atingir o alvo de venda. Com Stop Loss ativo, em caso de toque duplo no mesmo pregão, o Stop Loss tem prioridade.',
        rows: [
          { key: 'useStopLoss', label: 'Ativar Stop Loss', type: 'checkbox', default: false },
          {
            key: 'slPerc',
            label: 'Stop Loss (%)',
            type: 'number',
            default: 5,
            min: 0.5,
            max: 99,
            step: 0.5,
            showWhen: (p) => Boolean(p.useStopLoss),
          },
        ],
      },
    ],

    simulate(candles, startIdx, endIdx, params, ctx) {
      const { initialCapital, feeRate, daysBetween } = ctx;

      let cash = initialCapital;
      let position = null;
      let totalFees = 0;

      let globalPeak = initialCapital;
      let maxDrawdownPct = 0;

      const equitySeries = [];
      const drawdownSeries = [];
      const trades = [];
      const markers = [];

      for (let i = startIdx; i <= endIdx; i++) {
        const bar = candles[i];

        if (position) {
          // Posição aberta em pregão anterior: avalia saída a partir da abertura de hoje (zero daytrade)
          let exitPrice = null;
          let reason = null;

          if (position.slPrice !== null && bar.open <= position.slPrice) {
            exitPrice = bar.open;
            reason = 'Stop Loss';
          } else if (bar.open >= position.tpPrice) {
            exitPrice = bar.open;
            reason = 'Take Profit';
          } else if (position.slPrice !== null && bar.low <= position.slPrice) {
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

            // Não reentra no mesmo dia da saída para evitar daytrade
            position = null;
          }
        } else {
          // Sem posição no dia: compra no fechamento se cair >= dropPct% frente à abertura
          const dropFromOpenPct = bar.open > 0 ? ((bar.open - bar.close) / bar.open) * 100 : 0;
          if (dropFromOpenPct >= params.dropPct && bar.close > 0 && cash > 0) {
            const capitalToDeploy = cash;
            const entryCost = capitalToDeploy / (1 + feeRate);
            const entryFee = capitalToDeploy - entryCost;
            const shares = entryCost / bar.close;

            cash = 0;
            totalFees += entryFee;

            position = {
              entryDate: bar.time,
              entryPrice: bar.close,
              shares,
              entryCost,
              entryFee,
              totalDeployed: capitalToDeploy,
              tpPrice: bar.close * (1 + params.tpPerc / 100),
              slPrice:
                params.useStopLoss && params.slPerc > 0
                  ? bar.close * (1 - params.slPerc / 100)
                  : null,
            };

            markers.push({
              time: bar.time,
              position: 'belowBar',
              color: '#0B6E4F',
              shape: 'arrowUp',
              text: `C -${dropFromOpenPct.toFixed(1)}%`,
            });
          }
        }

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
        drawdownNote: params.useStopLoss ? `SL ativo (-${params.slPerc}%)` : 'Sem Stop Loss',
        priceOverlays: [],
        markerLegend: 'C = Compra no fechamento / TP = Alvo atingido / SL = Stop Loss',
        oscillator: null,
      };
    },
  },
];
  // --------------------------------------------------------------------------
  // 3. QUEDA NO FECHAMENTO (SWING SEM DAYTRADE, MÚLTIPLAS POSIÇÕES)
  // --------------------------------------------------------------------------
  {
    id: 'queda-fechamento',
    label: 'Queda no fechamento (Swing)',
    subtitle: 'Compra no fechamento em queda forte frente à abertura, permitindo múltiplas posições abertas',
    exitReasons: ['Take Profit', 'Stop Loss', 'Em aberto'],
    sections: [
      {
        title: 'Regras de entrada e alvo',
        hint: 'Compra no fechamento do candle que cair X% ou mais em relação à abertura, mesmo se já houver posição aberta (respeitando o caixa disponível). Saídas só ocorrem a partir do pregão seguinte.',
        rows: [
          [
            { key: 'dropPct', label: 'Queda abaixo da abertura (%)', type: 'number', default: 5, min: 0.5, max: 50, step: 0.5 },
            { key: 'tpPerc', label: 'Alvo de venda / TP (%)', type: 'number', default: 10, min: 0.5, max: 300, step: 0.5 },
          ],
          {
            key: 'allocPct',
            label: 'Alocação por sinal (% do capital inicial)',
            type: 'number',
            default: 50,
            min: 5,
            max: 100,
            step: 5,
          },
        ],
      },
      {
        title: 'Stop Loss opcional',
        hint: 'Se o Stop Loss estiver desativado, cada posição segue aberta até atingir seu alvo de venda. Com Stop Loss ativo, em caso de toque duplo no mesmo pregão, o Stop Loss tem prioridade.',
        rows: [
          { key: 'useStopLoss', label: 'Ativar Stop Loss', type: 'checkbox', default: false },
          {
            key: 'slPerc',
            label: 'Stop Loss (%)',
            type: 'number',
            default: 5,
            min: 0.5,
            max: 99,
            step: 0.5,
            showWhen: (p) => Boolean(p.useStopLoss),
          },
        ],
      },
    ],

    simulate(candles, startIdx, endIdx, params, ctx) {
      const { initialCapital, feeRate, daysBetween } = ctx;

      let cash = initialCapital;
      const openPositions = [];
      let totalFees = 0;

      let globalPeak = initialCapital;
      let maxDrawdownPct = 0;

      const equitySeries = [];
      const drawdownSeries = [];
      const trades = [];
      const markers = [];

      const allocFraction = Math.min(1, Math.max(0.01, (Number(params.allocPct) || 50) / 100));

      for (let i = startIdx; i <= endIdx; i++) {
        const bar = candles[i];

        // 1. Avalia saídas apenas de posições abertas em pregões anteriores (zero daytrade)
        for (let pIdx = openPositions.length - 1; pIdx >= 0; pIdx--) {
          const pos = openPositions[pIdx];
          if (pos.entryIdx >= i) continue;

          let exitPrice = null;
          let reason = null;

          if (pos.slPrice !== null && bar.open <= pos.slPrice) {
            exitPrice = bar.open;
            reason = 'Stop Loss';
          } else if (bar.open >= pos.tpPrice) {
            exitPrice = bar.open;
            reason = 'Take Profit';
          } else if (pos.slPrice !== null && bar.low <= pos.slPrice) {
            exitPrice = pos.slPrice;
            reason = 'Stop Loss';
          } else if (bar.high >= pos.tpPrice) {
            exitPrice = pos.tpPrice;
            reason = 'Take Profit';
          }

          if (reason) {
            const grossProceeds = pos.shares * exitPrice;
            const exitFee = grossProceeds * feeRate;
            const netProceeds = grossProceeds - exitFee;
            cash += netProceeds;
            totalFees += exitFee;

            const tradeFees = pos.entryFee + exitFee;
            const grossPnl = grossProceeds - pos.entryCost;
            const netPnl = netProceeds - pos.totalDeployed;

            trades.push({
              id: trades.length + 1,
              entryDate: pos.entryDate,
              exitDate: bar.time,
              entryPrice: pos.entryPrice,
              exitPrice,
              shares: pos.shares,
              allocationPct: pos.allocationPct,
              grossPnl,
              fees: tradeFees,
              netPnl,
              returnPct: (netPnl / pos.totalDeployed) * 100,
              holdingDays: daysBetween(pos.entryDate, bar.time),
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

            openPositions.splice(pIdx, 1);
          }
        }

        // 2. Novo sinal no fechamento: permite entrar mesmo com posições já abertas
        const dropFromOpenPct = bar.open > 0 ? ((bar.open - bar.close) / bar.open) * 100 : 0;
        if (dropFromOpenPct >= params.dropPct && bar.close > 0 && cash > 0) {
          const desiredCapital = initialCapital * allocFraction;
          const capitalToDeploy = Math.min(cash, desiredCapital);

          if (capitalToDeploy > 0) {
            const entryCost = capitalToDeploy / (1 + feeRate);
            const entryFee = capitalToDeploy - entryCost;
            const shares = entryCost / bar.close;

            cash -= capitalToDeploy;
            totalFees += entryFee;

            openPositions.push({
              entryIdx: i,
              entryDate: bar.time,
              entryPrice: bar.close,
              shares,
              entryCost,
              entryFee,
              totalDeployed: capitalToDeploy,
              allocationPct: (capitalToDeploy / initialCapital) * 100,
              tpPrice: bar.close * (1 + params.tpPerc / 100),
              slPrice:
                params.useStopLoss && params.slPerc > 0
                  ? bar.close * (1 - params.slPerc / 100)
                  : null,
            });

            markers.push({
              time: bar.time,
              position: 'belowBar',
              color: '#0B6E4F',
              shape: 'arrowUp',
              text: `C -${dropFromOpenPct.toFixed(1)}%`,
            });
          }
        }

        const positionsValue = openPositions.reduce((acc, p) => acc + p.shares * bar.close, 0);
        const dayEquity = cash + positionsValue;
        if (dayEquity > globalPeak) globalPeak = dayEquity;
        const ddPct = globalPeak > 0 ? ((dayEquity - globalPeak) / globalPeak) * 100 : 0;
        if (Math.abs(ddPct) > maxDrawdownPct) maxDrawdownPct = Math.abs(ddPct);

        equitySeries.push({ time: bar.time, value: dayEquity });
        drawdownSeries.push({ time: bar.time, value: ddPct });
      }

      const lastBar = candles[endIdx];
      for (const pos of openPositions) {
        const markValue = pos.shares * lastBar.close;
        const estExitFee = markValue * feeRate;
        const netPnl = markValue - estExitFee - pos.totalDeployed;
        trades.push({
          id: trades.length + 1,
          entryDate: pos.entryDate,
          exitDate: lastBar.time,
          entryPrice: pos.entryPrice,
          exitPrice: lastBar.close,
          shares: pos.shares,
          allocationPct: pos.allocationPct,
          grossPnl: markValue - pos.entryCost,
          fees: pos.entryFee,
          netPnl,
          returnPct: (netPnl / pos.totalDeployed) * 100,
          holdingDays: daysBetween(pos.entryDate, lastBar.time),
          exitReason: 'Em aberto',
          isOpen: true,
        });
      }

      return {
        equitySeries,
        drawdownSeries,
        maxDrawdownPct,
        trades,
        hasOpenTrade: openPositions.length > 0,
        totalFees,
        markers,
        drawdownNote: params.useStopLoss ? `SL ativo (-${params.slPerc}%)` : 'Sem Stop Loss',
        priceOverlays: [],
        markerLegend: 'C = Compra no fechamento / TP = Alvo atingido / SL = Stop Loss',
        oscillator: null,
      };
    },
  },
];
                     

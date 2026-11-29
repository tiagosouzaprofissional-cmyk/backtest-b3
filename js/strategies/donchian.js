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

export const donchianStrategy = {
  id: 'donchian-ema200',
  name: 'Rompimento Donchian com filtro EMA e controle de risco',
  defaults: DONCHIAN_DEFAULTS,

  /**
   * Pré-calcula todos os indicadores sobre o histórico completo antes do recorte de datas.
   */
  prepare(candles, params) {
    const closes = candles.map((c) => c.close);
    return {
      ema: computeEMA(closes, params.emaPeriod),
      donchianHigh: computeDonchianHigh(closes, params.entryPeriod),
      donchianLow: computeDonchianLow(closes, params.exitPeriod),
      atr: computeATR(candles, params.atrPeriod),
    };
  },

  /**
   * Avalia condição de entrada (long-only) no fechamento do candle `i`.
   */
  shouldEnter(i, candles, ind, state) {
    if (state.breakerActive) return false;
    const close = candles[i].close;
    const highBand = ind.donchianHigh[i];
    const emaVal = ind.ema[i];
    if (highBand === null || emaVal === null) return false;
    return close > highBand && close > emaVal;
  },

  /**
   * Calcula a fração de capital (0..1) a alocar na entrada.
   */
  positionFraction(i, candles, ind, params) {
    if (params.sizingMode !== 'atr') return 1;
    const atrVal = ind.atr[i];
    const close = candles[i].close;
    if (!atrVal || atrVal <= 0 || close <= 0) return 1;
    const riskFraction = Math.max(0.001, params.atrRiskPct / 100);
    const atrPct = atrVal / close;
    return Math.min(1, riskFraction / atrPct);
  },

  /**
   * Verifica se há sinal de saída no fechamento do candle `i` (excluindo circuit breaker, tratado no motor).
   * Retorna o motivo da saída ou null.
   */
  exitReason(i, candles, ind, position, params) {
    const close = candles[i].close;

    if (params.trailingStopPct > 0) {
      const stopLevel = position.highestClose * (1 - params.trailingStopPct / 100);
      if (close <= stopLevel) {
        return 'Trailing Stop';
      }
    }

    const lowBand = ind.donchianLow[i];
    if (lowBand !== null && close <= lowBand) {
      return 'Donchian';
    }

    return null;
  },

  /**
   * Regra de rearme do Circuit Breaker: preço fecha abaixo da EMA e depois volta a fechar acima.
   */
  updateBreakerReset(i, candles, ind, state) {
    const emaVal = ind.ema[i];
    if (emaVal === null) return false;
    const close = candles[i].close;

    if (close < emaVal) {
      state.breakerSawBelowEma = true;
      return false;
    }
    if (state.breakerSawBelowEma && close > emaVal) {
      state.breakerActive = false;
      state.breakerSawBelowEma = false;
      return true;
    }
    return false;
  },
};

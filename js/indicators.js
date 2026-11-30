/**
 * Média Móvel Exponencial (EMA) inicializada pela SMA dos primeiros `period` valores válidos.
 * Aceita séries com `null` no aquecimento (ex.: EMA calculada sobre RSI).
 */
export function computeEMA(values, period) {
  const n = values.length;
  const out = new Array(n).fill(null);
  const p = Math.max(1, Math.floor(period));

  let firstValid = -1;
  for (let i = 0; i < n; i++) {
    if (values[i] !== null && values[i] !== undefined && Number.isFinite(values[i])) {
      firstValid = i;
      break;
    }
  }
  if (firstValid === -1 || n - firstValid < p) return out;

  let sum = 0;
  for (let i = firstValid; i < firstValid + p; i++) {
    sum += values[i];
  }
  let prev = sum / p;
  const seedIdx = firstValid + p - 1;
  out[seedIdx] = prev;

  const k = 2 / (p + 1);
  for (let i = seedIdx + 1; i < n; i++) {
    const val = values[i];
    if (val === null || val === undefined || !Number.isFinite(val)) {
      out[i] = prev;
      continue;
    }
    prev = val * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/**
 * Índice de Força Relativa (RSI) usando média de Wilder (RMA), equivalente a `ta.rsi(close, period)` no Pine Script.
 */
export function computeRSI(closes, period = 14) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  const p = Math.max(1, Math.floor(period));
  if (n <= p) return out;

  let sumGain = 0;
  let sumLoss = 0;
  for (let i = 1; i <= p; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) sumGain += diff;
    else sumLoss += -diff;
  }

  let avgGain = sumGain / p;
  let avgLoss = sumLoss / p;
  out[p] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = p + 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;

    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;

    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/**
 * Maior fechamento dos `period` candles ANTERIORES (exclui o candle atual para evitar look-ahead).
 */
export function computeDonchianHigh(closes, period) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  const p = Math.max(1, Math.floor(period));
  if (n <= p) return out;

  for (let i = p; i < n; i++) {
    let maxVal = -Infinity;
    for (let j = i - p; j < i; j++) {
      if (closes[j] > maxVal) maxVal = closes[j];
    }
    out[i] = maxVal;
  }
  return out;
}

/**
 * Menor fechamento dos `period` candles ANTERIORES (exclui o candle atual para evitar look-ahead).
 */
export function computeDonchianLow(closes, period) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  const p = Math.max(1, Math.floor(period));
  if (n <= p) return out;

  for (let i = p; i < n; i++) {
    let minVal = Infinity;
    for (let j = i - p; j < i; j++) {
      if (closes[j] < minVal) minVal = closes[j];
    }
    out[i] = minVal;
  }
  return out;
}

/**
 * Average True Range (Wilder RMA) sobre candles OHLC.
 */
export function computeATR(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  const p = Math.max(1, Math.floor(period));
  if (n <= p) return out;

  const tr = new Array(n).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const prevC = candles[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
  }

  let sum = 0;
  for (let i = 1; i <= p; i++) {
    sum += tr[i];
  }
  let prevAtr = sum / p;
  out[p] = prevAtr;

  for (let i = p + 1; i < n; i++) {
    prevAtr = (prevAtr * (p - 1) + tr[i]) / p;
    out[i] = prevAtr;
  }
  return out;
}

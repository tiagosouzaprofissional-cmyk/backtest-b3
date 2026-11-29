/**
 * Média Móvel Exponencial (EMA) inicializada pela SMA dos primeiros `period` valores.
 */
export function computeEMA(closes, period) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  const p = Math.max(1, Math.floor(period));
  if (n < p) return out;

  let sum = 0;
  for (let i = 0; i < p; i++) {
    sum += closes[i];
  }
  let prev = sum / p;
  out[p - 1] = prev;

  const k = 2 / (p + 1);
  for (let i = p; i < n; i++) {
    prev = closes[i] * k + prev * (1 - k);
    out[i] = prev;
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

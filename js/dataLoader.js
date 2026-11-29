const tickerCache = new Map();
let indexCache = null;

/**
 * Converte candles compactos [date, o, h, l, c, v] em objetos nomeados.
 */
function parseCandles(rawCandles) {
  if (!Array.isArray(rawCandles)) return [];
  return rawCandles
    .filter((row) => Array.isArray(row) && row.length >= 5)
    .map((row) => ({
      time: row[0],
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5] ?? 0),
    }));
}

export async function loadIndex() {
  if (indexCache) return indexCache;
  const response = await fetch('./data/index.json', { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`Falha ao carregar data/index.json (HTTP ${response.status}).`);
  }
  const json = await response.json();
  if (!json || !Array.isArray(json.tickers) || json.tickers.length === 0) {
    throw new Error('O arquivo data/index.json não contém ativos válidos.');
  }
  indexCache = json;
  return indexCache;
}

export async function loadTickerData(ticker) {
  if (tickerCache.has(ticker)) {
    return tickerCache.get(ticker);
  }
  const safeTicker = encodeURIComponent(ticker);
  const response = await fetch(`./data/${safeTicker}.json`, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`Não foi possível carregar o histórico de ${ticker} (HTTP ${response.status}).`);
  }
  const json = await response.json();
  const parsed = {
    ticker: json.ticker || ticker,
    name: json.name || ticker,
    type: json.type || 'Ação',
    updatedAt: json.updatedAt || '',
    candles: parseCandles(json.candles),
  };
  if (parsed.candles.length === 0) {
    throw new Error(`Histórico vazio para ${ticker}.`);
  }
  tickerCache.set(ticker, parsed);
  return parsed;
}

import { TIMEFRAME_MS } from './markets.js';
import { resampleCandles, generateMultiTimeframeSimulated } from './simulator.js';

const REST_BASE = 'https://data-api.binance.vision/api/v3';

async function fetchRawKlines(symbol, interval, limit = 500, endTime = null) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    let url = `${REST_BASE}/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
    if (endTime != null) {
      url += `&endTime=${endTime}`;
    }
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    return raw.map((k) => ({
      time: Number(k[0]),
      open: parseFloat(k[1]),
      high: parseFloat(k[2]),
      low: parseFloat(k[3]),
      close: parseFloat(k[4]),
      volume: parseFloat(k[5]),
    }));
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchBinanceKlines(symbol, interval = '1h', limit = 300) {
  if (interval === '45m') {
    const raw15 = await fetchRawKlines(symbol, '15m', Math.min(limit * 3 + 3, 1000));
    const agg = resampleCandles(raw15, TIMEFRAME_MS['45m']);
    return agg.slice(-limit);
  }
  return fetchRawKlines(symbol, interval, Math.min(limit, 1000));
}

export async function fetchBinanceKlinesPaginated(symbol, interval, totalLimit = 2000) {
  const batchSize = 1000;
  const batches = Math.ceil(totalLimit / batchSize);
  let all = [];
  let endTime = null;

  for (let b = 0; b < batches; b++) {
    const need = Math.min(batchSize, totalLimit - all.length);
    if (need <= 0) break;
    const chunk = await fetchRawKlines(symbol, interval, need, endTime);
    if (!chunk.length) break;
    all = chunk.concat(all);
    endTime = chunk[0].time - 1;
    if (chunk.length < need) break;
  }

  // Deduplicate by timestamp & sort ascending
  const seen = new Map();
  for (const c of all) seen.set(c.time, c);
  return Array.from(seen.values()).sort((a, b) => a.time - b.time);
}

const mtfCache = new Map();

export async function fetchMultiTimeframeData(market, forceRefresh = false) {
  const cached = mtfCache.get(market.symbol);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 45_000) {
    return cached.data;
  }

  if (market.live) {
    try {
      const [raw15m, candles5m, candles1m] = await Promise.all([
        fetchRawKlines(market.symbol, '15m', 1000),
        fetchBinanceKlinesPaginated(market.symbol, '5m', 1500),
        fetchBinanceKlinesPaginated(market.symbol, '1m', 3000),
      ]);
      const candles45m = resampleCandles(raw15m, TIMEFRAME_MS['45m']);
      if (candles45m.length >= 65 && candles5m.length >= 100 && candles1m.length >= 100) {
        const data = { candles45m, candles5m, candles1m, source: 'binance' };
        mtfCache.set(market.symbol, { data, fetchedAt: Date.now() });
        return data;
      }
    } catch {
      // Fallback to coherent multi-TF simulation
    }
  }

  const simData = generateMultiTimeframeSimulated(market);
  mtfCache.set(market.symbol, { data: simData, fetchedAt: Date.now() });
  return simData;
}

export async function fetchBinanceTickers(symbols) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const query = encodeURIComponent(JSON.stringify(symbols));
    const url = `${REST_BASE}/ticker/24hr?symbols=${query}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = await res.json();
    const map = {};
    for (const item of arr) {
      map[item.symbol] = {
        price: parseFloat(item.lastPrice),
        changePct: parseFloat(item.priceChangePercent),
        high: parseFloat(item.highPrice),
        low: parseFloat(item.lowPrice),
        volume: parseFloat(item.quoteVolume),
      };
    }
    return map;
  } finally {
    clearTimeout(timeout);
  }
}

export function subscribeBinanceKline(symbol, interval, onCandle, onStatus) {
  let stopped = false;
  let timer = null;

  onStatus?.('live', 'Binance Live');

  const poll = async () => {
    if (stopped) return;
    try {
      const latest = await fetchBinanceKlines(symbol, interval, 3);
      if (!stopped && latest.length > 0) {
        onCandle(latest[latest.length - 1]);
        onStatus?.('live', 'Binance Live');
      }
    } catch {
      if (!stopped) onStatus?.('sim', 'Reconnecting...');
    } finally {
      if (!stopped) {
        timer = setTimeout(poll, 2500);
      }
    }
  };

  timer = setTimeout(poll, 2000);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

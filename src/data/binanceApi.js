import { TIMEFRAME_MS, getMarket } from './markets.js';
import { resampleCandles, generateMultiTimeframeSimulated } from './simulator.js';
import { fetchYahooMultiTimeframe } from './yahooApi.js';

const SPOT_BASE = 'https://data-api.binance.vision/api/v3';
const FUTURES_BASE = 'https://fapi.binance.com/fapi/v1';

function resolveEndpoint(symbolOrMarket) {
  const market = typeof symbolOrMarket === 'string' ? getMarket(symbolOrMarket) : symbolOrMarket;
  const isFutures = market?.marketType === 'futures' || String(market?.symbol || symbolOrMarket).endsWith('.P');
  const apiSymbol = market?.apiSymbol || String(symbolOrMarket).replace(/\.P$/, '');
  return {
    base: isFutures ? FUTURES_BASE : SPOT_BASE,
    apiSymbol,
    isFutures,
    label: isFutures ? 'Binance Futures' : 'Binance Spot',
  };
}

async function fetchRawKlines(symbolOrMarket, interval, limit = 1000, endTime = null) {
  const { base, apiSymbol } = resolveEndpoint(symbolOrMarket);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    let url = `${base}/klines?symbol=${encodeURIComponent(apiSymbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
    if (endTime != null) {
      url += `&endTime=${Math.floor(endTime)}`;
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

export async function fetchBinanceKlinesPaginated(symbolOrMarket, interval = '5m', totalLimit = 3000, endTime = null) {
  if (interval === '45m') {
    const raw15 = await fetchBinanceKlinesPaginated(symbolOrMarket, '15m', totalLimit * 3 + 6, endTime);
    const agg = resampleCandles(raw15, TIMEFRAME_MS['45m']);
    return agg.slice(-totalLimit);
  }

  const stepMs = TIMEFRAME_MS[interval] || TIMEFRAME_MS['5m'];
  const batchSize = 1000;
  const overlapBars = 4;
  const effectiveStep = batchSize - overlapBars;
  const totalBatches = Math.max(1, Math.ceil(totalLimit / effectiveStep));
  const anchorEnd = endTime != null ? Math.floor(endTime) : Date.now();

  const endTimes = [];
  for (let b = 0; b < totalBatches; b++) {
    const et = b === 0 && endTime == null ? null : anchorEnd - b * effectiveStep * stepMs;
    if (et != null && et <= 1483228800000) break;
    endTimes.push(et);
  }

  const WAVE = 6;
  const seen = new Map();

  for (let i = 0; i < endTimes.length; i += WAVE) {
    const slice = endTimes.slice(i, i + WAVE);
    const results = await Promise.all(
      slice.map((et) =>
        fetchRawKlines(symbolOrMarket, interval, batchSize, et).catch(() => [])
      )
    );

    let anyNonEmpty = false;
    for (const chunk of results) {
      if (chunk.length > 0) anyNonEmpty = true;
      for (const c of chunk) {
        if (endTime == null || c.time <= anchorEnd) {
          seen.set(c.time, c);
        }
      }
    }
    if (!anyNonEmpty) break;
  }

  const sorted = Array.from(seen.values()).sort((a, b) => a.time - b.time);
  return sorted.length > totalLimit ? sorted.slice(-totalLimit) : sorted;
}

export async function fetchBinanceKlines(symbolOrMarket, interval = '1h', limit = 3000) {
  if (limit <= 1000 && interval !== '45m') {
    return fetchRawKlines(symbolOrMarket, interval, limit);
  }
  return fetchBinanceKlinesPaginated(symbolOrMarket, interval, limit, null);
}

export async function fetchOlderBinanceKlines(symbolOrMarket, interval, beforeTime, count = 4000) {
  return fetchBinanceKlinesPaginated(symbolOrMarket, interval, count, beforeTime - 1);
}

const mtfCache = new Map();

export async function fetchMultiTimeframeData(market, forceRefresh = false) {
  const cached = mtfCache.get(market.symbol);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 60_000) {
    return cached.data;
  }

  if (market.live && market.provider === 'yahoo') {
    try {
      const data = await fetchYahooMultiTimeframe(market.apiSymbol);
      if (data.candles45m.length >= 65 && data.candles5m.length >= 100 && data.candles1m.length >= 100) {
        mtfCache.set(market.symbol, { data, fetchedAt: Date.now() });
        return data;
      }
    } catch {
      // Fallback to coherent multi-TF simulation
    }
  } else if (market.live) {
    try {
      // 45m: 6,000 nến 15m -> ~2,000 nến 45m (~62 ngày / 2 tháng)
      // 5m:  12,000 nến 5m (~42 ngày / 1.4 tháng)
      // 1m:  18,000 nến 1m (~12.5 ngày chi tiết từng phút)
      const [raw15m, candles5m, candles1m] = await Promise.all([
        fetchBinanceKlinesPaginated(market, '15m', 6000),
        fetchBinanceKlinesPaginated(market, '5m', 12000),
        fetchBinanceKlinesPaginated(market, '1m', 18000),
      ]);
      const candles45m = resampleCandles(raw15m, TIMEFRAME_MS['45m']);
      if (candles45m.length >= 65 && candles5m.length >= 100 && candles1m.length >= 100) {
        const ep = resolveEndpoint(market);
        const data = {
          candles45m,
          candles5m,
          candles1m,
          source: ep.isFutures ? 'binance_futures' : 'binance_spot',
        };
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

export async function fetchBinanceTickers(markets) {
  const binanceMarkets = markets.filter((m) => m.live && m.provider !== 'yahoo');
  const spotMarkets = binanceMarkets.filter((m) => m.marketType !== 'futures');
  const futMarkets = binanceMarkets.filter((m) => m.marketType === 'futures');
  const map = {};

  const jobs = [];

  if (spotMarkets.length) {
    jobs.push(
      (async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const syms = spotMarkets.map((m) => m.apiSymbol || m.symbol);
          const url = `${SPOT_BASE}/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`;
          const res = await fetch(url, { signal: controller.signal });
          if (!res.ok) return;
          const arr = await res.json();
          for (const item of arr) {
            const matched = spotMarkets.find((m) => (m.apiSymbol || m.symbol) === item.symbol);
            if (!matched) continue;
            map[matched.symbol] = {
              price: parseFloat(item.lastPrice),
              changePct: parseFloat(item.priceChangePercent),
              high: parseFloat(item.highPrice),
              low: parseFloat(item.lowPrice),
              volume: parseFloat(item.quoteVolume),
            };
          }
        } catch {
          // ignore
        } finally {
          clearTimeout(timeout);
        }
      })()
    );
  }

  if (futMarkets.length) {
    jobs.push(
      Promise.all(
        futMarkets.map(async (m) => {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 5000);
          try {
            const url = `${FUTURES_BASE}/ticker/24hr?symbol=${encodeURIComponent(m.apiSymbol)}`;
            const res = await fetch(url, { signal: controller.signal });
            if (!res.ok) return;
            const item = await res.json();
            map[m.symbol] = {
              price: parseFloat(item.lastPrice),
              changePct: parseFloat(item.priceChangePercent),
              high: parseFloat(item.highPrice),
              low: parseFloat(item.lowPrice),
              volume: parseFloat(item.quoteVolume),
            };
          } catch {
            // ignore
          } finally {
            clearTimeout(timeout);
          }
        })
      )
    );
  }

  await Promise.all(jobs);
  return map;
}

export function subscribeBinanceKline(symbolOrMarket, interval, onCandle, onStatus) {
  let stopped = false;
  let timer = null;
  const ep = resolveEndpoint(symbolOrMarket);

  onStatus?.('live', ep.label);

  const poll = async () => {
    if (stopped) return;
    try {
      const latest = await fetchBinanceKlines(symbolOrMarket, interval, 3);
      if (!stopped && latest.length > 0) {
        onCandle(latest[latest.length - 1]);
        onStatus?.('live', ep.label);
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

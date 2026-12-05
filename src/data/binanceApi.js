import { TIMEFRAME_MS } from './markets.js';
import { resampleCandles, generateMultiTimeframeSimulated } from './simulator.js';

const REST_BASE = 'https://data-api.binance.vision/api/v3';

async function fetchRawKlines(symbol, interval, limit = 1000, endTime = null) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    let url = `${REST_BASE}/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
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

/**
 * Tải phân trang song song theo từng đợt (wave) để lấy hàng nghìn nến nhanh (~300-700ms).
 * Tự động hỗ trợ khung 45m bằng cách tải nến 15m và ghép chuẩn.
 */
export async function fetchBinanceKlinesPaginated(symbol, interval = '5m', totalLimit = 3000, endTime = null) {
  if (interval === '45m') {
    const raw15 = await fetchBinanceKlinesPaginated(symbol, '15m', totalLimit * 3 + 6, endTime);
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
    if (et != null && et <= 1483228800000) break; // Trước năm 2017 (trước khi Binance hoạt động)
    endTimes.push(et);
  }

  // Chạy song song từng wave tối đa 4 request để tải siêu nhanh mà vẫn an toàn rate-limit
  const WAVE = 4;
  const seen = new Map();

  for (let i = 0; i < endTimes.length; i += WAVE) {
    const slice = endTimes.slice(i, i + WAVE);
    const results = await Promise.all(
      slice.map((et) =>
        fetchRawKlines(symbol, interval, batchSize, et).catch(() => [])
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

export async function fetchBinanceKlines(symbol, interval = '1h', limit = 3000) {
  if (limit <= 1000 && interval !== '45m') {
    return fetchRawKlines(symbol, interval, limit);
  }
  return fetchBinanceKlinesPaginated(symbol, interval, limit, null);
}

/**
 * Tải thêm dữ liệu quá khứ cũ hơn `beforeTime` khi người dùng kéo chart sang trái.
 */
export async function fetchOlderBinanceKlines(symbol, interval, beforeTime, count = 2000) {
  return fetchBinanceKlinesPaginated(symbol, interval, count, beforeTime - 1);
}

const mtfCache = new Map();

export async function fetchMultiTimeframeData(market, forceRefresh = false) {
  const cached = mtfCache.get(market.symbol);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 60_000) {
    return cached.data;
  }

  if (market.live) {
    try {
      // 45m: 3,000 nến 15m -> ~1,000 nến 45m (~31 ngày)
      // 5m:  4,000 nến 5m (~14 ngày)
      // 1m:  6,000 nến 1m (~4.2 ngày chi tiết từng phút)
      const [raw15m, candles5m, candles1m] = await Promise.all([
        fetchBinanceKlinesPaginated(market.symbol, '15m', 3000),
        fetchBinanceKlinesPaginated(market.symbol, '5m', 4000),
        fetchBinanceKlinesPaginated(market.symbol, '1m', 6000),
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

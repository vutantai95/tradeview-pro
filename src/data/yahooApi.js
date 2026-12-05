import { TIMEFRAME_MS } from './markets.js';
import { resampleCandles } from './simulator.js';

const IS_BROWSER = typeof window !== 'undefined';

function buildChartUrl(yahooSymbol, params) {
  const qs = new URLSearchParams(params).toString();
  const encoded = encodeURIComponent(yahooSymbol);
  if (IS_BROWSER) {
    return `/api/yahoo/v8/finance/chart/${encoded}?${qs}`;
  }
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?${qs}`;
}

async function fetchYahooChart(yahooSymbol, params) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const url = buildChartUrl(yahooSymbol, params);
    const headers = IS_BROWSER
      ? {}
      : {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        };
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) throw new Error('Yahoo empty result');

    const timestamps = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    const opens = quote.open || [];
    const highs = quote.high || [];
    const lows = quote.low || [];
    const closes = quote.close || [];
    const volumes = quote.volume || [];

    const candles = [];
    for (let i = 0; i < timestamps.length; i++) {
      const o = opens[i];
      const h = highs[i];
      const l = lows[i];
      const c = closes[i];
      if (o == null || h == null || l == null || c == null) continue;
      if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
      candles.push({
        time: Number(timestamps[i]) * 1000,
        open: Number(o),
        high: Number(h),
        low: Number(l),
        close: Number(c),
        volume: Number(volumes[i] || 0),
      });
    }

    return {
      candles,
      meta: result.meta || {},
    };
  } finally {
    clearTimeout(timeout);
  }
}

function mapIntervalAndRange(interval) {
  switch (interval) {
    case '1m':
      return { yInterval: '1m', range: '7d', resampleMs: null };
    case '5m':
      return { yInterval: '5m', range: '60d', resampleMs: null };
    case '15m':
      return { yInterval: '15m', range: '60d', resampleMs: null };
    case '45m':
      return { yInterval: '15m', range: '60d', resampleMs: TIMEFRAME_MS['45m'] };
    case '1h':
      return { yInterval: '60m', range: '730d', resampleMs: null };
    case '4h':
      return { yInterval: '60m', range: '730d', resampleMs: TIMEFRAME_MS['4h'] };
    case '1d':
      return { yInterval: '1d', range: 'max', resampleMs: null };
    case '1w':
      return { yInterval: '1wk', range: 'max', resampleMs: null };
    default:
      return { yInterval: '5m', range: '60d', resampleMs: null };
  }
}

/**
 * Tải tối đa ~28 ngày dữ liệu 1m từ Yahoo Finance bằng 4 block 7 ngày chạy song song
 * (mức trần lịch sử 1m mà Yahoo Finance cung cấp là ~30 ngày gần nhất).
 */
async function fetchYahoo1mDeep(yahooSymbol) {
  const nowSec = Math.floor(Date.now() / 1000);
  const sevenDays = 7 * 86400;

  const chunks = await Promise.all([
    fetchYahooChart(yahooSymbol, { interval: '1m', range: '7d', includePrePost: 'true' }).catch(() => ({ candles: [] })),
    fetchYahooChart(yahooSymbol, {
      interval: '1m',
      period1: String(nowSec - 14 * 86400),
      period2: String(nowSec - sevenDays),
      includePrePost: 'true',
    }).catch(() => ({ candles: [] })),
    fetchYahooChart(yahooSymbol, {
      interval: '1m',
      period1: String(nowSec - 21 * 86400),
      period2: String(nowSec - 14 * 86400),
      includePrePost: 'true',
    }).catch(() => ({ candles: [] })),
    fetchYahooChart(yahooSymbol, {
      interval: '1m',
      period1: String(nowSec - 28 * 86400),
      period2: String(nowSec - 21 * 86400),
      includePrePost: 'true',
    }).catch(() => ({ candles: [] })),
  ]);

  const seen = new Map();
  for (const ch of chunks) {
    for (const c of ch.candles || []) {
      seen.set(c.time, c);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.time - b.time);
}

export async function fetchYahooKlines(yahooSymbol, interval = '5m') {
  if (interval === '1m') {
    return fetchYahoo1mDeep(yahooSymbol);
  }
  const { yInterval, range, resampleMs } = mapIntervalAndRange(interval);
  const { candles } = await fetchYahooChart(yahooSymbol, {
    interval: yInterval,
    range,
    includePrePost: 'true',
  });
  if (resampleMs) {
    return resampleCandles(candles, resampleMs);
  }
  return candles;
}

/**
 * Tải thêm nến quá khứ trước `beforeTime` cho các khung hỗ trợ range dài (1h, 4h, 1d, 1w, hoặc 1m trong vòng 30 ngày).
 */
export async function fetchOlderYahooKlines(yahooSymbol, interval, beforeTime) {
  const { yInterval, resampleMs } = mapIntervalAndRange(interval);
  const endSec = Math.floor((beforeTime - 1000) / 1000);

  let spanSec;
  if (yInterval === '1m') spanSec = 7 * 86400;
  else if (yInterval === '5m' || yInterval === '15m') spanSec = 30 * 86400;
  else if (yInterval === '60m') spanSec = 365 * 86400;
  else spanSec = 5 * 365 * 86400;

  // Yahoo giới hạn dữ liệu 1m trong ~30 ngày gần nhất và 5m/15m trong ~60 ngày gần nhất
  const nowSec = Math.floor(Date.now() / 1000);
  if (yInterval === '1m' && nowSec - endSec > 29 * 86400) return [];
  if ((yInterval === '5m' || yInterval === '15m') && nowSec - endSec > 59 * 86400) return [];

  const startSec = Math.max(0, endSec - spanSec);
  const { candles } = await fetchYahooChart(yahooSymbol, {
    interval: yInterval,
    period1: String(startSec),
    period2: String(endSec),
    includePrePost: 'true',
  });
  const out = resampleMs ? resampleCandles(candles, resampleMs) : candles;
  return out.filter((c) => c.time < beforeTime);
}

/**
 * Tải đồng bộ dữ liệu đa khung 45m / 5m / 1m tối đa từ Yahoo Finance:
 * - 15m (60 ngày) -> ghép chuẩn ra ~1,550 nến 45m
 * - 5m (60 ngày) -> ~13,500+ nến 5m
 * - 1m (28 ngày, 4 block x 7 ngày song song) -> ~22,000+ nến 1m
 */
export async function fetchYahooMultiTimeframe(yahooSymbol) {
  const [res15m, res5m, candles1m] = await Promise.all([
    fetchYahooChart(yahooSymbol, { interval: '15m', range: '60d', includePrePost: 'true' }),
    fetchYahooChart(yahooSymbol, { interval: '5m', range: '60d', includePrePost: 'true' }),
    fetchYahoo1mDeep(yahooSymbol),
  ]);

  const candles5m = res5m.candles || [];
  const candles45m = resampleCandles(res15m.candles || [], TIMEFRAME_MS['45m']);

  return {
    candles45m,
    candles5m,
    candles1m,
    source: 'yahoo',
  };
}

export async function fetchYahooTickers(markets) {
  const yahooMarkets = markets.filter((m) => m.live && m.provider === 'yahoo');
  const map = {};
  if (!yahooMarkets.length) return map;

  await Promise.all(
    yahooMarkets.map(async (m) => {
      try {
        const { candles, meta } = await fetchYahooChart(m.apiSymbol, {
          interval: '5m',
          range: '1d',
          includePrePost: 'true',
        });
        const last = candles[candles.length - 1];
        const price = meta.regularMarketPrice ?? last?.close;
        const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? candles[0]?.open ?? price;
        const changePct = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;

        let hi = meta.regularMarketDayHigh ?? -Infinity;
        let lo = meta.regularMarketDayLow ?? Infinity;
        let vol = meta.regularMarketVolume ?? 0;
        if (!Number.isFinite(hi) || !Number.isFinite(lo)) {
          hi = -Infinity;
          lo = Infinity;
          for (const c of candles) {
            if (c.high > hi) hi = c.high;
            if (c.low < lo) lo = c.low;
          }
        }
        if (!vol) {
          vol = candles.reduce((acc, c) => acc + c.volume, 0);
        }

        if (price != null) {
          map[m.symbol] = {
            price: Number(price),
            changePct: Number(changePct),
            high: Number.isFinite(hi) ? Number(hi) : Number(price),
            low: Number.isFinite(lo) ? Number(lo) : Number(price),
            volume: Number(vol),
          };
        }
      } catch {
        // ignore single ticker failure
      }
    })
  );

  return map;
}

export function subscribeYahooKline(yahooSymbol, interval, onCandle, onStatus) {
  let stopped = false;
  let timer = null;
  const { yInterval, resampleMs } = mapIntervalAndRange(interval);

  onStatus?.('live', 'Yahoo Live');

  const poll = async () => {
    if (stopped) return;
    try {
      const { candles } = await fetchYahooChart(yahooSymbol, {
        interval: yInterval,
        range: yInterval === '1d' || yInterval === '1wk' ? '5d' : '1d',
        includePrePost: 'true',
      });
      const out = resampleMs ? resampleCandles(candles, resampleMs) : candles;
      if (!stopped && out.length > 0) {
        onCandle(out[out.length - 1]);
        onStatus?.('live', 'Yahoo Live');
      }
    } catch {
      if (!stopped) onStatus?.('sim', 'Reconnecting...');
    } finally {
      if (!stopped) {
        timer = setTimeout(poll, 5000);
      }
    }
  };

  timer = setTimeout(poll, 4500);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

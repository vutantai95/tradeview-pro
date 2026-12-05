import { TIMEFRAME_MS } from './markets.js';

function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function resampleCandles(candles, targetMs) {
  if (!candles || candles.length === 0) return [];
  const buckets = new Map();
  for (const c of candles) {
    const bucketTime = Math.floor(c.time / targetMs) * targetMs;
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    } else {
      if (c.high > existing.high) existing.high = c.high;
      if (c.low < existing.low) existing.low = c.low;
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

export function generateSimulatedCandles(market, timeframe = '1h', count = 2500) {
  const stepMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['1h'];
  const now = Math.floor(Date.now() / stepMs) * stepMs;
  const rand = seededRandom(hashString(`${market.symbol}_${timeframe}`));

  const tfScale = Math.sqrt(stepMs / TIMEFRAME_MS['1h']);
  const vol = market.volatility * Math.min(Math.max(tfScale, 0.2), 3.2);

  const returns = new Float64Array(count);
  let trend = (rand() - 0.5) * vol * 0.4;
  let regimeLen = 28;
  for (let i = 0; i < count; i++) {
    if (i % regimeLen === 0) {
      trend = (rand() - 0.5) * vol * 0.55;
      regimeLen = 20 + Math.floor(rand() * 45);
    }
    const u1 = Math.max(rand(), 1e-6);
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    returns[i] = trend + z * vol * 0.65;
  }

  const prices = new Float64Array(count + 1);
  prices[0] = 1;
  for (let i = 0; i < count; i++) {
    prices[i + 1] = prices[i] * Math.exp(returns[i]);
  }
  const scaleFactor = market.basePrice / prices[count];

  const candles = new Array(count);
  for (let i = 0; i < count; i++) {
    const time = now - (count - 1 - i) * stepMs;
    const open = prices[i] * scaleFactor;
    const close = prices[i + 1] * scaleFactor;
    const bodyHi = Math.max(open, close);
    const bodyLo = Math.min(open, close);
    const wickUp = bodyHi * (rand() * vol * 0.72);
    const wickDn = bodyLo * (rand() * vol * 0.72);
    const high = bodyHi + wickUp;
    const low = Math.max(bodyLo - wickDn, bodyLo * 0.92);
    const baseVol = (market.basePrice > 1000 ? 450 : 18500) * (0.4 + rand() * 1.9);
    const volume = baseVol * (1 + (Math.abs(close - open) / Math.max(open, 1e-6)) * 40);

    candles[i] = { time, open, high, low, close, volume };
  }

  return candles;
}

/**
 * Sinh thêm nến quá khứ nối liền mạch trước oldestCandle cho thao tác kéo trái vô hạn.
 */
export function generateOlderSimulatedCandles(market, timeframe, oldestCandle, count = 1500) {
  if (!oldestCandle) return [];
  const stepMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['1h'];
  const rand = seededRandom(hashString(`${market.symbol}_${timeframe}_${oldestCandle.time}`));

  const tfScale = Math.sqrt(stepMs / TIMEFRAME_MS['1h']);
  const vol = market.volatility * Math.min(Math.max(tfScale, 0.2), 3.2);

  const returns = new Float64Array(count);
  let trend = (rand() - 0.5) * vol * 0.35;
  let regimeLen = 30;
  for (let i = 0; i < count; i++) {
    if (i % regimeLen === 0) {
      trend = (rand() - 0.5) * vol * 0.5;
      regimeLen = 22 + Math.floor(rand() * 48);
    }
    const u1 = Math.max(rand(), 1e-6);
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    returns[i] = trend + z * vol * 0.65;
  }

  // Neo giá đóng cửa cuối cùng trùng khớp với giá mở cửa của oldestCandle
  const prices = new Float64Array(count + 1);
  prices[count] = oldestCandle.open;
  for (let i = count - 1; i >= 0; i--) {
    prices[i] = Math.max(prices[i + 1] / Math.exp(returns[i]), market.basePrice * 0.15);
  }

  const candles = new Array(count);
  for (let i = 0; i < count; i++) {
    const time = oldestCandle.time - (count - i) * stepMs;
    const open = prices[i];
    const close = prices[i + 1];
    const bodyHi = Math.max(open, close);
    const bodyLo = Math.min(open, close);
    const high = bodyHi + bodyHi * (rand() * vol * 0.7);
    const low = Math.max(bodyLo - bodyLo * (rand() * vol * 0.7), bodyLo * 0.92);
    const baseVol = (market.basePrice > 1000 ? 450 : 18500) * (0.4 + rand() * 1.9);
    const volume = baseVol * (1 + (Math.abs(close - open) / Math.max(open, 1e-6)) * 40);
    candles[i] = { time, open, high, low, close, volume };
  }

  return candles;
}

export function generateMultiTimeframeSimulated(market) {
  // 18,000 x 1m bars = 12.5 ngày -> 3,600 x 5m bars -> 400 x 45m bars
  const count1m = 18000;
  const stepMs = TIMEFRAME_MS['1m'];
  const now = Math.floor(Date.now() / stepMs) * stepMs;
  const rand = seededRandom(hashString(`${market.symbol}_MTF_V3`));

  const vol1m = market.volatility * Math.sqrt(1 / 60);
  const returns = new Float64Array(count1m);

  let macroPhase = rand() * Math.PI * 2;
  let mesoPhase = rand() * Math.PI * 2;
  let macroDrift = 0;

  for (let i = 0; i < count1m; i++) {
    if (i % 450 === 0) {
      macroDrift = (rand() - 0.5) * vol1m * 0.72;
    }
    macroPhase += (2 * Math.PI) / 900;
    mesoPhase += (2 * Math.PI) / 95;

    const u1 = Math.max(rand(), 1e-6);
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);

    const macroWave = Math.sin(macroPhase) * vol1m * 0.42;
    const mesoWave = Math.sin(mesoPhase) * vol1m * 0.55;
    returns[i] = macroDrift + macroWave + mesoWave + z * vol1m * 0.85;
  }

  const prices = new Float64Array(count1m + 1);
  prices[0] = 1;
  for (let i = 0; i < count1m; i++) {
    prices[i + 1] = prices[i] * Math.exp(returns[i]);
  }
  const scale = market.basePrice / prices[count1m];

  const candles1m = new Array(count1m);
  for (let i = 0; i < count1m; i++) {
    const time = now - (count1m - 1 - i) * stepMs;
    const open = prices[i] * scale;
    const close = prices[i + 1] * scale;
    const bodyHi = Math.max(open, close);
    const bodyLo = Math.min(open, close);
    const high = bodyHi * (1 + rand() * vol1m * 0.65);
    const low = Math.max(bodyLo * (1 - rand() * vol1m * 0.65), bodyLo * 0.96);
    const volume = (market.basePrice > 1000 ? 18 : 650) * (0.4 + rand() * 1.8);
    candles1m[i] = { time, open, high, low, close, volume };
  }

  const candles5m = resampleCandles(candles1m, TIMEFRAME_MS['5m']);
  const candles45m = resampleCandles(candles1m, TIMEFRAME_MS['45m']);

  return { candles45m, candles5m, candles1m, source: 'sim' };
}

export function createSimulatedTicker(market, timeframe, lastCandle, onCandle) {
  const stepMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['1h'];
  let current = { ...lastCandle };

  const timer = setInterval(() => {
    const nowBucket = Math.floor(Date.now() / stepMs) * stepMs;
    const drift = (Math.random() - 0.495) * market.volatility * 0.22;

    if (nowBucket > current.time) {
      const open = current.close;
      const close = Math.max(open * (1 + drift), 1e-6);
      current = {
        time: nowBucket,
        open,
        high: Math.max(open, close),
        low: Math.min(open, close),
        close,
        volume: Math.random() * 120 + 20,
      };
    } else {
      const nextClose = Math.max(current.close * (1 + drift), 1e-6);
      current = {
        ...current,
        close: nextClose,
        high: Math.max(current.high, nextClose),
        low: Math.min(current.low, nextClose),
        volume: current.volume + Math.random() * 35,
      };
    }

    onCandle({ ...current });
  }, 1100);

  return () => clearInterval(timer);
}

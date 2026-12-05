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

export function generateSimulatedCandles(market, timeframe = '1h', count = 260) {
  const stepMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['1h'];
  const now = Math.floor(Date.now() / stepMs) * stepMs;
  const rand = seededRandom(hashString(`${market.symbol}_${timeframe}`));

  const tfScale = Math.sqrt(stepMs / TIMEFRAME_MS['1h']);
  const vol = market.volatility * Math.min(Math.max(tfScale, 0.25), 3.2);

  // Generate walk backward-anchored so last candle ends near market.basePrice
  const returns = [];
  let trend = (rand() - 0.48) * vol * 0.25;
  for (let i = 0; i < count; i++) {
    if (i % 24 === 0) {
      trend = (rand() - 0.48) * vol * 0.35;
    }
    const u1 = Math.max(rand(), 1e-6);
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    returns.push(trend + z * vol * 0.65);
  }

  // Reconstruct price series normalized to end near basePrice
  const prices = [1];
  for (let i = 0; i < count; i++) {
    prices.push(prices[i] * Math.exp(returns[i]));
  }
  const scaleFactor = market.basePrice / prices[prices.length - 1];

  const candles = [];
  for (let i = 0; i < count; i++) {
    const time = now - (count - 1 - i) * stepMs;
    const open = prices[i] * scaleFactor;
    const close = prices[i + 1] * scaleFactor;
    const bodyHi = Math.max(open, close);
    const bodyLo = Math.min(open, close);
    const wickUp = bodyHi * (rand() * vol * 0.75);
    const wickDn = bodyLo * (rand() * vol * 0.75);
    const high = bodyHi + wickUp;
    const low = Math.max(bodyLo - wickDn, bodyLo * 0.92);
    const baseVol = (market.basePrice > 1000 ? 450 : 18500) * (0.4 + rand() * 1.9);
    const volume = baseVol * (1 + Math.abs(close - open) / Math.max(open, 1e-6) * 40);

    candles.push({
      time,
      open,
      high,
      low,
      close,
      volume,
    });
  }

  return candles;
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

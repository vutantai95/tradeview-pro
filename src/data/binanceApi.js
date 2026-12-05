const REST_BASE = 'https://data-api.binance.vision/api/v3';

export async function fetchBinanceKlines(symbol, interval = '1h', limit = 300) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `${REST_BASE}/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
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
      const latest = await fetchBinanceKlines(symbol, interval, 2);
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

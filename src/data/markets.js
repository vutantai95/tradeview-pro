export const TIMEFRAME_MS = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '45m': 2_700_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};

export const MARKETS = [
  { symbol: 'BTCUSDT', name: 'Bitcoin / TetherUS', exchange: 'BINANCE', category: 'crypto', live: true, basePrice: 94250, decimals: 2, volatility: 0.008 },
  { symbol: 'ETHUSDT', name: 'Ethereum / TetherUS', exchange: 'BINANCE', category: 'crypto', live: true, basePrice: 3420, decimals: 2, volatility: 0.011 },
  { symbol: 'SOLUSDT', name: 'Solana / TetherUS', exchange: 'BINANCE', category: 'crypto', live: true, basePrice: 218.5, decimals: 2, volatility: 0.015 },
  { symbol: 'BNBUSDT', name: 'BNB / TetherUS', exchange: 'BINANCE', category: 'crypto', live: true, basePrice: 685.4, decimals: 2, volatility: 0.009 },
  { symbol: 'XRPUSDT', name: 'XRP / TetherUS', exchange: 'BINANCE', category: 'crypto', live: true, basePrice: 2.38, decimals: 4, volatility: 0.014 },

  { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', category: 'stocks', live: false, basePrice: 146.8, decimals: 2, volatility: 0.009 },
  { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', category: 'stocks', live: false, basePrice: 239.4, decimals: 2, volatility: 0.006 },
  { symbol: 'TSLA', name: 'Tesla, Inc.', exchange: 'NASDAQ', category: 'stocks', live: false, basePrice: 362.5, decimals: 2, volatility: 0.014 },
  { symbol: 'MSFT', name: 'Microsoft Corp.', exchange: 'NASDAQ', category: 'stocks', live: false, basePrice: 448.2, decimals: 2, volatility: 0.005 },

  { symbol: 'VNINDEX', name: 'Vietnam Ho Chi Minh Index', exchange: 'HOSE', category: 'vn', live: false, basePrice: 1284.6, decimals: 2, volatility: 0.005 },
  { symbol: 'FPT', name: 'FPT Corporation', exchange: 'HOSE', category: 'vn', live: false, basePrice: 148.5, decimals: 2, volatility: 0.007 },
  { symbol: 'VCB', name: 'Vietcombank', exchange: 'HOSE', category: 'vn', live: false, basePrice: 94.2, decimals: 2, volatility: 0.005 },
  { symbol: 'HPG', name: 'Hoa Phat Group', exchange: 'HOSE', category: 'vn', live: false, basePrice: 27.85, decimals: 2, volatility: 0.008 },

  { symbol: 'XAUUSD', name: 'Gold Spot / US Dollar', exchange: 'OANDA', category: 'fx', live: false, basePrice: 2715.4, decimals: 2, volatility: 0.004 },
  { symbol: 'EURUSD', name: 'Euro / US Dollar', exchange: 'FXCM', category: 'fx', live: false, basePrice: 1.0584, decimals: 4, volatility: 0.002 },
];

export function getMarket(symbol) {
  return MARKETS.find((m) => m.symbol === symbol) || MARKETS[0];
}

export function formatPrice(price, decimals = 2) {
  if (price == null || Number.isNaN(price)) return '--';
  return Number(price).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatVolume(vol) {
  if (vol == null || Number.isNaN(vol)) return '--';
  if (vol >= 1e9) return (vol / 1e9).toFixed(2) + 'B';
  if (vol >= 1e6) return (vol / 1e6).toFixed(2) + 'M';
  if (vol >= 1e3) return (vol / 1e3).toFixed(2) + 'K';
  return vol.toFixed(1);
}

export function formatTime(ts, timeframe) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  if (timeframe === '1d' || timeframe === '1w') {
    return `${pad(d.getDate())} ${mon} '${String(d.getFullYear()).slice(-2)}`;
  }
  return `${pad(d.getDate())} ${mon} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

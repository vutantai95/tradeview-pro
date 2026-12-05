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
  { symbol: 'BTCUSDT.P', apiSymbol: 'BTCUSDT', provider: 'binance', marketType: 'futures', name: 'Bitcoin Perpetual', exchange: 'BINANCE PERP', category: 'crypto', live: true, basePrice: 43200, decimals: 1, volatility: 0.008 },
  { symbol: 'XAUUSD', apiSymbol: 'GC=F', provider: 'yahoo', marketType: 'futures', name: 'Gold COMEX Futures', exchange: 'COMEX GOLD', category: 'fx', live: true, basePrice: 3783.3, decimals: 2, volatility: 0.004 },
  { symbol: 'SPX500', apiSymbol: 'ES=F', provider: 'yahoo', marketType: 'futures', name: 'S&P 500 E-Mini', exchange: 'CME E-MINI', category: 'stocks', live: true, basePrice: 7305.0, decimals: 2, volatility: 0.005 },
  { symbol: 'ETHUSDT.P', apiSymbol: 'ETHUSDT', provider: 'binance', marketType: 'futures', name: 'Ethereum Perpetual', exchange: 'BINANCE PERP', category: 'crypto', live: true, basePrice: 1370, decimals: 2, volatility: 0.011 },
  { symbol: 'SOLUSDT.P', apiSymbol: 'SOLUSDT', provider: 'binance', marketType: 'futures', name: 'Solana Perpetual', exchange: 'BINANCE PERP', category: 'crypto', live: true, basePrice: 56.0, decimals: 2, volatility: 0.015 },
  { symbol: 'EURUSD', apiSymbol: 'EURUSD=X', provider: 'yahoo', marketType: 'fx', name: 'Euro / US Dollar', exchange: 'FX LIVE', category: 'fx', live: true, basePrice: 1.083, decimals: 4, volatility: 0.002 },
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

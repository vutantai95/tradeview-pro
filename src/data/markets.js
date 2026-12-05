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
  // Top Watchlist (khớp BTCUSDT.P, XAUUSD, SPX500 trên TradingView)
  { symbol: 'BTCUSDT.P', apiSymbol: 'BTCUSDT', provider: 'binance', marketType: 'futures', name: 'Bitcoin Perpetual Futures', exchange: 'BINANCE PERP', category: 'crypto', live: true, basePrice: 43200, decimals: 1, volatility: 0.008 },
  { symbol: 'XAUUSD', apiSymbol: 'GC=F', provider: 'yahoo', marketType: 'futures', name: 'Gold COMEX Futures (Vàng chuẩn)', exchange: 'COMEX GOLD', category: 'fx', live: true, basePrice: 3783.3, decimals: 2, volatility: 0.004 },
  { symbol: 'SPX500', apiSymbol: 'ES=F', provider: 'yahoo', marketType: 'futures', name: 'S&P 500 E-Mini Futures (24h)', exchange: 'CME E-MINI', category: 'stocks', live: true, basePrice: 7305.0, decimals: 2, volatility: 0.005 },
  { symbol: 'US500', apiSymbol: '^GSPC', provider: 'yahoo', marketType: 'index', name: 'S&P 500 Cash Index', exchange: 'S&P INDEX', category: 'stocks', live: true, basePrice: 7297.1, decimals: 2, volatility: 0.005 },

  // Crypto Perpetual & Spot (Binance Live)
  { symbol: 'ETHUSDT.P', apiSymbol: 'ETHUSDT', provider: 'binance', marketType: 'futures', name: 'Ethereum Perpetual Futures', exchange: 'BINANCE PERP', category: 'crypto', live: true, basePrice: 1370, decimals: 2, volatility: 0.011 },
  { symbol: 'SOLUSDT.P', apiSymbol: 'SOLUSDT', provider: 'binance', marketType: 'futures', name: 'Solana Perpetual Futures', exchange: 'BINANCE PERP', category: 'crypto', live: true, basePrice: 56.0, decimals: 2, volatility: 0.015 },
  { symbol: 'BTCUSDT', apiSymbol: 'BTCUSDT', provider: 'binance', marketType: 'spot', name: 'Bitcoin / TetherUS Spot', exchange: 'BINANCE SPOT', category: 'crypto', live: true, basePrice: 43200, decimals: 2, volatility: 0.008 },
  { symbol: 'ETHUSDT', apiSymbol: 'ETHUSDT', provider: 'binance', marketType: 'spot', name: 'Ethereum / TetherUS Spot', exchange: 'BINANCE SPOT', category: 'crypto', live: true, basePrice: 1370, decimals: 2, volatility: 0.011 },
  { symbol: 'BNBUSDT', apiSymbol: 'BNBUSDT', provider: 'binance', marketType: 'spot', name: 'BNB / TetherUS Spot', exchange: 'BINANCE SPOT', category: 'crypto', live: true, basePrice: 430, decimals: 2, volatility: 0.009 },
  { symbol: 'XRPUSDT', apiSymbol: 'XRPUSDT', provider: 'binance', marketType: 'spot', name: 'XRP / TetherUS Spot', exchange: 'BINANCE SPOT', category: 'crypto', live: true, basePrice: 0.73, decimals: 4, volatility: 0.014 },

  // Forex & Vàng Token Live
  { symbol: 'EURUSD', apiSymbol: 'EURUSD=X', provider: 'yahoo', marketType: 'fx', name: 'Euro / US Dollar', exchange: 'FX LIVE', category: 'fx', live: true, basePrice: 1.083, decimals: 4, volatility: 0.002 },
  { symbol: 'PAXGUSDT', apiSymbol: 'PAXGUSDT', provider: 'binance', marketType: 'spot', name: 'PAX Gold (Crypto 24/7)', exchange: 'BINANCE SPOT', category: 'fx', live: true, basePrice: 3755, decimals: 2, volatility: 0.004 },

  // Cổ phiếu Mỹ Live (Yahoo Finance)
  { symbol: 'NVDA', apiSymbol: 'NVDA', provider: 'yahoo', marketType: 'equity', name: 'NVIDIA Corporation', exchange: 'NASDAQ', category: 'stocks', live: true, basePrice: 133.6, decimals: 2, volatility: 0.009 },
  { symbol: 'AAPL', apiSymbol: 'AAPL', provider: 'yahoo', marketType: 'equity', name: 'Apple Inc.', exchange: 'NASDAQ', category: 'stocks', live: true, basePrice: 344.9, decimals: 2, volatility: 0.006 },
  { symbol: 'TSLA', apiSymbol: 'TSLA', provider: 'yahoo', marketType: 'equity', name: 'Tesla, Inc.', exchange: 'NASDAQ', category: 'stocks', live: true, basePrice: 405.3, decimals: 2, volatility: 0.014 },
  { symbol: 'MSFT', apiSymbol: 'MSFT', provider: 'yahoo', marketType: 'equity', name: 'Microsoft Corp.', exchange: 'NASDAQ', category: 'stocks', live: true, basePrice: 446.5, decimals: 2, volatility: 0.005 },

  // Thị trường Việt Nam Live (HOSE via Yahoo)
  { symbol: 'FPT', apiSymbol: 'FPT.VN', provider: 'yahoo', marketType: 'equity', name: 'FPT Corporation', exchange: 'HOSE', category: 'vn', live: true, basePrice: 46800, decimals: 0, volatility: 0.007 },
  { symbol: 'VCB', apiSymbol: 'VCB.VN', provider: 'yahoo', marketType: 'equity', name: 'Vietcombank', exchange: 'HOSE', category: 'vn', live: true, basePrice: 49800, decimals: 0, volatility: 0.005 },
  { symbol: 'HPG', apiSymbol: 'HPG.VN', provider: 'yahoo', marketType: 'equity', name: 'Hoa Phat Group', exchange: 'HOSE', category: 'vn', live: true, basePrice: 20000, decimals: 0, volatility: 0.008 },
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

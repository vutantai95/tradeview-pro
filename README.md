# TradeView Pro

A fast, modular TradingView-inspired financial charting workspace powered by a custom 60fps HiDPI HTML5 Canvas engine, real-time Binance public market feeds, technical indicators, interactive drawing tools, and a built-in Paper Trading simulator.

## Features

- **TradingView-Style Workspace**: Authentic Dark Theme (`#131722` / `#1e222d`) with one-click Light Theme toggle.
- **Multi-Market Watchlist**:
  - **Crypto (Live Binance Feed)**: `BTCUSDT`, `ETHUSDT`, `SOLUSDT`, `BNBUSDT`, `XRPUSDT` via Binance Public Data API (with automatic fallback to simulated real-time feed if offline).
  - **US Equities**: `NVDA`, `AAPL`, `TSLA`, `MSFT`
  - **Commodities & Forex**: `XAUUSD`, `EURUSD`
  - **Vietnam Market**: `VNINDEX`, `FPT`, `VCB`, `HPG`
- **Custom HiDPI HTML5 Canvas Engine**:
  - Smooth cursor-anchored zooming, drag panning, price-axis scaling, and double-click auto-fit.
  - **5 Chart Types**: Candlesticks, Hollow Candles, Heikin Ashi, Line, Area.
  - **Timeframes**: `1m`, `5m`, `15m`, `1h`, `4h`, `1D`, `1W`.
- **Technical Indicators**:
  - Overlays: `EMA (20)`, `SMA (50)`, `Bollinger Bands (20, 2)`
  - Sub-panes: `Volume`, `RSI (14)`, `MACD (12, 26, 9)`
- **Drawing Tools**:
  - Crosshair, Trendline, Horizontal Support/Resistance, Vertical Line, Fibonacci Retracement, Rectangle Zone, Undo, Clear All, and PNG Snapshot Export.
- **Paper Trading Simulator**:
  - `$100,000` virtual balance persisted in `localStorage`.
  - Market Long/Short orders, live unrealized PnL tracking, position management, and trade history.

## Getting Started

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

### Build for Production

```bash
npm run build
npm run preview
```

## Project Structure

```text
tradeview-pro/
├── index.html
├── package.json
├── vite.config.js
└── src/
    ├── main.js
    ├── styles/
    │   └── main.css
    ├── data/
    │   ├── markets.js
    │   ├── binanceApi.js
    │   └── simulator.js
    ├── indicators/
    │   └── technical.js
    ├── chart/
    │   ├── ChartEngine.js
    │   └── DrawingManager.js
    └── trading/
        └── PaperTrader.js
```

## License

MIT

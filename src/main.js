import { MARKETS, getMarket, formatPrice, formatVolume } from './data/markets.js';
import { fetchBinanceKlines, fetchBinanceTickers, subscribeBinanceKline } from './data/binanceApi.js';
import { generateSimulatedCandles, createSimulatedTicker } from './data/simulator.js';
import { ChartEngine } from './chart/ChartEngine.js';
import { DrawingManager } from './chart/DrawingManager.js';
import { PaperTrader } from './trading/PaperTrader.js';

// Application State
let activeSymbol = 'BTCUSDT';
let activeTimeframe = '1h';
let activeCategory = 'all';
let searchTerm = '';
let unsubscribeFeed = null;
const liveQuotes = {};

// Initialize baseline quotes from MARKETS
for (const m of MARKETS) {
  liveQuotes[m.symbol] = {
    price: m.basePrice,
    changePct: (Math.random() - 0.45) * 4.5,
    high: m.basePrice * 1.024,
    low: m.basePrice * 0.978,
    volume: m.basePrice > 1000 ? 1.85e9 : 4.2e7,
  };
}

// Core Modules
const drawingManager = new DrawingManager();
const paperTrader = new PaperTrader();

const canvas = document.getElementById('chartCanvas');
const chartEngine = new ChartEngine(canvas, drawingManager, {
  onHover: renderLegend,
  onDrawingFinished: () => {
    setActiveTool('crosshair');
  },
});

// DOM References
const el = {
  activeSymbolName: document.getElementById('activeSymbolName'),
  activeSymbolExchange: document.getElementById('activeSymbolExchange'),
  feedStatus: document.getElementById('feedStatus'),
  feedStatusText: document.getElementById('feedStatusText'),
  legendTitle: document.getElementById('legendTitle'),
  legendOhlc: document.getElementById('legendOhlc'),
  legendIndicators: document.getElementById('legendIndicators'),
  quickSellPrice: document.getElementById('quickSellPrice'),
  quickBuyPrice: document.getElementById('quickBuyPrice'),
  quickSpread: document.getElementById('quickSpread'),
  watchlistList: document.getElementById('watchlistList'),
  watchlistSearch: document.getElementById('watchlistSearch'),
  watchlistSidebar: document.getElementById('watchlistSidebar'),
  detailName: document.getElementById('detailName'),
  detailPrice: document.getElementById('detailPrice'),
  detailChange: document.getElementById('detailChange'),
  detailHigh: document.getElementById('detailHigh'),
  detailLow: document.getElementById('detailLow'),
  detailVol: document.getElementById('detailVol'),
  drawingHint: document.getElementById('drawingHint'),
  acctBalance: document.getElementById('acctBalance'),
  acctEquity: document.getElementById('acctEquity'),
  acctPnl: document.getElementById('acctPnl'),
  posCount: document.getElementById('posCount'),
  positionsTbody: document.getElementById('positionsTbody'),
  historyTbody: document.getElementById('historyTbody'),
  ticketSymbol: document.getElementById('ticketSymbol'),
  ticketUsd: document.getElementById('ticketUsd'),
  ticketQty: document.getElementById('ticketQty'),
};

function setFeedBadge(mode, text) {
  el.feedStatus.className = `feed-status ${mode}`;
  el.feedStatusText.textContent = text;
}

function renderLegend(info) {
  if (!info || !info.candle) return;
  const market = getMarket(activeSymbol);
  const { candle, prevClose, ema20, sma50, rsi, volFormatted } = info;
  const diff = candle.close - prevClose;
  const pct = prevClose ? (diff / prevClose) * 100 : 0;
  const up = diff >= 0;
  const color = up ? 'var(--bull)' : 'var(--bear)';

  el.legendTitle.textContent = `${market.symbol} · ${activeTimeframe.toUpperCase()} · ${market.exchange}`;
  el.legendOhlc.innerHTML = `
    O <b style="color:${color}">${formatPrice(candle.open, market.decimals)}</b>
    H <b style="color:${color}">${formatPrice(candle.high, market.decimals)}</b>
    L <b style="color:${color}">${formatPrice(candle.low, market.decimals)}</b>
    C <b style="color:${color}">${formatPrice(candle.close, market.decimals)}</b>
    <span style="color:${color};font-weight:600">${up ? '+' : ''}${formatPrice(diff, market.decimals)} (${up ? '+' : ''}${pct.toFixed(2)}%)</span>
  `;

  const pills = [];
  if (chartEngine.enabled.volume) {
    pills.push(`<span class="ind-pill">Vol <b>${volFormatted}</b></span>`);
  }
  if (chartEngine.enabled.ema20 && ema20 != null) {
    pills.push(`<span class="ind-pill" style="color:#f59e0b">EMA 20 <b>${formatPrice(ema20, market.decimals)}</b></span>`);
  }
  if (chartEngine.enabled.sma50 && sma50 != null) {
    pills.push(`<span class="ind-pill" style="color:#38bdf8">SMA 50 <b>${formatPrice(sma50, market.decimals)}</b></span>`);
  }
  if (chartEngine.enabled.rsi && rsi != null) {
    pills.push(`<span class="ind-pill" style="color:#c084fc">RSI 14 <b>${rsi.toFixed(1)}</b></span>`);
  }
  el.legendIndicators.innerHTML = pills.join('');
}

function updatePriceUI() {
  const market = getMarket(activeSymbol);
  const q = liveQuotes[activeSymbol];
  if (!q) return;

  const spread = Math.max(q.price * 0.00012, Math.pow(10, -market.decimals));
  const bid = q.price - spread / 2;
  const ask = q.price + spread / 2;

  el.quickSellPrice.textContent = formatPrice(bid, market.decimals);
  el.quickBuyPrice.textContent = formatPrice(ask, market.decimals);
  el.quickSpread.textContent = spread.toFixed(market.decimals);

  // Symbol detail card
  el.detailName.textContent = `${market.name} (${market.exchange})`;
  el.detailPrice.textContent = formatPrice(q.price, market.decimals);
  const up = q.changePct >= 0;
  el.detailChange.textContent = `${up ? '+' : ''}${q.changePct.toFixed(2)}%`;
  el.detailChange.className = `detail-change ${up ? 'pnl-pos' : 'pnl-neg'}`;
  el.detailHigh.textContent = formatPrice(q.high, market.decimals);
  el.detailLow.textContent = formatPrice(q.low, market.decimals);
  el.detailVol.textContent = formatVolume(q.volume);

  // Order ticket estimated qty
  el.ticketSymbol.value = activeSymbol;
  const usd = parseFloat(el.ticketUsd.value) || 0;
  el.ticketQty.value = q.price > 0 ? (usd / q.price).toFixed(4) : '--';

  renderPaperAccount();
}

function renderWatchlist() {
  const filtered = MARKETS.filter((m) => {
    const catMatch = activeCategory === 'all' || m.category === activeCategory;
    const textMatch =
      !searchTerm ||
      m.symbol.toLowerCase().includes(searchTerm) ||
      m.name.toLowerCase().includes(searchTerm);
    return catMatch && textMatch;
  });

  el.watchlistList.innerHTML = filtered
    .map((m) => {
      const q = liveQuotes[m.symbol];
      const up = q.changePct >= 0;
      return `
        <div class="wl-item ${m.symbol === activeSymbol ? 'active' : ''}" data-sym="${m.symbol}">
          <div>
            <div class="wl-sym">${m.symbol}</div>
            <div class="wl-sub">${m.exchange}</div>
          </div>
          <div class="wl-price">${formatPrice(q.price, m.decimals)}</div>
          <div class="wl-chg ${up ? 'up' : 'down'}">${up ? '+' : ''}${q.changePct.toFixed(2)}%</div>
        </div>
      `;
    })
    .join('');
}

function renderPaperAccount() {
  const priceMap = {};
  for (const sym of Object.keys(liveQuotes)) {
    priceMap[sym] = liveQuotes[sym].price;
  }

  const summary = paperTrader.getSummary(priceMap);
  el.acctBalance.textContent = `$${formatPrice(summary.balance, 2)}`;
  el.acctEquity.textContent = `$${formatPrice(summary.equity, 2)}`;
  const pnlSign = summary.unrealizedPnl >= 0 ? '+' : '';
  el.acctPnl.textContent = `${pnlSign}$${formatPrice(summary.unrealizedPnl, 2)}`;
  el.acctPnl.className = summary.unrealizedPnl >= 0 ? 'pnl-pos' : 'pnl-neg';
  el.posCount.textContent = String(summary.positions.length);

  if (summary.positions.length === 0) {
    el.positionsTbody.innerHTML =
      '<tr><td colspan="7" class="empty-row">No open positions. Use BUY / SELL or Order Ticket to simulate trades.</td></tr>';
  } else {
    el.positionsTbody.innerHTML = summary.positions
      .map((p) => {
        const m = getMarket(p.symbol);
        const mark = priceMap[p.symbol] ?? p.entryPrice;
        const pnl = paperTrader.calcPositionPnl(p, mark);
        const up = pnl >= 0;
        return `
          <tr>
            <td><strong>${p.symbol}</strong></td>
            <td class="${p.side === 'LONG' ? 'side-long' : 'side-short'}">${p.side}</td>
            <td>${p.qty.toFixed(4)}</td>
            <td>${formatPrice(p.entryPrice, m.decimals)}</td>
            <td>${formatPrice(mark, m.decimals)}</td>
            <td class="${up ? 'pnl-pos' : 'pnl-neg'}">${up ? '+' : ''}$${formatPrice(pnl, 2)}</td>
            <td><button class="close-pos-btn" data-close-id="${p.id}">Close</button></td>
          </tr>
        `;
      })
      .join('');
  }

  if (summary.history.length === 0) {
    el.historyTbody.innerHTML = '<tr><td colspan="7" class="empty-row">No closed trades yet.</td></tr>';
  } else {
    el.historyTbody.innerHTML = summary.history
      .map((h) => {
        const m = getMarket(h.symbol);
        const up = h.pnl >= 0;
        const timeStr = new Date(h.closedAt).toLocaleTimeString();
        return `
          <tr>
            <td>${timeStr}</td>
            <td><strong>${h.symbol}</strong></td>
            <td class="${h.side === 'LONG' ? 'side-long' : 'side-short'}">${h.side}</td>
            <td>${h.qty.toFixed(4)}</td>
            <td>${formatPrice(h.entryPrice, m.decimals)}</td>
            <td>${formatPrice(h.exitPrice, m.decimals)}</td>
            <td class="${up ? 'pnl-pos' : 'pnl-neg'}">${up ? '+' : ''}$${formatPrice(h.pnl, 2)}</td>
          </tr>
        `;
      })
      .join('');
  }
}

async function loadMarket(symbol, timeframe) {
  if (unsubscribeFeed) {
    unsubscribeFeed();
    unsubscribeFeed = null;
  }

  activeSymbol = symbol;
  activeTimeframe = timeframe;

  const market = getMarket(symbol);
  el.activeSymbolName.textContent = market.symbol;
  el.activeSymbolExchange.textContent = market.exchange;
  renderWatchlist();

  let candles = null;
  let isLiveBinance = false;

  if (market.live) {
    setFeedBadge('', 'Loading Binance...');
    try {
      candles = await fetchBinanceKlines(symbol, timeframe, 300);
      isLiveBinance = true;
    } catch {
      candles = null;
    }
  }

  if (!candles || candles.length === 0) {
    candles = generateSimulatedCandles(market, timeframe, 260);
    setFeedBadge('sim', 'Simulated Feed');
  }

  const last = candles[candles.length - 1];
  const firstRef = candles[Math.max(0, candles.length - 25)];
  const changePct = firstRef ? ((last.close - firstRef.open) / firstRef.open) * 100 : 0;

  let hi = -Infinity;
  let lo = Infinity;
  let volSum = 0;
  for (let i = Math.max(0, candles.length - 24); i < candles.length; i++) {
    hi = Math.max(hi, candles[i].high);
    lo = Math.min(lo, candles[i].low);
    volSum += candles[i].volume;
  }

  liveQuotes[symbol] = {
    price: last.close,
    changePct,
    high: hi,
    low: lo,
    volume: volSum,
  };

  chartEngine.setData({
    symbol,
    timeframe,
    decimals: market.decimals,
    candles,
    resetView: true,
  });

  updatePriceUI();
  renderWatchlist();

  const onIncomingCandle = (c) => {
    chartEngine.updateLiveCandle(c);
    const prevOpen = firstRef?.open || c.open;
    liveQuotes[symbol].price = c.close;
    liveQuotes[symbol].high = Math.max(liveQuotes[symbol].high, c.high);
    liveQuotes[symbol].low = Math.min(liveQuotes[symbol].low, c.low);
    liveQuotes[symbol].changePct = ((c.close - prevOpen) / prevOpen) * 100;
    updatePriceUI();
    renderWatchlist();
  };

  if (isLiveBinance) {
    unsubscribeFeed = subscribeBinanceKline(symbol, timeframe, onIncomingCandle, setFeedBadge);
  } else {
    unsubscribeFeed = createSimulatedTicker(market, timeframe, last, onIncomingCandle);
  }
}

async function refreshWatchlistTickers() {
  const cryptoSyms = MARKETS.filter((m) => m.live).map((m) => m.symbol);
  try {
    const tickers = await fetchBinanceTickers(cryptoSyms);
    for (const [sym, data] of Object.entries(tickers)) {
      liveQuotes[sym] = { ...liveQuotes[sym], ...data };
    }
    renderWatchlist();
    updatePriceUI();
  } catch {
    // keep simulated quotes if offline
  }
}

// Gentle simulated drift for non-live watchlist rows
setInterval(() => {
  for (const m of MARKETS) {
    if (m.symbol === activeSymbol || m.live) continue;
    const q = liveQuotes[m.symbol];
    const delta = (Math.random() - 0.5) * m.volatility * 0.12;
    q.price = Math.max(q.price * (1 + delta), 1e-4);
    q.changePct += delta * 100;
  }
  renderWatchlist();
}, 2600);

// Tool selection helpers
const TOOL_HINTS = {
  trendline: 'Trend Line: Click start point, then click end point',
  hline: 'Horizontal Line: Click anywhere on the chart to place',
  vline: 'Vertical Line: Click anywhere on the chart to place',
  fib: 'Fibonacci Retracement: Click swing high/low, then second anchor',
  rect: 'Rectangle Zone: Click first corner, then opposite corner',
};

function setActiveTool(tool) {
  drawingManager.setTool(tool);
  document.querySelectorAll('#drawingToolbar .tool-btn[data-tool]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  });
  if (TOOL_HINTS[tool]) {
    el.drawingHint.textContent = TOOL_HINTS[tool];
    el.drawingHint.classList.remove('hidden');
  } else {
    el.drawingHint.classList.add('hidden');
  }
  chartEngine.requestRender();
}

function executePaperOrder(side, customUsd = null) {
  const q = liveQuotes[activeSymbol];
  if (!q) return;
  const usd = customUsd ?? (parseFloat(el.ticketUsd.value) || 5000);
  paperTrader.openOrder({
    symbol: activeSymbol,
    side,
    usdAmount: usd,
    price: q.price,
  });
  renderPaperAccount();
}

// Wire UI Events
function bindUIEvents() {
  // Timeframe switcher
  document.getElementById('timeframeGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('.tf-btn');
    if (!btn) return;
    document.querySelectorAll('.tf-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    loadMarket(activeSymbol, btn.dataset.tf);
  });

  // Dropdown toggles
  const chartTypeBtn = document.getElementById('chartTypeBtn');
  const chartTypeMenu = document.getElementById('chartTypeMenu');
  const indicatorsBtn = document.getElementById('indicatorsBtn');
  const indicatorsMenu = document.getElementById('indicatorsMenu');

  chartTypeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    indicatorsMenu.classList.remove('open');
    chartTypeMenu.classList.toggle('open');
  });

  indicatorsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    chartTypeMenu.classList.remove('open');
    indicatorsMenu.classList.toggle('open');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.dropdown-wrap')) {
      chartTypeMenu.classList.remove('open');
      indicatorsMenu.classList.remove('open');
    }
  });

  // Chart style selection
  chartTypeMenu.addEventListener('click', (e) => {
    const item = e.target.closest('.menu-item');
    if (!item) return;
    chartTypeMenu.querySelectorAll('.menu-item').forEach((i) => i.classList.remove('active'));
    item.classList.add('active');
    document.getElementById('chartTypeLabel').textContent = item.textContent.split(' ')[0];
    chartEngine.setChartType(item.dataset.type);
    chartTypeMenu.classList.remove('open');
  });

  // Indicators toggles
  indicatorsMenu.addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-ind]');
    if (!cb) return;
    chartEngine.setIndicator(cb.dataset.ind, cb.checked);
  });

  // Drawing tools
  document.getElementById('drawingToolbar').addEventListener('click', (e) => {
    const btn = e.target.closest('.tool-btn');
    if (!btn) return;
    if (btn.dataset.tool) {
      setActiveTool(btn.dataset.tool);
    } else if (btn.id === 'undoDrawingBtn') {
      drawingManager.undo(activeSymbol);
      chartEngine.requestRender();
    } else if (btn.id === 'clearDrawingsBtn') {
      drawingManager.clear(activeSymbol);
      chartEngine.requestRender();
    }
  });

  // Zoom / Fit / Export / Theme / Sidebar
  document.getElementById('zoomInBtn').addEventListener('click', () => chartEngine.zoom(1.25));
  document.getElementById('zoomOutBtn').addEventListener('click', () => chartEngine.zoom(0.8));
  document.getElementById('fitBtn').addEventListener('click', () => chartEngine.resetView());
  document.getElementById('resetViewBtn').addEventListener('click', () => chartEngine.resetView());
  document.getElementById('snapshotBtn').addEventListener('click', () => chartEngine.exportPNG());

  document.getElementById('themeBtn').addEventListener('click', () => {
    const html = document.documentElement;
    const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-theme', next);
    chartEngine.requestRender();
  });

  document.getElementById('toggleWatchlistBtn').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    el.watchlistSidebar.classList.toggle('hidden-sidebar');
    btn.classList.toggle('active', !el.watchlistSidebar.classList.contains('hidden-sidebar'));
    chartEngine.resize();
  });

  document.getElementById('symbolBtn').addEventListener('click', () => {
    el.watchlistSidebar.classList.remove('hidden-sidebar');
    el.watchlistSearch.focus();
  });

  // Watchlist search & tabs & click
  el.watchlistSearch.addEventListener('input', (e) => {
    searchTerm = e.target.value.trim().toLowerCase();
    renderWatchlist();
  });

  document.getElementById('categoryTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.cat-tab');
    if (!tab) return;
    document.querySelectorAll('.cat-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    activeCategory = tab.dataset.cat;
    renderWatchlist();
  });

  el.watchlistList.addEventListener('click', (e) => {
    const row = e.target.closest('.wl-item');
    if (!row) return;
    loadMarket(row.dataset.sym, activeTimeframe);
  });

  // Quick Trade & Paper Trading Panel
  document.getElementById('quickBuyBtn').addEventListener('click', () => executePaperOrder('LONG'));
  document.getElementById('quickSellBtn').addEventListener('click', () => executePaperOrder('SHORT'));
  document.getElementById('ticketBuyBtn').addEventListener('click', () => executePaperOrder('LONG'));
  document.getElementById('ticketSellBtn').addEventListener('click', () => executePaperOrder('SHORT'));
  el.ticketUsd.addEventListener('input', updatePriceUI);

  el.positionsTbody.addEventListener('click', (e) => {
    const btn = e.target.closest('.close-pos-btn');
    if (!btn) return;
    const pos = paperTrader.state.positions.find((p) => p.id === btn.dataset.closeId);
    if (!pos) return;
    const exitPrice = liveQuotes[pos.symbol]?.price ?? pos.entryPrice;
    paperTrader.closePosition(pos.id, exitPrice);
    renderPaperAccount();
  });

  document.getElementById('resetAccountBtn').addEventListener('click', () => {
    paperTrader.reset();
    renderPaperAccount();
  });

  document.getElementById('toggleBottomBtn').addEventListener('click', (e) => {
    const panel = document.getElementById('bottomPanel');
    panel.classList.toggle('collapsed');
    e.currentTarget.textContent = panel.classList.contains('collapsed') ? '▴' : '▾';
    setTimeout(() => chartEngine.resize(), 30);
  });

  document.querySelector('.panel-tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.panel-tab');
    if (!tab) return;
    document.querySelectorAll('.panel-tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    document.getElementById('bottomPanel').classList.remove('collapsed');
    chartEngine.resize();
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'Escape') {
      setActiveTool('crosshair');
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      drawingManager.undo(activeSymbol);
      chartEngine.requestRender();
    } else if (e.key.toLowerCase() === 'r') {
      chartEngine.resetView();
    }
  });
}

// Bootstrap
bindUIEvents();
renderWatchlist();
refreshWatchlistTickers();
loadMarket(activeSymbol, activeTimeframe);
setInterval(refreshWatchlistTickers, 15000);

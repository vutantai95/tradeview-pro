import { MARKETS, getMarket, formatPrice, formatTime } from './data/markets.js';
import {
  fetchBinanceKlines,
  fetchBinanceTickers,
  fetchMultiTimeframeData,
  fetchOlderBinanceKlines,
  subscribeBinanceKline,
} from './data/binanceApi.js';
import {
  fetchYahooKlines,
  fetchOlderYahooKlines,
  fetchYahooTickers,
  subscribeYahooKline,
} from './data/yahooApi.js';
import {
  generateSimulatedCandles,
  generateOlderSimulatedCandles,
  createSimulatedTicker,
} from './data/simulator.js';
import { ChartEngine } from './chart/ChartEngine.js';
import { DrawingManager } from './chart/DrawingManager.js';
import { DEFAULT_STRATEGY_CONFIG, runPulsarMTFStrategy } from './strategy/PulsarFormStrategy.js';

// Application State
let activeSymbol = 'BTCUSDT.P';
let activeTimeframe = '5m';
let unsubscribeFeed = null;
let loadRequestId = 0;
let strategyRequestId = 0;
let isLoadingHistory = false;
let reachedHistoryStart = false;
let currentFeedIsLive = false;
let currentMtfData = null;
let currentMtfSymbol = null;
let currentStrategyResult = null;
const strategyConfig = { ...DEFAULT_STRATEGY_CONFIG };
const liveQuotes = {};

// Initialize baseline quotes from MARKETS
for (const m of MARKETS) {
  liveQuotes[m.symbol] = {
    price: m.basePrice,
    changePct: 0,
    high: m.basePrice * 1.01,
    low: m.basePrice * 0.99,
    volume: 0,
  };
}

// Core Modules
const drawingManager = new DrawingManager();
const canvas = document.getElementById('chartCanvas');
const autoScaleBtn = document.getElementById('autoScaleBtn');

const chartEngine = new ChartEngine(canvas, drawingManager, {
  onHover: renderLegend,
  onDrawingFinished: () => {
    setActiveTool('crosshair');
  },
  onNeedMoreHistory: (oldestCandle) => {
    loadMoreHistory(oldestCandle);
  },
  onAutoScaleChange: (isAuto) => {
    if (autoScaleBtn) autoScaleBtn.classList.toggle('active', isAuto);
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
  watchlistList: document.getElementById('watchlistList'),
  watchlistSidebar: document.getElementById('watchlistSidebar'),
  drawingHint: document.getElementById('drawingHint'),

  // Strategy Controls & On-Chart HUD
  strategySettingsBtn: document.getElementById('strategySettingsBtn'),
  strategySettingsMenu: document.getElementById('strategySettingsMenu'),
  stratDirTag: document.getElementById('stratDirTag'),
  stratDirGroup: document.getElementById('stratDirGroup'),
  stratMaxEntries: document.getElementById('stratMaxEntries'),
  stratMaturity: document.getElementById('stratMaturity'),
  stratRiskPct: document.getElementById('stratRiskPct'),
  stratShowOverlay: document.getElementById('stratShowOverlay'),
  stratShowHud: document.getElementById('stratShowHud'),
  stratRunBtn: document.getElementById('stratRunBtn'),

  strategyHud: document.getElementById('strategyHud'),
  hudDragHandle: document.getElementById('hudDragHandle'),
  hudStatusDot: document.getElementById('hudStatusDot'),
  hudModePill: document.getElementById('hudModePill'),
  hudRefreshBtn: document.getElementById('hudRefreshBtn'),
  hudSettingsBtn: document.getElementById('hudSettingsBtn'),
  hudTradesBtn: document.getElementById('hudTradesBtn'),
  hudCollapseBtn: document.getElementById('hudCollapseBtn'),
  hudTradesWrap: document.getElementById('hudTradesWrap'),
  stratTradeCount: document.getElementById('stratTradeCount'),
  stratLiveBadge: document.getElementById('stratLiveBadge'),
  stratTradesTbody: document.getElementById('stratTradesTbody'),

  kpiPeriod: document.getElementById('kpiPeriod'),
  kpiNetProfit: document.getElementById('kpiNetProfit'),
  kpiNetPct: document.getElementById('kpiNetPct'),
  kpiWinRate: document.getElementById('kpiWinRate'),
  kpiProfitFactor: document.getElementById('kpiProfitFactor'),
  kpiTotalTrades: document.getElementById('kpiTotalTrades'),
  kpiMaxDD: document.getElementById('kpiMaxDD'),
  kpiAvgWL: document.getElementById('kpiAvgWL'),
  kpiBestWorst: document.getElementById('kpiBestWorst'),
};

function setFeedBadge(mode, text) {
  el.feedStatus.className = `feed-status ${mode}`;
  el.feedStatusText.textContent = text;
}

function updateFeedCountBadge() {
  const count = chartEngine.candles.length.toLocaleString('en-US');
  const market = getMarket(activeSymbol);
  if (currentFeedIsLive) {
    const label =
      market.provider === 'yahoo'
        ? market.exchange
        : market.marketType === 'futures'
          ? 'Binance Futures'
          : 'Binance Spot';
    setFeedBadge('live', `${label} · ${count} nến`);
  } else {
    setFeedBadge('sim', `Mô phỏng · ${count} nến`);
  }
}

async function loadMoreHistory(oldestCandle) {
  if (isLoadingHistory || reachedHistoryStart || !oldestCandle) return;
  const reqIdAtStart = loadRequestId;
  const symAtStart = activeSymbol;
  const tfAtStart = activeTimeframe;
  const market = getMarket(symAtStart);

  isLoadingHistory = true;
  setFeedBadge(currentFeedIsLive ? 'live' : 'sim', 'Đang tải thêm quá khứ...');

  try {
    let older = [];
    if (currentFeedIsLive && market.live) {
      if (market.provider === 'yahoo') {
        older = await fetchOlderYahooKlines(market.apiSymbol, tfAtStart, oldestCandle.time);
      } else {
        older = await fetchOlderBinanceKlines(symAtStart, tfAtStart, oldestCandle.time, 4000);
      }
    } else {
      older = generateOlderSimulatedCandles(market, tfAtStart, oldestCandle, 4000);
    }

    if (reqIdAtStart !== loadRequestId || symAtStart !== activeSymbol || tfAtStart !== activeTimeframe) {
      return;
    }

    const added = chartEngine.prependCandles(older);
    if (added === 0) {
      reachedHistoryStart = true;
    }
  } catch {
    // keep existing bars
  } finally {
    isLoadingHistory = false;
    if (reqIdAtStart === loadRequestId && symAtStart === activeSymbol && tfAtStart === activeTimeframe) {
      updateFeedCountBadge();
    }
  }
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

function renderWatchlist() {
  el.watchlistList.innerHTML = MARKETS.map((m) => {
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
  }).join('');
}

// ================================================================
// PULSAR MTF STRATEGY RUNNER & ON-CHART HUD RENDERER
// ================================================================
function readStrategyInputs() {
  strategyConfig.maxEntries = Math.max(1, Math.min(6, parseInt(el.stratMaxEntries.value, 10) || 3));
  strategyConfig.slBufferPct = 0; // SL đặt đúng tại đỉnh/đáy Form
  strategyConfig.minMaturity = Math.max(55, Math.min(95, parseInt(el.stratMaturity.value, 10) || 75));
  strategyConfig.riskPct = Math.max(0.1, Math.min(20, parseFloat(el.stratRiskPct.value) || 2));
  strategyConfig.showOverlay = Boolean(el.stratShowOverlay.checked);

  const dirLabel =
    strategyConfig.direction === 'long'
      ? 'Độc BUY'
      : strategyConfig.direction === 'short'
        ? 'Độc SELL'
        : 'Cả 2';
  el.stratDirTag.textContent = dirLabel;
  el.stratDirTag.className = `dir-tag ${strategyConfig.direction}`;
  el.hudModePill.textContent = `${dirLabel} · Max ${strategyConfig.maxEntries} · SL -${strategyConfig.riskPct}%`;
}

function formatShortDate(ts, withYear = false) {
  if (ts == null) return '--';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  const base = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
  return withYear ? `${base}/${String(d.getFullYear()).slice(-2)}` : base;
}

function formatFullDateTime(ts) {
  if (ts == null) return '--';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function renderStrategyResults(result, sourceLabel) {
  const market = getMarket(activeSymbol);
  const { summary, trades, liveStatus, period } = result;

  el.stratTradeCount.textContent = String(summary.totalTrades);

  // Backtest Period (Start Date -> End Date)
  if (period && period.startTime != null && period.endTime != null) {
    el.kpiPeriod.textContent = `${formatShortDate(period.startTime)} → ${formatShortDate(period.endTime, true)} (${Math.round(period.days)}n)`;
    const tooltipLines = [
      `Bắt đầu quét (5m): ${formatFullDateTime(period.startTime)}`,
      `Kết thúc quét (5m): ${formatFullDateTime(period.endTime)} (${period.days.toFixed(1)} ngày)`,
      `Dữ liệu bồi 1m từ: ${formatFullDateTime(period.start1mTime)}`,
      `Lệnh đầu tiên: ${formatFullDateTime(period.firstTradeTime)}`,
      `Lệnh gần nhất: ${formatFullDateTime(period.lastTradeTime)}`,
    ];
    el.kpiPeriod.title = tooltipLines.join('\n');
  } else {
    el.kpiPeriod.textContent = '--';
    el.kpiPeriod.title = '';
  }

  // Net PnL (% TK)
  const netSign = summary.netProfitPct >= 0 ? '+' : '';
  const compSign = summary.compoundedReturnPct >= 0 ? '+' : '';
  const totRSign = summary.totalR >= 0 ? '+' : '';
  el.kpiNetProfit.textContent = `${netSign}${summary.netProfitPct.toFixed(2)}%`;
  el.kpiNetProfit.className = `hud-val ${summary.netProfitPct >= 0 ? 'pnl-pos' : 'pnl-neg'}`;
  el.kpiNetPct.textContent = `${compSign}${summary.compoundedReturnPct.toFixed(2)}% · ${totRSign}${summary.totalR.toFixed(2)}R`;

  // Win Rate
  el.kpiWinRate.innerHTML = `<span>${summary.winRate.toFixed(1)}%</span> <span class="hud-muted">(${summary.wins}W / ${summary.losses}L)</span>`;
  el.kpiWinRate.className = `hud-val ${summary.winRate >= 50 ? 'pnl-pos' : ''}`;

  // Profit Factor & Avg R
  const pfStr = summary.profitFactor >= 99 ? '∞' : summary.profitFactor.toFixed(2);
  const avgRStr = `${summary.avgR >= 0 ? '+' : ''}${summary.avgR.toFixed(2)}R`;
  el.kpiProfitFactor.innerHTML = `<span>${pfStr}</span> <span class="hud-muted">(${avgRStr})</span>`;
  el.kpiProfitFactor.className = `hud-val ${summary.profitFactor >= 1.2 ? 'pnl-pos' : summary.profitFactor < 1 && summary.totalTrades > 0 ? 'pnl-neg' : ''}`;

  // Total Trades
  el.kpiTotalTrades.innerHTML = `${summary.totalTrades} <span class="hud-muted">(E1:${summary.entry1Count} B:${summary.addonCount} · L:${summary.longCount} S:${summary.shortCount})</span>`;

  // Max Drawdown (%)
  el.kpiMaxDD.textContent = `-${summary.maxDrawdownPct.toFixed(2)}%`;
  el.kpiMaxDD.className = `hud-val ${summary.maxDrawdownPct > 0 ? 'pnl-neg' : ''}`;

  // Avg Win / Avg Loss (%)
  el.kpiAvgWL.innerHTML = `<span class="pnl-pos">+${summary.avgWinPct.toFixed(2)}%</span> / <span class="pnl-neg">-${summary.avgLossPct.toFixed(2)}%</span>`;

  // Best / Worst (%)
  el.kpiBestWorst.innerHTML = `<span class="pnl-pos">+${summary.bestTradePct.toFixed(2)}%</span> / <span class="pnl-neg">${summary.worstTradePct.toFixed(2)}%</span>`;

  // Live Status Line + Dot
  let stateCls = '';
  let badgeText = '';
  const srcTag =
    sourceLabel === 'binance_futures'
      ? 'Perp'
      : sourceLabel === 'binance_spot'
        ? 'Spot'
        : sourceLabel === 'yahoo'
          ? market.exchange
          : 'Sim';

  if (liveStatus.activeCampaign) {
    const c = liveStatus.activeCampaign;
    stateCls = c.side === 'LONG' ? 'buy-ready' : 'sell-ready';
    badgeText = `${srcTag} · Đang chạy ${c.side} (${c.entriesCount}/${c.maxEntries} lệnh)`;
  } else if (liveStatus.latestForm45) {
    const f = liveStatus.latestForm45;
    if (f.outside4060) stateCls = f.type === 'BUY' ? 'buy-ready' : 'sell-ready';
    badgeText = `${srcTag} · Form 45m: ${f.type} ${f.maturityPct}%${f.outside4060 ? ' ★ Ngoài 40–60' : ' (trong 40–60)'}`;
  } else {
    badgeText = `${srcTag} · Đang chờ Form 45m`;
  }

  el.stratLiveBadge.className = `hud-status-line ${stateCls}`;
  el.stratLiveBadge.textContent = badgeText;
  el.hudStatusDot.className = `hud-dot ${stateCls}`;

  // Compact Trade List inside HUD (newest first)
  if (!trades.length) {
    el.stratTradesTbody.innerHTML =
      '<tr><td colspan="5" class="hud-empty">Chưa có lệnh theo bộ lọc hiện tại.</td></tr>';
    return;
  }

  const ordered = [...trades].reverse();
  el.stratTradesTbody.innerHTML = ordered
    .map((t) => {
      const up = t.pnlPct >= 0;
      const sideCls = t.side === 'LONG' ? 'side-long' : 'side-short';
      const shortReason = t.status === 'OPEN' ? 'Mở' : t.exitReason === 'STOP LOSS' ? 'SL' : 'EXIT';
      return `
        <tr class="strat-row" data-jump-time="${t.entryTime}" title="#${t.id} ${t.tag} ${t.side} | Vào ${formatPrice(t.entryPrice, market.decimals)} | SL ${formatPrice(t.slPrice, market.decimals)} | Ra ${t.exitPrice != null ? formatPrice(t.exitPrice, market.decimals) : '--'} (${t.exitReason})">
          <td>#${t.id}</td>
          <td class="${sideCls}">E${t.entryNum} ${t.side === 'LONG' ? 'B' : 'S'}</td>
          <td>${formatTime(t.entryTime, '5m')}</td>
          <td>${shortReason}</td>
          <td class="${up ? 'pnl-pos' : 'pnl-neg'}"><strong>${up ? '+' : ''}${t.pnlPct.toFixed(2)}%</strong></td>
        </tr>
      `;
    })
    .join('');
}

function recomputeStrategyFromCache() {
  if (!currentMtfData || currentMtfSymbol !== activeSymbol) return;
  readStrategyInputs();
  currentStrategyResult = runPulsarMTFStrategy(currentMtfData, strategyConfig);
  chartEngine.setStrategyResult(currentStrategyResult, strategyConfig.showOverlay);
  renderStrategyResults(currentStrategyResult, currentMtfData.source);
}

async function runStrategyForActiveSymbol(forceRefresh = false) {
  const reqId = ++strategyRequestId;
  const symbolAtStart = activeSymbol;
  const market = getMarket(symbolAtStart);

  readStrategyInputs();
  el.stratRunBtn.disabled = true;
  el.stratLiveBadge.className = 'hud-status-line';
  el.stratLiveBadge.textContent = 'Đang quét 45m / 5m / 1m...';

  try {
    const data = await fetchMultiTimeframeData(market, forceRefresh);
    if (reqId !== strategyRequestId || symbolAtStart !== activeSymbol) return;

    currentMtfData = data;
    currentMtfSymbol = symbolAtStart;
    recomputeStrategyFromCache();

    const tfMap = { '1m': data.candles1m, '5m': data.candles5m, '45m': data.candles45m };
    const matchedCandles = tfMap[activeTimeframe];
    if (matchedCandles && matchedCandles.length) {
      if (matchedCandles.length > chartEngine.candles.length) {
        chartEngine.setData({
          symbol: symbolAtStart,
          timeframe: activeTimeframe,
          decimals: market.decimals,
          candles: [...matchedCandles],
          resetView: false,
        });
        updateFeedCountBadge();
      }
    }
  } catch {
    if (reqId === strategyRequestId) {
      el.stratLiveBadge.textContent = 'Lỗi tải dữ liệu đa khung';
    }
  } finally {
    if (reqId === strategyRequestId) {
      el.stratRunBtn.disabled = false;
    }
  }
}

async function loadMarket(symbol, timeframe) {
  const reqId = ++loadRequestId;
  const symbolChanged = symbol !== activeSymbol || currentMtfSymbol !== symbol;

  if (unsubscribeFeed) {
    unsubscribeFeed();
    unsubscribeFeed = null;
  }

  activeSymbol = symbol;
  activeTimeframe = timeframe;
  isLoadingHistory = false;
  reachedHistoryStart = false;

  const market = getMarket(symbol);
  el.activeSymbolName.textContent = market.symbol;
  el.activeSymbolExchange.textContent = market.exchange;
  renderWatchlist();

  let candles = null;
  let isLiveFeed = false;

  if (!symbolChanged && currentMtfData && (timeframe === '1m' || timeframe === '5m' || timeframe === '45m')) {
    const map = { '1m': currentMtfData.candles1m, '5m': currentMtfData.candles5m, '45m': currentMtfData.candles45m };
    if (map[timeframe]?.length) {
      candles = [...map[timeframe]];
      isLiveFeed = currentMtfData.source !== 'sim';
    }
  }

  if (!candles) {
    const initialCountMap = {
      '1m': 12000,
      '5m': 12000,
      '15m': 8000,
      '45m': 2500,
      '1h': 6000,
      '4h': 4000,
      '1d': 3000,
      '1w': 1000,
    };
    const initialCount = initialCountMap[timeframe] || 6000;
    if (market.live) {
      setFeedBadge('', `Đang tải ${market.exchange}...`);
      try {
        if (market.provider === 'yahoo') {
          candles = await fetchYahooKlines(market.apiSymbol, timeframe);
        } else {
          candles = await fetchBinanceKlines(symbol, timeframe, initialCount);
        }
        if (reqId !== loadRequestId) return;
        isLiveFeed = Array.isArray(candles) && candles.length > 0;
      } catch {
        candles = null;
      }
    }

    if (!candles || candles.length === 0) {
      candles = generateSimulatedCandles(market, timeframe, 6000);
    }
  }

  if (reqId !== loadRequestId) return;
  currentFeedIsLive = isLiveFeed;

  const last = candles[candles.length - 1];
  const firstRef = candles[Math.max(0, candles.length - 25)];
  const changePct = firstRef ? ((last.close - firstRef.open) / firstRef.open) * 100 : 0;

  liveQuotes[symbol] = {
    ...liveQuotes[symbol],
    price: last.close,
    changePct,
  };

  chartEngine.setData({
    symbol,
    timeframe,
    decimals: market.decimals,
    candles,
    resetView: true,
  });

  updateFeedCountBadge();
  renderWatchlist();

  const onIncomingCandle = (c) => {
    chartEngine.updateLiveCandle(c);
    const prevOpen = firstRef?.open || c.open;
    liveQuotes[symbol].price = c.close;
    liveQuotes[symbol].changePct = ((c.close - prevOpen) / prevOpen) * 100;
    renderWatchlist();
  };

  if (isLiveFeed) {
    const statusHandler = (mode) => {
      if (!isLoadingHistory) {
        if (mode === 'live') updateFeedCountBadge();
        else setFeedBadge('sim', 'Reconnecting...');
      }
    };
    if (market.provider === 'yahoo') {
      unsubscribeFeed = subscribeYahooKline(market.apiSymbol, timeframe, onIncomingCandle, statusHandler);
    } else {
      unsubscribeFeed = subscribeBinanceKline(symbol, timeframe, onIncomingCandle, statusHandler);
    }
  } else {
    unsubscribeFeed = createSimulatedTicker(market, timeframe, last, onIncomingCandle);
  }

  if (symbolChanged || !currentStrategyResult) {
    runStrategyForActiveSymbol(false);
  } else {
    chartEngine.setStrategyResult(currentStrategyResult, strategyConfig.showOverlay);
  }
}

async function refreshWatchlistTickers() {
  try {
    const [binanceTickers, yahooTickers] = await Promise.all([
      fetchBinanceTickers(MARKETS).catch(() => ({})),
      fetchYahooTickers(MARKETS).catch(() => ({})),
    ]);
    const combined = { ...binanceTickers, ...yahooTickers };
    for (const [sym, data] of Object.entries(combined)) {
      liveQuotes[sym] = { ...liveQuotes[sym], ...data };
    }
    renderWatchlist();
  } catch {
    // keep baseline quotes
  }
}

// Drawing tool selection
const TOOL_HINTS = {
  trendline: 'Trend Line: Click điểm đầu, rồi click điểm cuối',
  hline: 'Đường ngang: Click vị trí bất kỳ trên chart',
  vline: 'Đường dọc: Click vị trí bất kỳ trên chart',
  fib: 'Fibonacci: Click đỉnh/đáy 1, rồi click điểm 2',
  rect: 'Khung vùng giá: Click góc 1, rồi góc đối diện',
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

// Make Strategy HUD draggable inside chart stage
function bindHudDragging() {
  const hud = el.strategyHud;
  const handle = el.hudDragHandle;
  const stage = document.getElementById('chartStage');
  if (!hud || !handle || !stage) return;

  let dragging = false;
  let offsetX = 0;
  let offsetY = 0;

  handle.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    const hudRect = hud.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    dragging = true;
    offsetX = e.clientX - hudRect.left;
    offsetY = e.clientY - hudRect.top;
    // Switch from right-anchored to left-anchored smoothly
    hud.style.left = `${hudRect.left - stageRect.left}px`;
    hud.style.top = `${hudRect.top - stageRect.top}px`;
    hud.style.right = 'auto';
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const stageRect = stage.getBoundingClientRect();
    const hudW = hud.offsetWidth;
    const hudH = hud.offsetHeight;
    let nextLeft = e.clientX - stageRect.left - offsetX;
    let nextTop = e.clientY - stageRect.top - offsetY;
    nextLeft = Math.min(Math.max(nextLeft, 6), Math.max(6, stageRect.width - hudW - 6));
    nextTop = Math.min(Math.max(nextTop, 6), Math.max(6, stageRect.height - hudH - 6));
    hud.style.left = `${Math.round(nextLeft)}px`;
    hud.style.top = `${Math.round(nextTop)}px`;
  });

  window.addEventListener('mouseup', () => {
    dragging = false;
  });
}

// Wire UI Events
function bindUIEvents() {
  bindHudDragging();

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

  const closeAllMenus = () => {
    chartTypeMenu.classList.remove('open');
    indicatorsMenu.classList.remove('open');
    el.strategySettingsMenu.classList.remove('open');
  };

  chartTypeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = chartTypeMenu.classList.contains('open');
    closeAllMenus();
    if (!isOpen) chartTypeMenu.classList.add('open');
  });

  indicatorsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = indicatorsMenu.classList.contains('open');
    closeAllMenus();
    if (!isOpen) indicatorsMenu.classList.add('open');
  });

  el.strategySettingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = el.strategySettingsMenu.classList.contains('open');
    closeAllMenus();
    if (!isOpen) el.strategySettingsMenu.classList.add('open');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.dropdown-wrap') && !e.target.closest('#hudSettingsBtn')) {
      closeAllMenus();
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

  // Strategy Settings Controls
  el.stratDirGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    el.stratDirGroup.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    strategyConfig.direction = btn.dataset.dir;
    recomputeStrategyFromCache();
  });

  for (const inputEl of [el.stratMaxEntries, el.stratMaturity, el.stratRiskPct]) {
    inputEl.addEventListener('change', () => recomputeStrategyFromCache());
  }

  el.stratShowOverlay.addEventListener('change', () => {
    strategyConfig.showOverlay = el.stratShowOverlay.checked;
    chartEngine.setStrategyResult(currentStrategyResult, strategyConfig.showOverlay);
  });

  el.stratShowHud.addEventListener('change', () => {
    el.strategyHud.classList.toggle('hidden', !el.stratShowHud.checked);
  });

  el.stratRunBtn.addEventListener('click', () => runStrategyForActiveSymbol(true));

  // HUD Header Buttons
  el.hudRefreshBtn.addEventListener('click', () => runStrategyForActiveSymbol(true));

  el.hudSettingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = el.strategySettingsMenu.classList.contains('open');
    closeAllMenus();
    if (!isOpen) el.strategySettingsMenu.classList.add('open');
  });

  el.hudTradesBtn.addEventListener('click', () => {
    el.strategyHud.classList.remove('collapsed');
    el.hudCollapseBtn.textContent = '−';
    el.hudTradesWrap.classList.toggle('hidden');
    el.hudTradesBtn.classList.toggle('active', !el.hudTradesWrap.classList.contains('hidden'));
  });

  el.hudCollapseBtn.addEventListener('click', () => {
    el.strategyHud.classList.toggle('collapsed');
    el.hudCollapseBtn.textContent = el.strategyHud.classList.contains('collapsed') ? '+' : '−';
  });

  // Click trade row inside HUD to jump chart to that entry
  el.stratTradesTbody.addEventListener('click', (e) => {
    const row = e.target.closest('tr[data-jump-time]');
    if (!row) return;
    const ts = Number(row.dataset.jumpTime);
    if (Number.isFinite(ts)) {
      chartEngine.scrollToTimestamp(ts);
    }
  });

  // Zoom / Fit / Auto-Scale / Export / Theme / Sidebar
  document.getElementById('zoomInBtn').addEventListener('click', () => chartEngine.zoom(1.25));
  document.getElementById('zoomOutBtn').addEventListener('click', () => chartEngine.zoom(0.8));
  if (autoScaleBtn) {
    autoScaleBtn.addEventListener('click', () => chartEngine.enableAutoScale());
  }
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

  // Core Assets Watchlist Click
  el.watchlistList.addEventListener('click', (e) => {
    const row = e.target.closest('.wl-item');
    if (!row) return;
    loadMarket(row.dataset.sym, activeTimeframe);
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'Escape') {
      closeAllMenus();
      setActiveTool('crosshair');
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      drawingManager.undo(activeSymbol);
      chartEngine.requestRender();
    } else if (e.key.toLowerCase() === 'r') {
      chartEngine.resetView();
    } else if (e.key.toLowerCase() === 'a') {
      chartEngine.enableAutoScale();
    }
  });
}

// Bootstrap
readStrategyInputs();
bindUIEvents();
renderWatchlist();
refreshWatchlistTickers();
loadMarket(activeSymbol, activeTimeframe);
setInterval(refreshWatchlistTickers, 15000);

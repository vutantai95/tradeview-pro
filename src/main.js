import { MARKETS, getMarket, formatPrice, formatVolume, formatTime } from './data/markets.js';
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
import { PaperTrader } from './trading/PaperTrader.js';
import { DEFAULT_STRATEGY_CONFIG, runPulsarMTFStrategy } from './strategy/PulsarFormStrategy.js';

// Application State
let activeSymbol = 'BTCUSDT.P';
let activeTimeframe = '5m';
let activeCategory = 'all';
let searchTerm = '';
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

  // Strategy Tester UI
  stratTradeCount: document.getElementById('stratTradeCount'),
  stratDirGroup: document.getElementById('stratDirGroup'),
  stratMaxEntries: document.getElementById('stratMaxEntries'),
  stratMaturity: document.getElementById('stratMaturity'),
  stratRiskPct: document.getElementById('stratRiskPct'),
  stratShowOverlay: document.getElementById('stratShowOverlay'),
  stratRunBtn: document.getElementById('stratRunBtn'),
  stratLiveBadge: document.getElementById('stratLiveBadge'),
  stratTradesTbody: document.getElementById('stratTradesTbody'),
  kpiNetProfit: document.getElementById('kpiNetProfit'),
  kpiNetPct: document.getElementById('kpiNetPct'),
  kpiWinRate: document.getElementById('kpiWinRate'),
  kpiWinLoss: document.getElementById('kpiWinLoss'),
  kpiProfitFactor: document.getElementById('kpiProfitFactor'),
  kpiAvgR: document.getElementById('kpiAvgR'),
  kpiTotalTrades: document.getElementById('kpiTotalTrades'),
  kpiBreakdown: document.getElementById('kpiBreakdown'),
  kpiMaxDD: document.getElementById('kpiMaxDD'),
  kpiMaxDDPct: document.getElementById('kpiMaxDDPct'),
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
    // Giữ nguyên dữ liệu hiện có nếu lỗi mạng tạm thời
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

  el.detailName.textContent = `${market.name} (${market.exchange})`;
  el.detailPrice.textContent = formatPrice(q.price, market.decimals);
  const up = q.changePct >= 0;
  el.detailChange.textContent = `${up ? '+' : ''}${q.changePct.toFixed(2)}%`;
  el.detailChange.className = `detail-change ${up ? 'pnl-pos' : 'pnl-neg'}`;
  el.detailHigh.textContent = formatPrice(q.high, market.decimals);
  el.detailLow.textContent = formatPrice(q.low, market.decimals);
  el.detailVol.textContent = formatVolume(q.volume);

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
            <div class="wl-sym">${m.symbol}<span class="${m.live ? 'wl-live-tag' : 'wl-sim-tag'}">${m.live ? 'LIVE' : 'SIM'}</span></div>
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

// ================================================================
// PULSAR MTF STRATEGY RUNNER & RESULT TABLE RENDERER
// ================================================================
function readStrategyInputs() {
  strategyConfig.maxEntries = Math.max(1, Math.min(6, parseInt(el.stratMaxEntries.value, 10) || 3));
  strategyConfig.slBufferPct = 0; // SL đặt đúng tại đỉnh/đáy Form
  strategyConfig.minMaturity = Math.max(55, Math.min(95, parseInt(el.stratMaturity.value, 10) || 75));
  strategyConfig.riskPct = Math.max(0.1, Math.min(20, parseFloat(el.stratRiskPct.value) || 2));
  strategyConfig.showOverlay = Boolean(el.stratShowOverlay.checked);
}

function renderStrategyResults(result, sourceLabel) {
  const market = getMarket(activeSymbol);
  const { summary, trades, liveStatus } = result;

  el.stratTradeCount.textContent = String(summary.totalTrades);

  // KPI 1: Tổng lợi nhuận (% TK) - cộng dồn đơn & lãi kép
  const netSign = summary.netProfitPct >= 0 ? '+' : '';
  const compSign = summary.compoundedReturnPct >= 0 ? '+' : '';
  const totRSign = summary.totalR >= 0 ? '+' : '';
  el.kpiNetProfit.textContent = `${netSign}${summary.netProfitPct.toFixed(2)}%`;
  el.kpiNetProfit.className = `kpi-value ${summary.netProfitPct >= 0 ? 'pnl-pos' : 'pnl-neg'}`;
  el.kpiNetPct.textContent = `Lãi kép: ${compSign}${summary.compoundedReturnPct.toFixed(2)}% · ${totRSign}${summary.totalR.toFixed(2)}R`;

  // KPI 2: Win Rate
  el.kpiWinRate.textContent = `${summary.winRate.toFixed(1)}%`;
  el.kpiWinRate.className = `kpi-value ${summary.winRate >= 50 ? 'pnl-pos' : ''}`;
  el.kpiWinLoss.textContent = `${summary.wins} thắng / ${summary.losses} thua${summary.openCount ? ` (${summary.openCount} mở)` : ''}`;

  // KPI 3: Profit Factor
  el.kpiProfitFactor.textContent = summary.profitFactor >= 99 ? '∞' : summary.profitFactor.toFixed(2);
  el.kpiProfitFactor.className = `kpi-value ${summary.profitFactor >= 1.2 ? 'pnl-pos' : summary.profitFactor < 1 && summary.totalTrades > 0 ? 'pnl-neg' : ''}`;
  el.kpiAvgR.textContent = `Avg R: ${summary.avgR >= 0 ? '+' : ''}${summary.avgR.toFixed(2)}R · SL = -${summary.riskPct}%`;

  // KPI 4: Total Trades
  el.kpiTotalTrades.textContent = `${summary.totalTrades} lệnh`;
  el.kpiBreakdown.textContent = `E1: ${summary.entry1Count} · Bồi: ${summary.addonCount} | L:${summary.longCount} S:${summary.shortCount}`;

  // KPI 5: Max Drawdown (%)
  el.kpiMaxDD.textContent = `-${summary.maxDrawdownPct.toFixed(2)}%`;
  el.kpiMaxDD.className = `kpi-value ${summary.maxDrawdownPct > 0 ? 'pnl-neg' : ''}`;
  el.kpiMaxDDPct.textContent = `Lãi kép DD: -${summary.maxDrawdownCompoundPct.toFixed(2)}%`;

  // KPI 6: Avg Win (%) / Avg Loss (%)
  el.kpiAvgWL.innerHTML = `<span class="pnl-pos">+${summary.avgWinPct.toFixed(2)}%</span> / <span class="pnl-neg">-${summary.avgLossPct.toFixed(2)}%</span>`;
  el.kpiBestWorst.textContent = `Max: +${summary.bestTradePct.toFixed(2)}% · Min: ${summary.worstTradePct.toFixed(2)}%`;

  // Live Status Badge
  let badgeClass = 'strat-live-badge';
  let badgeText = '';
  const srcTag =
    sourceLabel === 'binance_futures'
      ? 'Binance Futures 45m/5m/1m'
      : sourceLabel === 'binance_spot'
        ? 'Binance Spot 45m/5m/1m'
        : sourceLabel === 'yahoo'
          ? `${market.exchange} 45m/5m/1m`
          : 'Mô phỏng 45m/5m/1m';
  if (liveStatus.activeCampaign) {
    const c = liveStatus.activeCampaign;
    badgeClass += c.side === 'LONG' ? ' buy-ready' : ' sell-ready';
    badgeText = `${srcTag} · Đang chạy ${c.side} (${c.entriesCount}/${c.maxEntries} lệnh)`;
  } else if (liveStatus.latestForm45) {
    const f = liveStatus.latestForm45;
    if (f.outside4060) badgeClass += f.type === 'BUY' ? ' buy-ready' : ' sell-ready';
    badgeText = `${srcTag} · Form 45m: ${f.type} ${f.maturityPct}%${f.outside4060 ? ' ★ Ngoài 40–60' : ' (trong 40–60)'}`;
  } else {
    badgeText = `${srcTag} · Đang chờ Form 45m`;
  }
  el.stratLiveBadge.className = badgeClass;
  el.stratLiveBadge.textContent = badgeText;

  // Detailed Trades Table (newest first)
  if (!trades.length) {
    el.stratTradesTbody.innerHTML =
      '<tr><td colspan="12" class="empty-row">Chưa phát sinh lệnh nào theo bộ lọc hiện tại. Thử đổi Hướng đánh (Cả 2) hoặc giảm Form chín (%).</td></tr>';
    return;
  }

  const ordered = [...trades].reverse();
  el.stratTradesTbody.innerHTML = ordered
    .map((t) => {
      const up = t.pnlPct >= 0;
      const moveUp = (t.priceMovePct || 0) >= 0;
      const sideCls = t.side === 'LONG' ? 'side-long' : 'side-short';
      const tagCls = t.entryNum === 1 ? 'e1' : 'addon';
      const reasonCls = t.status === 'OPEN' ? 'open' : t.exitReason === 'STOP LOSS' ? 'sl' : 'exit';
      const exitTimeTxt = t.exitTime ? formatTime(t.exitTime, '5m') : 'Đang mở';
      const rSign = t.rMultiple >= 0 ? '+' : '';
      return `
        <tr class="strat-row" data-jump-time="${t.entryTime}" title="Bấm để nhảy biểu đồ tới điểm vào lệnh #${t.id}">
          <td>#${t.id}</td>
          <td><span class="tag-pill ${tagCls}">${t.tag}</span></td>
          <td class="${sideCls}">${t.side}</td>
          <td>${formatTime(t.entryTime, '5m')}</td>
          <td>${formatPrice(t.entryPrice, market.decimals)}</td>
          <td>${formatPrice(t.slPrice, market.decimals)}</td>
          <td>${exitTimeTxt}</td>
          <td>${t.exitPrice != null ? formatPrice(t.exitPrice, market.decimals) : '--'}</td>
          <td><span class="reason-pill ${reasonCls}">${t.exitReason}</span></td>
          <td class="${moveUp ? 'pnl-pos' : 'pnl-neg'}">${moveUp ? '+' : ''}${(t.priceMovePct || 0).toFixed(2)}%</td>
          <td class="${up ? 'pnl-pos' : 'pnl-neg'}"><strong>${up ? '+' : ''}${t.pnlPct.toFixed(2)}%</strong></td>
          <td class="${up ? 'pnl-pos' : 'pnl-neg'}">${rSign}${t.rMultiple.toFixed(2)}R</td>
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

  el.stratRunBtn.disabled = true;
  el.stratLiveBadge.className = 'strat-live-badge';
  el.stratLiveBadge.textContent = 'Đang quét 45m / 5m / 1m...';

  try {
    const data = await fetchMultiTimeframeData(market, forceRefresh);
    if (reqId !== strategyRequestId || symbolAtStart !== activeSymbol) return;

    currentMtfData = data;
    currentMtfSymbol = symbolAtStart;
    recomputeStrategyFromCache();

    // Đồng bộ toàn bộ nến đa khung lên chart nếu người dùng đang xem 1m, 5m hoặc 45m (không cắt 600 nến)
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

  // Nếu đã có dữ liệu MTF đồng bộ cho đúng symbol & khung 1m/5m/45m thì dùng trọn bộ không cắt bớt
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

  updateFeedCountBadge();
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
    updatePriceUI();
  } catch {
    // keep baseline quotes if offline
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

// Draggable bottom panel height resizer
function bindPanelResizer() {
  const resizer = document.getElementById('panelResizer');
  const panel = document.getElementById('bottomPanel');
  if (!resizer || !panel) return;

  let dragging = false;
  let startY = 0;
  let startH = 0;

  resizer.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    startY = e.clientY;
    startH = panel.getBoundingClientRect().height;
    panel.classList.remove('collapsed');
    resizer.classList.add('dragging');
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dy = startY - e.clientY;
    const nextH = Math.min(Math.max(startH + dy, 110), window.innerHeight * 0.65);
    panel.style.height = `${Math.round(nextH)}px`;
    chartEngine.resize();
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('dragging');
    chartEngine.resize();
  });
}

// Wire UI Events
function bindUIEvents() {
  bindPanelResizer();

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

  // Strategy Tester Controls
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

  el.stratRunBtn.addEventListener('click', () => runStrategyForActiveSymbol(true));

  // Click any trade row in strategy results to jump chart to that entry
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
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'Escape') {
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
bindUIEvents();
renderWatchlist();
refreshWatchlistTickers();
loadMarket(activeSymbol, activeTimeframe);
setInterval(refreshWatchlistTickers, 15000);

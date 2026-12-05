import { computeAllIndicators } from '../indicators/technical.js';
import { formatPrice, formatTime, formatVolume } from '../data/markets.js';

const PRICE_AXIS_W = 74;
const TIME_AXIS_H = 26;

export class ChartEngine {
  constructor(canvas, drawingManager, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.drawings = drawingManager;
    this.callbacks = callbacks;

    this.candles = [];
    this.indicators = null;
    this.symbol = 'BTCUSDT';
    this.timeframe = '1h';
    this.decimals = 2;
    this.chartType = 'candles'; // candles | hollow | heikin | line | area
    this.enabled = {
      ema20: true,
      sma50: true,
      bb: false,
      volume: true,
      psspec: true,
      rsi: false,
      macd: false,
    };

    // Viewport state
    this.barWidth = 10;
    this.rightOffsetBars = 8; // empty space on the right
    this.scrollOffset = 0; // bars scrolled back from latest
    this.priceZoom = 1;
    this.autoScale = true;
    this.manualBounds = null; // { min, max } khi kéo tự do lên/xuống hoặc co giãn trục giá

    // Pointer interaction state
    this.mouse = { x: -1, y: -1, inside: false };
    this.drag = { active: false, mode: null, startX: 0, startY: 0, startScroll: 0, startZoom: 1 };

    this.width = 0;
    this.height = 0;
    this.dpr = window.devicePixelRatio || 1;
    this.rafPending = false;

    this.strategyResult = null;
    this.showStrategyOverlay = true;

    this.bindEvents();
    this.resize();
  }

  getThemeColors() {
    const s = getComputedStyle(document.documentElement);
    const get = (v) => s.getPropertyValue(v).trim();
    return {
      bg: get('--bg-main') || '#131722',
      panel: get('--bg-panel') || '#1e222d',
      border: get('--border') || '#2a2e39',
      grid: get('--grid-line') || 'rgba(42,46,57,0.7)',
      text: get('--text-primary') || '#d1d4dc',
      textSec: get('--text-secondary') || '#868993',
      bull: get('--bull') || '#26a69a',
      bear: get('--bear') || '#ef5350',
      accent: get('--accent') || '#2962ff',
      crosshair: get('--crosshair') || '#758696',
    };
  }

  setData({ symbol, timeframe, decimals, candles, resetView = true }) {
    this.symbol = symbol;
    this.timeframe = timeframe;
    this.decimals = decimals;
    this.candles = candles;
    this.indicators = computeAllIndicators(candles);
    if (resetView) {
      this.resetView();
    } else {
      this.requestRender();
    }
    this.emitHover(this.candles.length - 1);
  }

  updateLiveCandle(candle) {
    if (!this.candles.length) return;
    const last = this.candles[this.candles.length - 1];
    if (candle.time === last.time) {
      this.candles[this.candles.length - 1] = candle;
    } else if (candle.time > last.time) {
      this.candles.push(candle);
      if (this.candles.length > 150000) this.candles.shift();
    }
    this.indicators = computeAllIndicators(this.candles);
    this.requestRender();
    if (!this.mouse.inside) {
      this.emitHover(this.candles.length - 1);
    }
  }

  prependCandles(olderCandles) {
    if (!olderCandles || !olderCandles.length || !this.candles.length) return 0;
    const oldestTime = this.candles[0].time;
    const uniqueOlder = olderCandles.filter((c) => c.time < oldestTime);
    if (!uniqueOlder.length) return 0;

    this.candles = uniqueOlder.concat(this.candles);
    this.drawings.shiftIndices(this.symbol, uniqueOlder.length);
    this.indicators = computeAllIndicators(this.candles);
    this.requestRender();
    return uniqueOlder.length;
  }

  checkNeedMoreHistory() {
    if (!this.candles.length || !this.callbacks.onNeedMoreHistory) return;
    const plotW = Math.max(this.width - PRICE_AXIS_W, 100);
    const { startIdx } = this.getVisibleRange(plotW);
    if (startIdx <= 60) {
      this.callbacks.onNeedMoreHistory(this.candles[0]);
    }
  }

  setChartType(type) {
    this.chartType = type;
    this.requestRender();
  }

  setIndicator(name, active) {
    this.enabled[name] = active;
    this.requestRender();
  }

  setStrategyResult(result, showOverlay = true) {
    this.strategyResult = result;
    this.showStrategyOverlay = showOverlay;
    this.requestRender();
  }

  findNearestIndexByTime(ts) {
    if (!this.candles.length || ts == null) return -1;
    let lo = 0;
    let hi = this.candles.length - 1;
    if (ts <= this.candles[0].time) return 0;
    if (ts >= this.candles[hi].time) return hi;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const mt = this.candles[mid].time;
      if (mt === ts) return mid;
      if (mt < ts) lo = mid + 1;
      else hi = mid - 1;
    }
    return Math.max(0, hi);
  }

  scrollToTimestamp(ts) {
    const idx = this.findNearestIndexByTime(ts);
    if (idx < 0) return;
    const plotW = Math.max(this.width - PRICE_AXIS_W, 200);
    const halfBars = (plotW / this.barWidth) * 0.5;
    this.scrollOffset = this.candles.length - 1 + this.rightOffsetBars - idx - halfBars;
    this.autoScale = true;
    this.manualBounds = null;
    this.callbacks.onAutoScaleChange?.(true);
    this.clampScroll();
    this.requestRender();
  }

  enableAutoScale() {
    this.autoScale = true;
    this.manualBounds = null;
    this.priceZoom = 1;
    this.callbacks.onAutoScaleChange?.(true);
    this.requestRender();
  }

  resetView() {
    this.barWidth = 10;
    this.scrollOffset = 0;
    this.priceZoom = 1;
    this.autoScale = true;
    this.manualBounds = null;
    this.callbacks.onAutoScaleChange?.(true);
    this.requestRender();
  }

  zoom(factor, anchorX = null) {
    const plotW = Math.max(this.width - PRICE_AXIS_W, 100);
    const oldBarW = this.barWidth;
    const newBarW = Math.min(Math.max(oldBarW * factor, 0.6), 48);
    if (newBarW === oldBarW) return;

    const px = anchorX != null ? anchorX : plotW * 0.65;
    const barsFromRight = (plotW - px) / oldBarW;
    const targetIdx = this.candles.length - 1 + this.rightOffsetBars - this.scrollOffset - barsFromRight;

    this.barWidth = newBarW;
    const newBarsFromRight = (plotW - px) / newBarW;
    this.scrollOffset = Math.max(
      -this.rightOffsetBars,
      this.candles.length - 1 + this.rightOffsetBars - targetIdx - newBarsFromRight
    );
    this.clampScroll();
    this.checkNeedMoreHistory();
    this.requestRender();
  }

  clampScroll() {
    const maxScroll = Math.max(0, this.candles.length - 5);
    this.scrollOffset = Math.min(Math.max(this.scrollOffset, -120), maxScroll);
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.width = Math.max(rect.width, 200);
    this.height = Math.max(rect.height, 200);
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.requestRender();
  }

  exportPNG() {
    const link = document.createElement('a');
    link.download = `${this.symbol}_${this.timeframe}_tradeview.png`;
    link.href = this.canvas.toDataURL('image/png');
    link.click();
  }

  requestRender() {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.render();
    });
  }

  computeLayout() {
    const plotW = this.width - PRICE_AXIS_W;
    const usableH = this.height - TIME_AXIS_H;

    const hasPsspec = this.enabled.psspec;
    const hasRsi = this.enabled.rsi;
    const hasMacd = this.enabled.macd;
    const subCount = (hasPsspec ? 1 : 0) + (hasRsi ? 1 : 0) + (hasMacd ? 1 : 0);

    let subH = 0;
    if (subCount === 1) {
      subH = Math.min(Math.floor(usableH * (hasPsspec ? 0.28 : 0.22)), hasPsspec ? 195 : 140);
    } else if (subCount === 2) {
      subH = Math.min(Math.floor(usableH * 0.19), 135);
    } else if (subCount >= 3) {
      subH = Math.min(Math.floor(usableH * 0.15), 110);
    }
    const mainH = usableH - subH * subCount;

    const mainRect = { x: 0, y: 0, w: plotW, h: mainH };
    let nextY = mainH;
    const psspecRect = hasPsspec ? { x: 0, y: nextY, w: plotW, h: subH } : null;
    if (hasPsspec) nextY += subH;
    const rsiRect = hasRsi ? { x: 0, y: nextY, w: plotW, h: subH } : null;
    if (hasRsi) nextY += subH;
    const macdRect = hasMacd ? { x: 0, y: nextY, w: plotW, h: subH } : null;

    return { plotW, usableH, mainRect, psspecRect, rsiRect, macdRect };
  }

  indexToX(idx, plotW) {
    const rightEdgeIdx = this.candles.length - 1 + this.rightOffsetBars - this.scrollOffset;
    return plotW - (rightEdgeIdx - idx) * this.barWidth;
  }

  xToIndex(x, plotW) {
    const rightEdgeIdx = this.candles.length - 1 + this.rightOffsetBars - this.scrollOffset;
    return rightEdgeIdx - (plotW - x) / this.barWidth;
  }

  getVisibleRange(plotW) {
    const startIdx = Math.max(0, Math.floor(this.xToIndex(0, plotW)) - 2);
    const endIdx = Math.min(this.candles.length - 1, Math.ceil(this.xToIndex(plotW, plotW)) + 2);
    return { startIdx, endIdx };
  }

  getMainPriceBounds(series, startIdx, endIdx) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = startIdx; i <= endIdx; i++) {
      const c = series[i];
      if (!c) continue;
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
      if (this.enabled.bb && this.indicators) {
        const up = this.indicators.bb.upper[i];
        const lo = this.indicators.bb.lower[i];
        if (up != null && up > max) max = up;
        if (lo != null && lo < min) min = lo;
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || max === min) {
      min = 0;
      max = 100;
    }
    const mid = (max + min) / 2;
    const halfSpan = ((max - min) / 2) * 1.16 * this.priceZoom;
    return { min: mid - halfSpan, max: mid + halfSpan };
  }

  render() {
    const ctx = this.ctx;
    const colors = this.getThemeColors();
    const layout = this.computeLayout();
    const { plotW, usableH, mainRect, psspecRect, rsiRect, macdRect } = layout;

    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    if (!this.candles.length) return;

    const activeSeries = this.chartType === 'heikin' && this.indicators
      ? this.indicators.heikin
      : this.candles;

    const { startIdx, endIdx } = this.getVisibleRange(plotW);
    const bounds =
      !this.autoScale && this.manualBounds
        ? this.manualBounds
        : this.getMainPriceBounds(activeSeries, startIdx, endIdx);

    const padTop = 36;
    const padBot = this.enabled.volume ? 44 : 18;
    const innerH = Math.max(mainRect.h - padTop - padBot, 40);

    const priceToY = (p) => {
      return padTop + ((bounds.max - p) / (bounds.max - bounds.min)) * innerH;
    };
    const yToPrice = (y) => {
      return bounds.max - ((y - padTop) / innerH) * (bounds.max - bounds.min);
    };

    this._lastHelpers = {
      plotW,
      usableH,
      mainRect,
      bounds,
      innerH,
      priceToY,
      yToPrice,
      indexToX: (idx) => this.indexToX(idx, plotW),
      formatPrice: (p) => formatPrice(p, this.decimals),
    };

    // 1. Grid & Main Price Axis
    this.drawMainGridAndAxis(ctx, colors, mainRect, bounds, priceToY, yToPrice);
    this.drawTimeGridAndAxis(ctx, colors, plotW, usableH, startIdx, endIdx);

    // 2. Volume Histogram (bottom of main pane)
    if (this.enabled.volume) {
      this.drawVolume(ctx, colors, mainRect, startIdx, endIdx);
    }

    // 3. Price Series
    this.drawSeries(ctx, colors, mainRect, activeSeries, startIdx, endIdx, priceToY);

    // 4. Overlay Indicators
    if (this.indicators) {
      if (this.enabled.bb) {
        this.drawBollinger(ctx, mainRect, startIdx, endIdx, priceToY);
      }
      if (this.enabled.ema20) {
        this.drawOverlayLine(ctx, mainRect, this.indicators.ema20, '#f59e0b', 1.4, startIdx, endIdx, priceToY);
      }
      if (this.enabled.sma50) {
        this.drawOverlayLine(ctx, mainRect, this.indicators.sma50, '#38bdf8', 1.4, startIdx, endIdx, priceToY);
      }
    }

    // 5. Strategy Signals, Trigger Lines & SL Overlay
    if (this.showStrategyOverlay && this.strategyResult) {
      this.drawStrategyOverlay(ctx, colors, mainRect, startIdx, endIdx, priceToY);
    }

    // 5b. Drawings
    this.drawings.render(ctx, this.symbol, {
      indexToX: (idx) => this.indexToX(idx, plotW),
      priceToY,
      plotRect: mainRect,
      formatPrice: (p) => formatPrice(p, this.decimals),
    });

    // 6. Live Price Line + Badge
    this.drawLastPriceLine(ctx, colors, mainRect, priceToY);

    // 7. Sub-panes (Pulsar Spectrum / RSI / MACD)
    if (psspecRect && this.indicators) {
      this.drawPulsarSpectrumPane(ctx, colors, psspecRect, startIdx, endIdx);
    }
    if (rsiRect && this.indicators) {
      this.drawRsiPane(ctx, colors, rsiRect, startIdx, endIdx);
    }
    if (macdRect && this.indicators) {
      this.drawMacdPane(ctx, colors, macdRect, startIdx, endIdx);
    }

    // 8. Pane Borders & Axis Separators
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, this.height);
    ctx.moveTo(0, usableH + 0.5);
    ctx.lineTo(this.width, usableH + 0.5);
    if (psspecRect) {
      ctx.moveTo(0, psspecRect.y + 0.5);
      ctx.lineTo(this.width, psspecRect.y + 0.5);
    }
    if (rsiRect) {
      ctx.moveTo(0, rsiRect.y + 0.5);
      ctx.lineTo(this.width, rsiRect.y + 0.5);
    }
    if (macdRect) {
      ctx.moveTo(0, macdRect.y + 0.5);
      ctx.lineTo(this.width, macdRect.y + 0.5);
    }
    ctx.stroke();

    // 9. Crosshair
    if (this.mouse.inside && this.mouse.x < plotW && this.mouse.y < usableH) {
      this.drawCrosshair(ctx, colors, layout, yToPrice);
    }
  }

  drawMainGridAndAxis(ctx, colors, rect, bounds, priceToY, yToPrice) {
    const topPrice = yToPrice(rect.y);
    const botPrice = yToPrice(rect.y + rect.h);
    const visibleSpan = Math.abs(topPrice - botPrice);
    if (!Number.isFinite(visibleSpan) || visibleSpan <= 0) return;

    const targetTicks = Math.max(3, Math.floor(rect.h / 58));
    const rawStep = visibleSpan / targetTicks;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    const nice = norm <= 1.5 ? 1 : norm <= 3 ? 2 : norm <= 7 ? 5 : 10;
    const step = nice * mag;

    const startPrice = Math.ceil(Math.min(botPrice, topPrice) / step) * step;
    const endPrice = Math.max(botPrice, topPrice);

    ctx.font = '11px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    let guard = 0;
    for (let price = startPrice; price <= endPrice + step * 0.001 && guard < 40; price += step, guard++) {
      const y = Math.round(priceToY(price)) + 0.5;
      if (y < rect.y + 8 || y > rect.y + rect.h - 6) continue;

      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(rect.w, y);
      ctx.stroke();

      ctx.fillStyle = colors.textSec;
      ctx.fillText(formatPrice(price, this.decimals), rect.w + 7, y);
    }
  }

  drawTimeGridAndAxis(ctx, colors, plotW, usableH, startIdx, endIdx) {
    const minLabelSpacing = 96;
    const stepBars = Math.max(1, Math.ceil(minLabelSpacing / this.barWidth));

    ctx.font = '11px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const first = Math.floor(startIdx / stepBars) * stepBars;
    for (let i = first; i <= endIdx; i += stepBars) {
      const c = this.candles[i];
      if (!c) continue;
      const x = Math.round(this.indexToX(i, plotW)) + 0.5;
      if (x < 25 || x > plotW - 25) continue;

      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, usableH);
      ctx.stroke();

      ctx.fillStyle = colors.textSec;
      ctx.fillText(formatTime(c.time, this.timeframe), x, usableH + TIME_AXIS_H / 2);
    }
  }

  drawVolume(ctx, colors, rect, startIdx, endIdx) {
    let maxVol = 0;
    for (let i = startIdx; i <= endIdx; i++) {
      if (this.candles[i]?.volume > maxVol) maxVol = this.candles[i].volume;
    }
    if (maxVol <= 0) return;

    const maxH = rect.h * 0.18;
    const bodyW = Math.max(1, this.barWidth * 0.65);

    ctx.save();
    for (let i = startIdx; i <= endIdx; i++) {
      const c = this.candles[i];
      if (!c) continue;
      const x = this.indexToX(i, rect.w);
      const h = (c.volume / maxVol) * maxH;
      const isUp = c.close >= c.open;
      ctx.fillStyle = isUp ? 'rgba(38, 166, 154, 0.25)' : 'rgba(239, 83, 80, 0.25)';
      ctx.fillRect(x - bodyW / 2, rect.y + rect.h - h, bodyW, h);
    }
    ctx.restore();
  }

  drawSeries(ctx, colors, rect, series, startIdx, endIdx, priceToY) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    if (this.chartType === 'line' || this.chartType === 'area') {
      ctx.beginPath();
      let firstX = null;
      let lastX = null;
      for (let i = startIdx; i <= endIdx; i++) {
        const c = series[i];
        if (!c) continue;
        const x = this.indexToX(i, rect.w);
        const y = priceToY(c.close);
        if (firstX == null) {
          ctx.moveTo(x, y);
          firstX = x;
        } else {
          ctx.lineTo(x, y);
        }
        lastX = x;
      }

      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2;
      ctx.stroke();

      if (this.chartType === 'area' && firstX != null && lastX != null) {
        ctx.lineTo(lastX, rect.y + rect.h);
        ctx.lineTo(firstX, rect.y + rect.h);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
        grad.addColorStop(0, 'rgba(41, 98, 255, 0.32)');
        grad.addColorStop(1, 'rgba(41, 98, 255, 0.01)');
        ctx.fillStyle = grad;
        ctx.fill();
      }
    } else {
      const candleW = Math.max(1.5, Math.min(this.barWidth * 0.72, 26));
      for (let i = startIdx; i <= endIdx; i++) {
        const c = series[i];
        if (!c) continue;
        const x = this.indexToX(i, rect.w);
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);
        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const isUp = c.close >= c.open;
        const col = isUp ? colors.bull : colors.bear;

        // Wick
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, yHigh);
        ctx.lineTo(Math.round(x) + 0.5, yLow);
        ctx.stroke();

        // Body
        const top = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
        const bx = x - candleW / 2;

        if (this.chartType === 'hollow' && isUp) {
          ctx.fillStyle = colors.bg;
          ctx.fillRect(bx, top, candleW, bodyH);
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.2;
          ctx.strokeRect(bx, top, candleW, bodyH);
        } else {
          ctx.fillStyle = col;
          ctx.fillRect(bx, top, candleW, bodyH);
        }
      }
    }

    ctx.restore();
  }

  drawOverlayLine(ctx, rect, arr, color, lineWidth, startIdx, endIdx, priceToY) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    ctx.beginPath();
    let started = false;
    for (let i = startIdx; i <= endIdx; i++) {
      const v = arr[i];
      if (v == null) continue;
      const x = this.indexToX(i, rect.w);
      const y = priceToY(v);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();
  }

  drawBollinger(ctx, rect, startIdx, endIdx, priceToY) {
    const { upper, middle, lower } = this.indicators.bb;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    // Shaded band
    const ptsUpper = [];
    const ptsLower = [];
    for (let i = startIdx; i <= endIdx; i++) {
      if (upper[i] != null && lower[i] != null) {
        const x = this.indexToX(i, rect.w);
        ptsUpper.push([x, priceToY(upper[i])]);
        ptsLower.push([x, priceToY(lower[i])]);
      }
    }
    if (ptsUpper.length > 1) {
      ctx.beginPath();
      ctx.moveTo(ptsUpper[0][0], ptsUpper[0][1]);
      for (let i = 1; i < ptsUpper.length; i++) ctx.lineTo(ptsUpper[i][0], ptsUpper[i][1]);
      for (let i = ptsLower.length - 1; i >= 0; i--) ctx.lineTo(ptsLower[i][0], ptsLower[i][1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(168, 85, 247, 0.08)';
      ctx.fill();
    }
    ctx.restore();

    this.drawOverlayLine(ctx, rect, upper, 'rgba(168, 85, 247, 0.8)', 1.1, startIdx, endIdx, priceToY);
    this.drawOverlayLine(ctx, rect, middle, 'rgba(168, 85, 247, 0.5)', 1, startIdx, endIdx, priceToY);
    this.drawOverlayLine(ctx, rect, lower, 'rgba(168, 85, 247, 0.8)', 1.1, startIdx, endIdx, priceToY);
  }

  drawStrategyOverlay(ctx, colors, rect, startIdx, endIdx, priceToY) {
    const trades = this.strategyResult?.trades;
    if (!trades || !trades.length || !this.candles.length) return;

    const firstChartTime = this.candles[0].time;
    const lastChartTime = this.candles[this.candles.length - 1].time;

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    for (const t of trades) {
      if (t.entryTime < firstChartTime - 86_400_000 && (t.exitTime || lastChartTime) < firstChartTime) {
        continue;
      }

      const eIdx = this.findNearestIndexByTime(t.entryTime);
      const xIdx = t.exitTime != null ? this.findNearestIndexByTime(t.exitTime) : this.candles.length - 1;
      if (xIdx < startIdx - 5 || eIdx > endIdx + 5) continue;

      const ex = this.indexToX(eIdx, rect.w);
      const ey = priceToY(t.entryPrice);
      const xx = this.indexToX(xIdx, rect.w);
      const xy = priceToY(t.exitPrice ?? t.entryPrice);
      const slY = priceToY(t.slPrice);

      const isLong = t.side === 'LONG';
      const entryCol = isLong ? '#26a69a' : '#ef5350';

      // 1. Trigger break level line (đỉnh Form Sell / đáy Form Buy)
      if (t.triggerLevel != null && t.triggerStartTime != null) {
        const trigStartIdx = this.findNearestIndexByTime(t.triggerStartTime);
        const tx1 = this.indexToX(Math.max(trigStartIdx, eIdx - 35), rect.w);
        const ty = priceToY(t.triggerLevel);
        ctx.strokeStyle = isLong ? 'rgba(38, 166, 154, 0.55)' : 'rgba(239, 83, 80, 0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(tx1, ty);
        ctx.lineTo(ex, ty);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 2. SL horizontal dashed line (với buffer dư ra)
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.78)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(ex, slY);
      ctx.lineTo(Math.max(xx, ex + 16), slY);
      ctx.stroke();
      ctx.setLineDash([]);

      // 3. Connecting trade PnL line (Entry -> Exit)
      ctx.strokeStyle = t.pnlPct >= 0 ? 'rgba(38, 166, 154, 0.75)' : 'rgba(239, 83, 80, 0.75)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(xx, xy);
      ctx.stroke();
      ctx.setLineDash([]);

      // 4. Entry marker triangle + badge (E1 BUY / E2 BUY / E1 SELL...)
      const candle = this.candles[eIdx];
      const anchorY = isLong
        ? priceToY(candle.low) + 12
        : priceToY(candle.high) - 12;

      ctx.fillStyle = entryCol;
      ctx.beginPath();
      if (isLong) {
        ctx.moveTo(ex, anchorY - 7);
        ctx.lineTo(ex - 5, anchorY + 2);
        ctx.lineTo(ex + 5, anchorY + 2);
      } else {
        ctx.moveTo(ex, anchorY + 7);
        ctx.lineTo(ex - 5, anchorY - 2);
        ctx.lineTo(ex + 5, anchorY - 2);
      }
      ctx.closePath();
      ctx.fill();

      const label = `E${t.entryNum} ${isLong ? 'BUY' : 'SELL'}`;
      ctx.font = 'bold 9.5px -apple-system, sans-serif';
      const lw = ctx.measureText(label).width + 8;
      const lh = 14;
      const ly = isLong ? anchorY + 4 : anchorY - lh - 4;
      ctx.fillStyle = entryCol;
      ctx.fillRect(ex - lw / 2, ly, lw, lh);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, ex, ly + lh / 2 + 0.5);

      // 5. Exit marker (EXIT ALL hoặc SL) kèm % tài khoản
      if (t.status === 'CLOSED' && t.exitTime != null) {
        const isSl = t.exitReason === 'STOP LOSS';
        const exitCol = isSl ? '#f59e0b' : (t.pnlPct >= 0 ? '#26a69a' : '#ef5350');
        ctx.fillStyle = exitCol;
        ctx.beginPath();
        ctx.arc(xx, xy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = colors.bg;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        const sign = t.pnlPct >= 0 ? '+' : '';
        const exitTxt = isSl ? `SL ${t.pnlPct.toFixed(1)}%` : `${sign}${t.pnlPct.toFixed(1)}%`;
        ctx.font = 'bold 9px -apple-system, sans-serif';
        ctx.fillStyle = exitCol;
        ctx.textAlign = 'center';
        ctx.textBaseline = isLong ? 'bottom' : 'top';
        ctx.fillText(exitTxt, xx, isLong ? xy - 7 : xy + 7);
      }
    }

    ctx.restore();
  }

  drawLastPriceLine(ctx, colors, rect, priceToY) {
    const last = this.candles[this.candles.length - 1];
    if (!last) return;
    const y = priceToY(last.close);
    if (y < rect.y || y > rect.y + rect.h) return;

    const isUp = last.close >= last.open;
    const col = isUp ? colors.bull : colors.bear;

    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(rect.w, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    // Price Tag on Right Axis
    const tagH = 19;
    ctx.fillStyle = col;
    ctx.fillRect(rect.w + 1, y - tagH / 2, PRICE_AXIS_W - 2, tagH);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatPrice(last.close, this.decimals), rect.w + 6, y);
    ctx.restore();
  }

  drawPulsarSpectrumPane(ctx, colors, rect, startIdx, endIdx) {
    const ps = this.indicators.psspec;
    if (!ps) return;
    const { rsi, emaFast, wmaSlow, crossText, signalText } = ps;
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';

    const padTop = 18;
    const padBot = 10;
    const innerH = Math.max(rect.h - padTop - padBot, 30);
    const toY = (v) => rect.y + padTop + ((100 - v) / 100) * innerH;

    const rsiColor = isLight ? '#131722' : '#ffffff';
    const emaColor = '#ff9800';
    const wmaColor = '#f23645';

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    // 1. Neutral 40-60 Zone + Short Fill (80 -> 70) & Long Fill (30 -> 20)
    const y80 = toY(80);
    const y70 = toY(70);
    const y60 = toY(60);
    const y50 = toY(50);
    const y40 = toY(40);
    const y30 = toY(30);
    const y20 = toY(20);
    const y85 = toY(85);
    const y799 = toY(79.9);
    const y201 = toY(20.1);
    const y15 = toY(15);

    // Subtle 40-60 neutral zone highlight
    ctx.fillStyle = isLight ? 'rgba(100, 116, 139, 0.08)' : 'rgba(148, 163, 184, 0.07)';
    ctx.fillRect(rect.x, y60, rect.w, y40 - y60);

    // Detected 3-phase Form zones on current timeframe (45m / 5m / 1m)
    const tfForms = this.showStrategyOverlay && this.strategyResult?.formsByTf?.[this.timeframe];
    if (tfForms && tfForms.length) {
      ctx.font = 'bold 9px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const f of tfForms) {
        const sIdx = this.findNearestIndexByTime(f.startTime);
        const eIdx = this.findNearestIndexByTime(f.endTime - 1);
        if (eIdx < startIdx || sIdx > endIdx) continue;
        const x1 = this.indexToX(sIdx, rect.w) - this.barWidth * 0.4;
        const x2 = this.indexToX(eIdx, rect.w) + this.barWidth * 0.4;
        const fw = Math.max(4, x2 - x1);
        const isBuy = f.type === 'BUY';
        ctx.fillStyle = isBuy ? 'rgba(38, 166, 154, 0.10)' : 'rgba(239, 83, 80, 0.10)';
        ctx.fillRect(x1, rect.y + 16, fw, rect.h - 20);
        if (fw >= 28) {
          ctx.fillStyle = isBuy ? 'rgba(38, 166, 154, 0.85)' : 'rgba(239, 83, 80, 0.85)';
          const star = f.outside4060 ? '★' : '';
          ctx.fillText(`${isBuy ? 'FB' : 'FS'} ${f.maturityPct}%${star}`, x1 + fw / 2, rect.y + 18);
        }
      }
    }

    ctx.fillStyle = 'rgba(255, 0, 0, 0.11)';
    ctx.fillRect(rect.x, y80, rect.w, y70 - y80);

    ctx.fillStyle = 'rgba(0, 128, 0, 0.13)';
    ctx.fillRect(rect.x, y30, rect.w, y20 - y30);

    // 2. Breakout Highlights: OB (>= 79.9 -> 85..79.9) & OS (<= 20.1 -> 20.1..15)
    const halfBar = Math.max(this.barWidth * 0.52, 1.5);
    for (let i = startIdx; i <= endIdx; i++) {
      const v = rsi[i];
      if (v == null) continue;
      const x = this.indexToX(i, rect.w);
      if (v >= 79.9) {
        ctx.fillStyle = 'rgba(255, 0, 0, 0.70)';
        ctx.fillRect(x - halfBar, y85, halfBar * 2, y799 - y85);
      } else if (v <= 20.1) {
        ctx.fillStyle = 'rgba(0, 128, 0, 0.70)';
        ctx.fillRect(x - halfBar, y201, halfBar * 2, y15 - y201);
      }
    }

    // 3. Horizontal Dashed Reference Lines (80, 70, 50, 30, 20)
    const drawHLine = (y, strokeColor) => {
      const yy = Math.round(y) + 0.5;
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(rect.x, yy);
      ctx.lineTo(rect.x + rect.w, yy);
      ctx.stroke();
    };
    const white50 = isLight ? 'rgba(90, 95, 110, 0.45)' : 'rgba(255, 255, 255, 0.45)';
    const white25 = isLight ? 'rgba(90, 95, 110, 0.25)' : 'rgba(255, 255, 255, 0.25)';
    const purple50 = 'rgba(156, 39, 176, 0.55)';

    drawHLine(y80, white50);
    drawHLine(y70, purple50);
    drawHLine(y60, isLight ? 'rgba(100, 116, 139, 0.35)' : 'rgba(148, 163, 184, 0.30)');
    drawHLine(y50, white25);
    drawHLine(y40, isLight ? 'rgba(100, 116, 139, 0.35)' : 'rgba(148, 163, 184, 0.30)');
    drawHLine(y30, purple50);
    drawHLine(y20, white50);
    ctx.setLineDash([]);

    // 4. Plot Curves: WMA 45 (red), EMA 9 (yellow/orange), RSI 14 (white)
    const plotCurve = (arr, strokeColor, lineWidth) => {
      ctx.beginPath();
      let started = false;
      for (let i = startIdx; i <= endIdx; i++) {
        const v = arr[i];
        if (v == null) continue;
        const x = this.indexToX(i, rect.w);
        const y = toY(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };

    plotCurve(wmaSlow, wmaColor, 1.2);
    plotCurve(emaFast, emaColor, 1.2);
    plotCurve(rsi, rsiColor, 1.25);

    ctx.restore();

    // 5. Right Scale Ticks (80.0, 60.0, 40.0, 20.0, 0.0)
    ctx.save();
    ctx.font = '10px -apple-system, sans-serif';
    ctx.fillStyle = colors.textSec;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const lvl of [80, 60, 40, 20, 0]) {
      const y = toY(lvl);
      if (y >= rect.y + 8 && y <= rect.y + rect.h - 6) {
        ctx.fillText(lvl.toFixed(1), rect.w + 7, y);
      }
    }

    // 6. Right Axis Live Value Tags (non-overlapping)
    const lastIdx = this.candles.length - 1;
    const rawTags = [];
    if (wmaSlow[lastIdx] != null) {
      rawTags.push({ val: wmaSlow[lastIdx], bg: wmaColor, fg: '#ffffff' });
    }
    if (emaFast[lastIdx] != null) {
      rawTags.push({ val: emaFast[lastIdx], bg: emaColor, fg: '#131722' });
    }
    if (rsi[lastIdx] != null) {
      rawTags.push({
        val: rsi[lastIdx],
        bg: isLight ? '#131722' : '#ffffff',
        fg: isLight ? '#ffffff' : '#131722',
      });
    }

    const tagH = 15;
    const minY = rect.y + tagH / 2 + 2;
    const maxY = rect.y + rect.h - tagH / 2 - 2;
    const tags = rawTags
      .map((t) => ({ ...t, y: Math.min(Math.max(toY(t.val), minY), maxY) }))
      .sort((a, b) => a.y - b.y);

    for (let i = 1; i < tags.length; i++) {
      if (tags[i].y - tags[i - 1].y < tagH + 1) {
        tags[i].y = Math.min(tags[i - 1].y + tagH + 1, maxY);
      }
    }
    for (let i = tags.length - 2; i >= 0; i--) {
      if (tags[i + 1].y - tags[i].y < tagH + 1) {
        tags[i].y = Math.max(tags[i + 1].y - tagH - 1, minY);
      }
    }

    ctx.font = 'bold 10px -apple-system, sans-serif';
    for (const t of tags) {
      ctx.fillStyle = t.bg;
      ctx.fillRect(rect.w + 2, t.y - tagH / 2, PRICE_AXIS_W - 4, tagH);
      ctx.fillStyle = t.fg;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(t.val.toFixed(2), rect.w + 7, t.y + 0.5);
    }

    // 7. Top-Left Legend inside PSSpec Pane (follows cursor or latest bar)
    const displayIdx =
      this.mouse.inside && this.mouse.x < rect.w
        ? Math.min(Math.max(Math.round(this.xToIndex(this.mouse.x, rect.w)), 0), lastIdx)
        : lastIdx;

    const dRsi = rsi[displayIdx];
    const dEma = emaFast[displayIdx];
    const dWma = wmaSlow[displayIdx];

    let lx = 10;
    const ly = rect.y + 10;
    ctx.font = 'bold 11px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = colors.textSec;
    ctx.fillText('PSSpec', lx, ly);
    lx += ctx.measureText('PSSpec').width + 8;

    const drawMetric = (val, col) => {
      const txt = val != null ? val.toFixed(2) : '--';
      ctx.fillStyle = col;
      ctx.fillText(txt, lx, ly);
      lx += ctx.measureText(txt).width + 8;
    };
    drawMetric(dRsi, rsiColor);
    drawMetric(dEma, emaColor);
    drawMetric(dWma, wmaColor);

    // 8. Bottom-Right Status Table (matches Pine Script crosstext[1] & signal_text[1])
    const prevIdx = Math.max(0, displayIdx - 1);
    const txtCross = crossText[prevIdx] || 'No Cross';
    const txtSignal = signalText[prevIdx] || 'No Cross 50';

    ctx.font = '11px -apple-system, sans-serif';
    const boxW = Math.max(
      ctx.measureText(txtCross).width,
      ctx.measureText(txtSignal).width,
      82
    ) + 18;
    const rowH = 19;
    const boxH = rowH * 2 + 3;
    const bx = rect.x + rect.w - boxW - 10;
    const by = rect.y + rect.h - boxH - 8;

    if (by > rect.y + 16) {
      const borderCol = isLight ? '#d1d5db' : '#141414';
      const cellBg = isLight ? 'rgba(248, 249, 253, 0.94)' : '#1E1E1E';
      const defaultTxt = isLight ? '#1f2937' : '#C8C8C8';

      ctx.fillStyle = borderCol;
      ctx.fillRect(bx, by, boxW, boxH);

      ctx.fillStyle = cellBg;
      ctx.fillRect(bx + 1, by + 1, boxW - 2, rowH);
      ctx.fillRect(bx + 1, by + rowH + 2, boxW - 2, rowH);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = txtCross === 'No Cross' ? defaultTxt : '#ffb74d';
      ctx.fillText(txtCross, bx + boxW / 2, by + 1 + rowH / 2);

      ctx.fillStyle =
        txtSignal === 'Cross 50 Up'
          ? '#26a69a'
          : txtSignal === 'Cross 50 Down'
            ? '#ef5350'
            : defaultTxt;
      ctx.fillText(txtSignal, bx + boxW / 2, by + rowH + 2 + rowH / 2);
    }

    ctx.restore();
  }

  drawRsiPane(ctx, colors, rect, startIdx, endIdx) {
    const rsi = this.indicators.rsi;
    const toY = (v) => rect.y + 16 + ((100 - v) / 100) * (rect.h - 24);

    // 30-70 band
    const y70 = toY(70);
    const y30 = toY(30);
    ctx.fillStyle = 'rgba(192, 132, 252, 0.07)';
    ctx.fillRect(rect.x, y70, rect.w, y30 - y70);

    ctx.strokeStyle = 'rgba(192, 132, 252, 0.35)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, y70);
    ctx.lineTo(rect.w, y70);
    ctx.moveTo(0, y30);
    ctx.lineTo(rect.w, y30);
    ctx.stroke();
    ctx.setLineDash([]);

    // RSI line
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    ctx.beginPath();
    let started = false;
    for (let i = startIdx; i <= endIdx; i++) {
      const v = rsi[i];
      if (v == null) continue;
      const x = this.indexToX(i, rect.w);
      const y = toY(v);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // Labels
    ctx.font = '10px -apple-system, sans-serif';
    ctx.fillStyle = colors.textSec;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('70', rect.w + 8, y70);
    ctx.fillText('30', rect.w + 8, y30);

    const lastVal = rsi[this.candles.length - 1];
    ctx.fillStyle = '#c084fc';
    ctx.fillText(`RSI (14): ${lastVal != null ? lastVal.toFixed(1) : '--'}`, 10, rect.y + 10);
  }

  drawMacdPane(ctx, colors, rect, startIdx, endIdx) {
    const { macd, signal, histogram } = this.indicators.macd;
    let maxAbs = 0.0001;
    for (let i = startIdx; i <= endIdx; i++) {
      for (const v of [macd[i], signal[i], histogram[i]]) {
        if (v != null && Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
      }
    }
    maxAbs *= 1.18;
    const toY = (v) => rect.y + 16 + ((maxAbs - v) / (2 * maxAbs)) * (rect.h - 24);
    const yZero = toY(0);

    // Zero line
    ctx.strokeStyle = colors.grid;
    ctx.beginPath();
    ctx.moveTo(0, yZero);
    ctx.lineTo(rect.w, yZero);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    // Histogram
    const bw = Math.max(1.5, this.barWidth * 0.55);
    for (let i = startIdx; i <= endIdx; i++) {
      const h = histogram[i];
      if (h == null) continue;
      const x = this.indexToX(i, rect.w);
      const y = toY(h);
      ctx.fillStyle = h >= 0 ? 'rgba(38, 166, 154, 0.55)' : 'rgba(239, 83, 80, 0.55)';
      ctx.fillRect(x - bw / 2, Math.min(y, yZero), bw, Math.abs(y - yZero));
    }

    // MACD & Signal lines
    const drawLine = (arr, color) => {
      ctx.beginPath();
      let started = false;
      for (let i = startIdx; i <= endIdx; i++) {
        if (arr[i] == null) continue;
        const x = this.indexToX(i, rect.w);
        const y = toY(arr[i]);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.3;
      ctx.stroke();
    };
    drawLine(macd, '#2962ff');
    drawLine(signal, '#f59e0b');
    ctx.restore();

    const lastM = macd[this.candles.length - 1];
    const lastS = signal[this.candles.length - 1];
    ctx.font = '10px -apple-system, sans-serif';
    ctx.fillStyle = colors.textSec;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `MACD (12, 26, 9): ${lastM != null ? lastM.toFixed(2) : '--'} / ${lastS != null ? lastS.toFixed(2) : '--'}`,
      10,
      rect.y + 10
    );
  }

  drawCrosshair(ctx, colors, layout, yToPrice) {
    const { plotW, usableH, mainRect } = layout;
    const rawIdx = Math.round(this.xToIndex(this.mouse.x, plotW));
    const snappedIdx = Math.min(Math.max(rawIdx, 0), this.candles.length - 1);
    const cx = Math.round(this.indexToX(snappedIdx, plotW)) + 0.5;
    const cy = Math.round(this.mouse.y) + 0.5;

    ctx.save();
    ctx.strokeStyle = colors.crosshair;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, usableH);
    ctx.moveTo(0, cy);
    ctx.lineTo(plotW, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Price / Oscillator label on right axis
    const tagH = 19;
    let axisLabel = null;
    if (cy <= mainRect.h) {
      axisLabel = formatPrice(yToPrice(cy), this.decimals);
    } else if (layout.psspecRect && cy >= layout.psspecRect.y && cy <= layout.psspecRect.y + layout.psspecRect.h) {
      const r = layout.psspecRect;
      const innerH = Math.max(r.h - 28, 30);
      const val = 100 - ((cy - r.y - 18) / innerH) * 100;
      axisLabel = val.toFixed(2);
    } else if (layout.rsiRect && cy >= layout.rsiRect.y && cy <= layout.rsiRect.y + layout.rsiRect.h) {
      const r = layout.rsiRect;
      const val = 100 - ((cy - r.y - 16) / (r.h - 24)) * 100;
      axisLabel = val.toFixed(2);
    }

    if (axisLabel != null) {
      ctx.fillStyle = '#363a45';
      ctx.fillRect(plotW + 1, cy - tagH / 2, PRICE_AXIS_W - 2, tagH);
      ctx.fillStyle = '#ffffff';
      ctx.font = '11px -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(axisLabel, plotW + 6, cy);
    }

    // Time label on bottom axis
    const candle = this.candles[snappedIdx];
    if (candle) {
      const label = formatTime(candle.time, this.timeframe);
      ctx.font = '11px -apple-system, sans-serif';
      const tw = ctx.measureText(label).width + 14;
      const tx = Math.min(Math.max(cx - tw / 2, 2), plotW - tw - 2);
      ctx.fillStyle = '#363a45';
      ctx.fillRect(tx, usableH + 3, tw, TIME_AXIS_H - 6);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, tx + tw / 2, usableH + TIME_AXIS_H / 2);
    }
    ctx.restore();
  }

  emitHover(idx) {
    if (!this.candles.length || !this.callbacks.onHover) return;
    const safeIdx = Math.min(Math.max(idx, 0), this.candles.length - 1);
    const c = this.candles[safeIdx];
    const prev = this.candles[Math.max(0, safeIdx - 1)];
    this.callbacks.onHover({
      candle: c,
      prevClose: prev?.close ?? c.open,
      ema20: this.indicators?.ema20?.[safeIdx] ?? null,
      sma50: this.indicators?.sma50?.[safeIdx] ?? null,
      rsi: this.indicators?.rsi?.[safeIdx] ?? null,
      volFormatted: formatVolume(c.volume),
    });
  }

  bindEvents() {
    window.addEventListener('resize', () => this.resize());

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const plotW = this.width - PRICE_AXIS_W;

      // Lăn chuột trên trục giá bên phải hoặc giữ Shift -> co giãn trục giá Y
      if ((x >= plotW || e.shiftKey) && this._lastHelpers) {
        const b = this._lastHelpers.bounds;
        const mid = (b.min + b.max) / 2;
        const half = (b.max - b.min) / 2;
        const scale = e.deltaY > 0 ? 1.12 : 0.89;
        const newHalf = Math.min(Math.max(half * scale, Math.max(Math.abs(mid) * 1e-6, 1e-7)), Math.max(Math.abs(mid) * 50, half * 50));
        this.autoScale = false;
        this.manualBounds = { min: mid - newHalf, max: mid + newHalf };
        this.callbacks.onAutoScaleChange?.(false);
        this.requestRender();
        return;
      }

      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this.zoom(factor, x);
    }, { passive: false });

    this.canvas.addEventListener('mousedown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const plotW = this.width - PRICE_AXIS_W;
      const usableH = this.height - TIME_AXIS_H;

      // 1. Kéo trục giá bên phải -> co giãn biên độ trục Y tự do
      if (x >= plotW && this._lastHelpers && y <= this._lastHelpers.mainRect.h) {
        this.drag = {
          active: true,
          mode: 'priceZoom',
          startX: x,
          startY: y,
          startBounds: { ...this._lastHelpers.bounds },
        };
        return;
      }

      // 2. Kéo trục thời gian bên dưới -> phóng to/thu nhỏ trục X
      if (x < plotW && y >= usableH) {
        this.drag = {
          active: true,
          mode: 'timeZoom',
          startX: x,
          startY: y,
          startBarWidth: this.barWidth,
        };
        return;
      }

      // 3. Chế độ vẽ kỹ thuật
      if (this.drawings.tool !== 'crosshair' && this._lastHelpers) {
        const { mainRect, yToPrice } = this._lastHelpers;
        if (y <= mainRect.h) {
          const idx = this.xToIndex(x, plotW);
          const price = yToPrice(y);
          const finished = this.drawings.handleClick(this.symbol, { index: idx, price });
          this.requestRender();
          if (finished && this.callbacks.onDrawingFinished) {
            this.callbacks.onDrawingFinished();
          }
          return;
        }
      }

      // 4. Kéo chart tự do cả trái/phải lẫn lên/xuống
      this.drag = {
        active: true,
        mode: 'pan',
        startX: x,
        startY: y,
        startScroll: this.scrollOffset,
        startBounds: this._lastHelpers ? { ...this._lastHelpers.bounds } : null,
        innerH: this._lastHelpers ? this._lastHelpers.innerH : 200,
        canPanY: Boolean(this._lastHelpers && y <= this._lastHelpers.mainRect.h),
      };
      this.canvas.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const plotW = this.width - PRICE_AXIS_W;
      const usableH = this.height - TIME_AXIS_H;

      if (this.drag.active) {
        if (this.drag.mode === 'pan') {
          const dx = x - this.drag.startX;
          const dy = y - this.drag.startY;
          this.scrollOffset = this.drag.startScroll + dx / this.barWidth;

          // Kéo tự do lên/xuống 1:1 theo con trỏ chuột
          if (this.drag.canPanY && this.drag.startBounds && (!this.autoScale || Math.abs(dy) >= 2)) {
            if (this.autoScale) {
              this.autoScale = false;
              this.callbacks.onAutoScaleChange?.(false);
            }
            const span = this.drag.startBounds.max - this.drag.startBounds.min;
            const deltaPrice = (dy / this.drag.innerH) * span;
            this.manualBounds = {
              min: this.drag.startBounds.min + deltaPrice,
              max: this.drag.startBounds.max + deltaPrice,
            };
          }

          this.clampScroll();
          this.checkNeedMoreHistory();
          this.requestRender();
        } else if (this.drag.mode === 'priceZoom' && this.drag.startBounds) {
          const dy = y - this.drag.startY;
          if (this.autoScale) {
            this.autoScale = false;
            this.callbacks.onAutoScaleChange?.(false);
          }
          const mid = (this.drag.startBounds.min + this.drag.startBounds.max) / 2;
          const startHalf = (this.drag.startBounds.max - this.drag.startBounds.min) / 2;
          const scale = Math.exp(dy * 0.006);
          const newHalf = Math.min(
            Math.max(startHalf * scale, Math.max(Math.abs(mid) * 1e-6, 1e-7)),
            Math.max(Math.abs(mid) * 50, startHalf * 50)
          );
          this.manualBounds = { min: mid - newHalf, max: mid + newHalf };
          this.requestRender();
        } else if (this.drag.mode === 'timeZoom') {
          const dx = x - this.drag.startX;
          const targetBarW = Math.min(Math.max(this.drag.startBarWidth * Math.exp(dx * 0.005), 0.6), 48);
          const factor = targetBarW / this.barWidth;
          if (Math.abs(factor - 1) > 0.002) {
            this.zoom(factor, plotW * 0.85);
          }
        }
        return;
      }

      const inside = x >= 0 && y >= 0 && x <= this.width && y <= this.height;
      this.mouse = { x, y, inside };

      if (inside) {
        if (x >= plotW) {
          this.canvas.style.cursor = 'ns-resize';
        } else if (y >= usableH) {
          this.canvas.style.cursor = 'ew-resize';
        } else {
          this.canvas.style.cursor = 'crosshair';
        }
        if (this.drawings.draft && this._lastHelpers) {
          const idx = this.xToIndex(x, plotW);
          const price = this._lastHelpers.yToPrice(y);
          this.drawings.handleMove({ index: idx, price });
        }
        const hoverIdx = Math.round(this.xToIndex(x, plotW));
        this.emitHover(hoverIdx);
        this.requestRender();
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.drag.active) {
        this.drag.active = false;
        this.drag.mode = null;
        this.canvas.style.cursor = 'crosshair';
      }
    });

    this.canvas.addEventListener('mouseleave', () => {
      this.mouse.inside = false;
      this.emitHover(this.candles.length - 1);
      this.requestRender();
    });

    this.canvas.addEventListener('dblclick', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const plotW = this.width - PRICE_AXIS_W;
      // Double-click vào trục giá bên phải -> chỉ bật lại Auto trục giá (giữ nguyên vị trí thời gian)
      if (x >= plotW) {
        this.enableAutoScale();
      } else {
        this.resetView();
      }
    });
  }
}

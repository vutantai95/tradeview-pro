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
      rsi: true,
      macd: false,
    };

    // Viewport state
    this.barWidth = 10;
    this.rightOffsetBars = 8; // empty space on the right
    this.scrollOffset = 0; // bars scrolled back from latest
    this.priceZoom = 1;

    // Pointer interaction state
    this.mouse = { x: -1, y: -1, inside: false };
    this.drag = { active: false, mode: null, startX: 0, startY: 0, startScroll: 0, startZoom: 1 };

    this.width = 0;
    this.height = 0;
    this.dpr = window.devicePixelRatio || 1;
    this.rafPending = false;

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
      if (this.candles.length > 500) this.candles.shift();
    }
    this.indicators = computeAllIndicators(this.candles);
    this.requestRender();
    if (!this.mouse.inside) {
      this.emitHover(this.candles.length - 1);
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

  resetView() {
    this.barWidth = 10;
    this.scrollOffset = 0;
    this.priceZoom = 1;
    this.requestRender();
  }

  zoom(factor, anchorX = null) {
    const plotW = Math.max(this.width - PRICE_AXIS_W, 100);
    const oldBarW = this.barWidth;
    const newBarW = Math.min(Math.max(oldBarW * factor, 2.5), 48);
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
    this.requestRender();
  }

  clampScroll() {
    const maxScroll = Math.max(0, this.candles.length - 10);
    this.scrollOffset = Math.min(Math.max(this.scrollOffset, -40), maxScroll);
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

    const hasRsi = this.enabled.rsi;
    const hasMacd = this.enabled.macd;
    const subCount = (hasRsi ? 1 : 0) + (hasMacd ? 1 : 0);
    const subH = subCount > 0 ? Math.min(Math.floor(usableH * (subCount === 2 ? 0.18 : 0.22)), 135) : 0;
    const mainH = usableH - subH * subCount;

    const mainRect = { x: 0, y: 0, w: plotW, h: mainH };
    let nextY = mainH;
    const rsiRect = hasRsi ? { x: 0, y: nextY, w: plotW, h: subH } : null;
    if (hasRsi) nextY += subH;
    const macdRect = hasMacd ? { x: 0, y: nextY, w: plotW, h: subH } : null;

    return { plotW, usableH, mainRect, rsiRect, macdRect };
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
    const { plotW, usableH, mainRect, rsiRect, macdRect } = layout;

    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    if (!this.candles.length) return;

    const activeSeries = this.chartType === 'heikin' && this.indicators
      ? this.indicators.heikin
      : this.candles;

    const { startIdx, endIdx } = this.getVisibleRange(plotW);
    const bounds = this.getMainPriceBounds(activeSeries, startIdx, endIdx);

    const priceToY = (p) => {
      const padTop = 36;
      const padBot = this.enabled.volume ? 44 : 18;
      const innerH = Math.max(mainRect.h - padTop - padBot, 40);
      return padTop + ((bounds.max - p) / (bounds.max - bounds.min)) * innerH;
    };
    const yToPrice = (y) => {
      const padTop = 36;
      const padBot = this.enabled.volume ? 44 : 18;
      const innerH = Math.max(mainRect.h - padTop - padBot, 40);
      return bounds.max - ((y - padTop) / innerH) * (bounds.max - bounds.min);
    };

    this._lastHelpers = {
      plotW,
      mainRect,
      priceToY,
      yToPrice,
      indexToX: (idx) => this.indexToX(idx, plotW),
      formatPrice: (p) => formatPrice(p, this.decimals),
    };

    // 1. Grid & Main Price Axis
    this.drawMainGridAndAxis(ctx, colors, mainRect, bounds, priceToY);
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

    // 5. Drawings
    this.drawings.render(ctx, this.symbol, {
      indexToX: (idx) => this.indexToX(idx, plotW),
      priceToY,
      plotRect: mainRect,
      formatPrice: (p) => formatPrice(p, this.decimals),
    });

    // 6. Live Price Line + Badge
    this.drawLastPriceLine(ctx, colors, mainRect, priceToY);

    // 7. Sub-panes (RSI / MACD)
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

  drawMainGridAndAxis(ctx, colors, rect, bounds, priceToY) {
    const ticks = 6;
    const step = (bounds.max - bounds.min) / ticks;
    ctx.font = '11px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= ticks; i++) {
      const price = bounds.min + step * i;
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

    // Price label on right axis (if inside main pane)
    if (cy <= mainRect.h) {
      const price = yToPrice(cy);
      const tagH = 19;
      ctx.fillStyle = '#363a45';
      ctx.fillRect(plotW + 1, cy - tagH / 2, PRICE_AXIS_W - 2, tagH);
      ctx.fillStyle = '#ffffff';
      ctx.font = '11px -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatPrice(price, this.decimals), plotW + 6, cy);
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
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this.zoom(factor, x);
    }, { passive: false });

    this.canvas.addEventListener('mousedown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const plotW = this.width - PRICE_AXIS_W;

      // Price-axis vertical zoom drag
      if (x >= plotW) {
        this.drag = { active: true, mode: 'priceZoom', startX: x, startY: y, startZoom: this.priceZoom };
        return;
      }

      // Drawing mode click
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

      // Pan chart
      this.drag = {
        active: true,
        mode: 'pan',
        startX: x,
        startY: y,
        startScroll: this.scrollOffset,
      };
      this.canvas.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const plotW = this.width - PRICE_AXIS_W;

      if (this.drag.active) {
        if (this.drag.mode === 'pan') {
          const dx = x - this.drag.startX;
          this.scrollOffset = this.drag.startScroll + dx / this.barWidth;
          this.clampScroll();
          this.requestRender();
        } else if (this.drag.mode === 'priceZoom') {
          const dy = y - this.drag.startY;
          this.priceZoom = Math.min(Math.max(this.drag.startZoom * (1 + dy * 0.005), 0.35), 4);
          this.requestRender();
        }
        return;
      }

      const inside = x >= 0 && y >= 0 && x <= this.width && y <= this.height;
      this.mouse = { x, y, inside };

      if (inside) {
        this.canvas.style.cursor = x >= plotW ? 'ns-resize' : 'crosshair';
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

    this.canvas.addEventListener('dblclick', () => {
      this.resetView();
    });
  }
}

const STORAGE_KEY = 'tradeview_pro_drawings_v1';

const FIB_LEVELS = [
  { level: 0, color: '#787b86' },
  { level: 0.236, color: '#f23645' },
  { level: 0.382, color: '#ff9800' },
  { level: 0.5, color: '#4caf50' },
  { level: 0.618, color: '#26a69a' },
  { level: 0.786, color: '#2962ff' },
  { level: 1, color: '#787b86' },
];

export class DrawingManager {
  constructor() {
    this.tool = 'crosshair'; // crosshair | trendline | hline | vline | fib | rect
    this.store = this.load();
    this.draft = null;
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.store));
    } catch {
      // ignore storage errors
    }
  }

  getList(symbol) {
    if (!this.store[symbol]) this.store[symbol] = [];
    return this.store[symbol];
  }

  setTool(tool) {
    this.tool = tool;
    this.draft = null;
  }

  cancelDraft() {
    this.draft = null;
  }

  undo(symbol) {
    const list = this.getList(symbol);
    if (list.length > 0) {
      list.pop();
      this.save();
    }
  }

  clear(symbol) {
    this.store[symbol] = [];
    this.draft = null;
    this.save();
  }

  shiftIndices(symbol, delta) {
    if (!delta) return;
    const list = this.getList(symbol);
    let changed = false;
    for (const item of list) {
      if (item.type === 'vline') {
        item.index += delta;
        changed = true;
      } else if (item.p1 && item.p2) {
        item.p1.index += delta;
        item.p2.index += delta;
        changed = true;
      }
    }
    if (this.draft && this.draft.p1 && this.draft.p2) {
      this.draft.p1.index += delta;
      this.draft.p2.index += delta;
    }
    if (changed) this.save();
  }

  handleClick(symbol, point) {
    if (this.tool === 'crosshair') return false;

    if (this.tool === 'hline') {
      this.getList(symbol).push({ type: 'hline', price: point.price });
      this.save();
      return true;
    }

    if (this.tool === 'vline') {
      this.getList(symbol).push({ type: 'vline', index: point.index });
      this.save();
      return true;
    }

    // Two-point tools: trendline, fib, rect
    if (!this.draft) {
      this.draft = {
        type: this.tool,
        p1: { index: point.index, price: point.price },
        p2: { index: point.index, price: point.price },
      };
      return false;
    }

    this.draft.p2 = { index: point.index, price: point.price };
    this.getList(symbol).push(this.draft);
    this.draft = null;
    this.save();
    return true;
  }

  handleMove(point) {
    if (this.draft) {
      this.draft.p2 = { index: point.index, price: point.price };
    }
  }

  render(ctx, symbol, helpers) {
    const items = [...this.getList(symbol)];
    if (this.draft) items.push(this.draft);
    if (items.length === 0) return;

    const { indexToX, priceToY, plotRect, formatPrice } = helpers;

    ctx.save();
    ctx.beginPath();
    ctx.rect(plotRect.x, plotRect.y, plotRect.w, plotRect.h);
    ctx.clip();

    for (const item of items) {
      if (item.type === 'hline') {
        const y = priceToY(item.price);
        ctx.strokeStyle = '#2962ff';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(plotRect.x, y);
        ctx.lineTo(plotRect.x + plotRect.w, y);
        ctx.stroke();

        ctx.fillStyle = '#2962ff';
        ctx.font = '11px -apple-system, sans-serif';
        ctx.fillText(formatPrice(item.price), plotRect.x + 8, y - 4);
      } else if (item.type === 'vline') {
        const x = indexToX(item.index);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x, plotRect.y);
        ctx.lineTo(x, plotRect.y + plotRect.h);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (item.type === 'trendline') {
        const x1 = indexToX(item.p1.index);
        const y1 = priceToY(item.p1.price);
        const x2 = indexToX(item.p2.index);
        const y2 = priceToY(item.p2.price);

        ctx.strokeStyle = '#2962ff';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        for (const [px, py] of [[x1, y1], [x2, y2]]) {
          ctx.fillStyle = '#131722';
          ctx.strokeStyle = '#2962ff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(px, py, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else if (item.type === 'rect') {
        const x1 = indexToX(item.p1.index);
        const y1 = priceToY(item.p1.price);
        const x2 = indexToX(item.p2.index);
        const y2 = priceToY(item.p2.price);
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.abs(x2 - x1);
        const rh = Math.abs(y2 - y1);

        ctx.fillStyle = 'rgba(41, 98, 255, 0.14)';
        ctx.strokeStyle = '#2962ff';
        ctx.lineWidth = 1.3;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);
      } else if (item.type === 'fib') {
        const x1 = indexToX(item.p1.index);
        const x2 = indexToX(item.p2.index);
        const left = Math.min(x1, x2);
        const right = Math.max(x1, x2);
        const pHigh = item.p1.price;
        const pLow = item.p2.price;
        const diff = pHigh - pLow;

        ctx.font = '10px -apple-system, sans-serif';
        for (const f of FIB_LEVELS) {
          const price = pLow + diff * f.level;
          const y = priceToY(price);
          ctx.strokeStyle = f.color;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(left, y);
          ctx.lineTo(Math.max(right, left + 80), y);
          ctx.stroke();

          ctx.fillStyle = f.color;
          ctx.fillText(
            `${(f.level * 100).toFixed(1)}% (${formatPrice(price)})`,
            left + 4,
            y - 3
          );
        }

        // Diagonal anchor guide
        ctx.strokeStyle = 'rgba(134, 137, 147, 0.5)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, priceToY(item.p1.price));
        ctx.lineTo(x2, priceToY(item.p2.price));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    ctx.restore();
  }
}

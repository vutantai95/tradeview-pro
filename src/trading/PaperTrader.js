const STORAGE_KEY = 'tradeview_pro_paper_account_v1';
const INITIAL_BALANCE = 100_000;

export class PaperTrader {
  constructor() {
    this.state = this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.balance === 'number' && Array.isArray(parsed.positions)) {
          return parsed;
        }
      }
    } catch {
      // fallback to default
    }
    return {
      balance: INITIAL_BALANCE,
      positions: [],
      history: [],
    };
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore quota error
    }
  }

  reset() {
    this.state = {
      balance: INITIAL_BALANCE,
      positions: [],
      history: [],
    };
    this.save();
  }

  openOrder({ symbol, side, usdAmount, price }) {
    if (!price || price <= 0 || !usdAmount || usdAmount <= 0) return null;
    const qty = usdAmount / price;
    const pos = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      symbol,
      side, // 'LONG' | 'SHORT'
      qty,
      entryPrice: price,
      openedAt: Date.now(),
    };
    this.state.positions.unshift(pos);
    this.save();
    return pos;
  }

  closePosition(id, exitPrice) {
    const idx = this.state.positions.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    const pos = this.state.positions[idx];
    const pnl = this.calcPositionPnl(pos, exitPrice);
    this.state.balance += pnl;
    this.state.positions.splice(idx, 1);

    const record = {
      ...pos,
      exitPrice,
      closedAt: Date.now(),
      pnl,
    };
    this.state.history.unshift(record);
    if (this.state.history.length > 100) this.state.history.length = 100;
    this.save();
    return record;
  }

  calcPositionPnl(pos, markPrice) {
    if (!markPrice) return 0;
    const diff = pos.side === 'LONG' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
    return diff * pos.qty;
  }

  getSummary(priceMap) {
    let unrealizedPnl = 0;
    for (const p of this.state.positions) {
      const mark = priceMap[p.symbol] ?? p.entryPrice;
      unrealizedPnl += this.calcPositionPnl(p, mark);
    }
    return {
      balance: this.state.balance,
      unrealizedPnl,
      equity: this.state.balance + unrealizedPnl,
      positions: this.state.positions,
      history: this.state.history,
    };
  }
}

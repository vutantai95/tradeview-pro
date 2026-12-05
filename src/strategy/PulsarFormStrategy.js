import { computePulsarSpectrum } from '../indicators/technical.js';
import { TIMEFRAME_MS } from '../data/markets.js';

export const DEFAULT_STRATEGY_CONFIG = {
  direction: 'both',   // 'both' | 'long' | 'short'
  maxEntries: 3,       // Entry 1 + tối đa (maxEntries - 1) lệnh nhồi
  slBufferPct: 0,      // SL đặt chính xác tại đỉnh/đáy Form (không cộng dư)
  minMaturity: 75,     // % hoàn thành cấu trúc 3 pha A-B-C (70-80%)
  riskPct: 2.0,        // Rủi ro cố định mỗi lệnh khi dính SL = -2% tài khoản (-1R = -riskPct%)
  showOverlay: true,
};

/**
 * Phát hiện cấu trúc Form 3 pha (Pha A: Mở rộng -> Pha B: Đi ngang -> Pha C: Thu hẹp)
 * trên bộ 3 đường Pulsar Spectrum (RSI 14 trắng, EMA 9 vàng, WMA 45 đỏ).
 */
export function detectThreePhaseForms(candles, psspec, options = {}) {
  const {
    minPeakSpread = 5.0,
    minPhaseBBars = 2,
    minBars = 5,
    minMaturity = 75,
    tfMs = TIMEFRAME_MS['5m'],
  } = options;

  const { rsi, emaFast, wmaSlow } = psspec;
  const n = candles.length;
  const forms = [];
  let active = null;
  let seq = 1;

  const finalizeForm = (f, endIdx, completed) => {
    const len = endIdx - f.startIdx + 1;
    if (len < minBars || f.peakSpread < minPeakSpread) return;

    const finalMatureIdx = f.matureIdx != null ? f.matureIdx : (completed ? endIdx : null);
    if (finalMatureIdx == null && f.maxMaturity < Math.max(55, minMaturity - 15)) return;

    forms.push({
      id: `${tfMs}_${seq++}`,
      type: f.type, // 'BUY' | 'SELL'
      startIdx: f.startIdx,
      startTime: candles[f.startIdx].time,
      peakIdx: f.peakIdx,
      peakTime: candles[f.peakIdx].time,
      matureIdx: finalMatureIdx,
      matureTime: finalMatureIdx != null ? candles[finalMatureIdx].time + tfMs : null,
      endIdx,
      endTime: candles[endIdx].time + tfMs,
      completed,
      peakSpread: f.peakSpread,
      maturityPct: completed ? 100 : f.maxMaturity,
      extremeRsi: f.extremeRsi,
      outside4060: f.type === 'BUY' ? f.extremeRsi < 40 : f.extremeRsi > 60,
      lowPrice: f.lowPrice,
      highPrice: f.highPrice,
      runningLow: f.runningLow,
      runningHigh: f.runningHigh,
      times: f.times,
    });
  };

  for (let i = 0; i < n; i++) {
    const r = rsi[i];
    const e = emaFast[i];
    const w = wmaSlow[i];
    if (r == null || e == null || w == null) continue;

    // Form BUY: đường nhanh nằm dưới đường chậm (tõe xuống dưới)
    // Form SELL: đường nhanh nằm trên đường chậm (tõe lên trên)
    const dir = e < w ? 'BUY' : e > w ? 'SELL' : null;

    if (!dir) {
      if (active) {
        finalizeForm(active, i - 1, true);
        active = null;
      }
      continue;
    }

    if (active && active.type !== dir) {
      finalizeForm(active, i - 1, true);
      active = null;
    }

    const spread = dir === 'BUY' ? Math.max(0, w - Math.min(r, e)) : Math.max(0, Math.max(r, e) - w);
    const gapEW = Math.abs(w - e);
    const c = candles[i];

    if (!active) {
      active = {
        type: dir,
        startIdx: i,
        peakIdx: i,
        peakSpread: spread,
        peakGapEW: gapEW,
        extremeRsi: r,
        lowPrice: c.low,
        highPrice: c.high,
        runningLow: [c.low],
        runningHigh: [c.high],
        times: [c.time],
        matureIdx: null,
        maxMaturity: 0,
      };
      continue;
    }

    // Nếu form cũ đã thu hẹp sâu (>= 85% chín & spread co về < 25% đỉnh) rồi mở rộng lại -> tách thành form mới
    const barsSincePeakPre = i - active.peakIdx;
    if (
      active.matureIdx != null &&
      barsSincePeakPre >= 4 &&
      spread > active.prevSpread * 1.25 &&
      active.prevSpread < active.peakSpread * 0.35 &&
      spread >= minPeakSpread * 0.75
    ) {
      finalizeForm(active, i - 1, true);
      active = {
        type: dir,
        startIdx: i,
        peakIdx: i,
        peakSpread: spread,
        peakGapEW: gapEW,
        extremeRsi: r,
        lowPrice: c.low,
        highPrice: c.high,
        runningLow: [c.low],
        runningHigh: [c.high],
        times: [c.time],
        matureIdx: null,
        maxMaturity: 0,
      };
      continue;
    }

    // Cập nhật thông số tích lũy nhân quả (causal)
    if (c.low < active.lowPrice) active.lowPrice = c.low;
    if (c.high > active.highPrice) active.highPrice = c.high;
    active.runningLow.push(active.lowPrice);
    active.runningHigh.push(active.highPrice);
    active.times.push(c.time);

    if (dir === 'BUY' && r < active.extremeRsi) active.extremeRsi = r;
    if (dir === 'SELL' && r > active.extremeRsi) active.extremeRsi = r;

    if (spread > active.peakSpread) {
      active.peakSpread = spread;
      active.peakIdx = i;
    }
    if (gapEW > active.peakGapEW) active.peakGapEW = gapEW;

    // Tính độ chín 3 pha A -> B -> C (0 - 99%)
    const barsInForm = i - active.startIdx + 1;
    const barsAfterPeak = i - active.peakIdx;
    let maturity = 0;

    if (barsAfterPeak === 0) {
      // Pha A: Đang mở rộng
      maturity = Math.min(35, Math.round((spread / Math.max(minPeakSpread, 1)) * 22));
    } else {
      // Pha B: Đi ngang tà tà sau đỉnh mở rộng
      const phaseBScore = Math.min(25, (barsAfterPeak / Math.max(minPhaseBBars + 1, 3)) * 25);
      // Pha C: Thu hẹp dần 3 đường lại với nhau
      const spreadContraction = Math.max(
        0,
        Math.min(1, (active.peakSpread - spread) / Math.max(active.peakSpread * 0.72, 1))
      );
      const rsiReclaimedEma = dir === 'BUY' ? r >= e : r <= e;
      const gapShrink = active.peakGapEW > 0 ? Math.max(0, 1 - gapEW / active.peakGapEW) : 0;
      const phaseCProgress = Math.min(1, spreadContraction * 0.65 + gapShrink * 0.25 + (rsiReclaimedEma ? 0.25 : 0));
      const phaseCScore = phaseCProgress * 40;
      maturity = Math.min(99, Math.round(35 + phaseBScore + phaseCScore));
    }

    if (maturity > active.maxMaturity) active.maxMaturity = maturity;

    if (
      active.matureIdx == null &&
      active.peakSpread >= minPeakSpread &&
      barsInForm >= minBars &&
      barsAfterPeak >= minPhaseBBars &&
      maturity >= minMaturity
    ) {
      active.matureIdx = i;
    }

    active.prevSpread = spread;
  }

  // Form đang hình thành ở cuối biểu đồ
  if (active) {
    finalizeForm(active, n - 1, false);
  }

  return forms;
}

/**
 * Lấy giá thấp nhất / cao nhất nhân quả của 1 Form tính tới thời điểm `upToTime`
 * (không sử dụng dữ liệu tương lai).
 */
function getCausalExtreme(form, upToTime, mode) {
  const arr = mode === 'low' ? form.runningLow : form.runningHigh;
  const times = form.times;
  let val = arr[0];
  for (let i = 0; i < times.length; i++) {
    if (times[i] <= upToTime) {
      val = arr[i];
    } else {
      break;
    }
  }
  return val;
}

/**
 * Tìm Form đối ứng gần nhất trong khoảng thời gian [minStartTime, beforeTime)
 * để lấy mốc Đỉnh Form Sell (cho lệnh BUY) hoặc Đáy Form Buy (cho lệnh SELL).
 */
function findTriggerOppositeForm(forms, targetType, minStartTime, beforeTime) {
  let candidate = null;
  for (let i = forms.length - 1; i >= 0; i--) {
    const f = forms[i];
    if (f.type !== targetType) continue;
    if (f.peakTime >= beforeTime) continue;
    if (f.endTime < minStartTime) break;
    // Form đối ứng phải đã qua ít nhất Pha A + mở biên rõ ràng
    if (f.startTime >= minStartTime - TIMEFRAME_MS['45m'] && f.peakTime < beforeTime) {
      candidate = f;
      break;
    }
  }
  return candidate;
}

/**
 * Chạy toàn bộ chiến lược đa khung Pulsar Spectrum:
 * - Entry 1: Khung 45' (Form Buy/Sell có phần ngoài 40-60, đạt 70-80%+) -> Khung 5' phá đỉnh Form Sell / đáy Form Buy
 * - Entry 2..maxEntries: Khung 5' (Form mới đạt 70-80%+, KHÔNG cần ngoài 40-60) -> Khung 1' phá đỉnh Form Sell / đáy Form Buy
 * - SL: Đáy Form Buy 45' (Entry 1) hoặc Đáy Form Buy 5' (Entry 2..N) dư thêm slBufferPct%
 * - Thoát toàn bộ (Exit All): Đóng nến (close) 5' qua giá thấp nhất Form Buy 5' (LONG) / cao nhất Form Sell 5' (SHORT)
 */
export function runPulsarMTFStrategy({ candles45m, candles5m, candles1m }, userConfig = {}) {
  const config = { ...DEFAULT_STRATEGY_CONFIG, ...userConfig };
  const allowLong = config.direction === 'both' || config.direction === 'long';
  const allowShort = config.direction === 'both' || config.direction === 'short';

  const ps45 = computePulsarSpectrum(candles45m.map((c) => c.close), 14, 9, 45);
  const ps5 = computePulsarSpectrum(candles5m.map((c) => c.close), 14, 9, 45);
  const ps1 = computePulsarSpectrum(candles1m.map((c) => c.close), 14, 9, 45);

  const forms45m = detectThreePhaseForms(candles45m, ps45, {
    minPeakSpread: 5.0,
    minPhaseBBars: 2,
    minBars: 5,
    minMaturity: config.minMaturity,
    tfMs: TIMEFRAME_MS['45m'],
  });

  const forms5m = detectThreePhaseForms(candles5m, ps5, {
    minPeakSpread: 4.5,
    minPhaseBBars: 2,
    minBars: 5,
    minMaturity: config.minMaturity,
    tfMs: TIMEFRAME_MS['5m'],
  });

  const forms1m = detectThreePhaseForms(candles1m, ps1, {
    minPeakSpread: 4.0,
    minPhaseBBars: 2,
    minBars: 4,
    minMaturity: Math.max(60, config.minMaturity - 12),
    tfMs: TIMEFRAME_MS['1m'],
  });

  // Index 1m candles theo bucket 5m để truy xuất O(1)
  const bars1mBy5m = new Map();
  for (const b1 of candles1m) {
    const bucket = Math.floor(b1.time / TIMEFRAME_MS['5m']) * TIMEFRAME_MS['5m'];
    let list = bars1mBy5m.get(bucket);
    if (!list) {
      list = [];
      bars1mBy5m.set(bucket, list);
    }
    list.push(b1);
  }

  const trades = [];
  let tradeCounter = 1;
  let campaign = null;
  const usedForm45Ids = new Set();
  const usedForm5Ids = new Set();

  const bufferMultLong = 1 - config.slBufferPct / 100;
  const bufferMultShort = 1 + config.slBufferPct / 100;

  const closeTrade = (pos, exitTime, exitPrice, exitReason) => {
    const priceDiff = pos.side === 'LONG' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
    const priceMovePct = (priceDiff / pos.entryPrice) * 100;
    const riskPerUnit = Math.abs(pos.entryPrice - pos.slPrice);
    const rMultiple = exitReason === 'STOP LOSS' ? -1 : (riskPerUnit > 0 ? priceDiff / riskPerUnit : 0);
    const pnlAccountPct = rMultiple * config.riskPct;

    pos.exitTime = exitTime;
    pos.exitPrice = exitPrice;
    pos.exitReason = exitReason;
    pos.priceMovePct = priceMovePct;
    pos.pnlPct = pnlAccountPct; // % lãi/lỗ trên tài khoản (1 SL = -riskPct%)
    pos.rMultiple = rMultiple;
    pos.status = 'CLOSED';
  };

  // Vòng lặp chính theo từng nến 5 phút
  for (let i5 = 60; i5 < candles5m.length; i5++) {
    const bar5 = candles5m[i5];
    const bar5CloseTime = bar5.time + TIMEFRAME_MS['5m'];
    const sub1m = bars1mBy5m.get(bar5.time) || null;

    // --------------------------------------------------------
    // TRƯỜNG HỢP 1: ĐANG CÓ CHIẾN DỊCH MỞ -> QUẢN LÝ SL, NHỒI LỆNH & THOÁT TOÀN BỘ
    // --------------------------------------------------------
    if (campaign) {
      const subBars = sub1m && sub1m.length > 0 ? sub1m : [bar5];
      const hasReal1m = Boolean(sub1m && sub1m.length > 0);

      for (const sb of subBars) {
        const sbCloseTime = sb.time + (hasReal1m ? TIMEFRAME_MS['1m'] : TIMEFRAME_MS['5m']);

        // 1A. Kiểm tra chạm SL từng lệnh
        for (const pos of campaign.openPositions) {
          if (pos.status !== 'OPEN') continue;
          const hitSl =
            pos.side === 'LONG' ? sb.low <= pos.slPrice : sb.high >= pos.slPrice;
          if (hitSl) {
            closeTrade(pos, sb.time, pos.slPrice, 'STOP LOSS');
          }
        }
        campaign.openPositions = campaign.openPositions.filter((p) => p.status === 'OPEN');

        if (campaign.openPositions.length === 0) {
          campaign = null;
          break;
        }

        // Cập nhật giá chạy có lợi tối đa kể từ lần vào lệnh gần nhất
        if (campaign.side === 'LONG') {
          if (sb.high > campaign.bestSinceLastEntry) campaign.bestSinceLastEntry = sb.high;
        } else {
          if (sb.low < campaign.bestSinceLastEntry) campaign.bestSinceLastEntry = sb.low;
        }

        // 1B. Kiểm tra nhồi lệnh Entry 2 .. maxEntries (5m -> 1m)
        const minImpulse = Math.max(campaign.lastEntryPrice * 0.0025, Math.abs(campaign.lastEntryPrice - campaign.lastSlPrice) * 0.35);
        const movedFarEnough =
          campaign.side === 'LONG'
            ? campaign.bestSinceLastEntry >= campaign.lastEntryPrice + minImpulse
            : campaign.bestSinceLastEntry <= campaign.lastEntryPrice - minImpulse;

        if (hasReal1m && movedFarEnough && campaign.entriesCount < config.maxEntries) {
          const wantFormType = campaign.side === 'LONG' ? 'BUY' : 'SELL';
          const oppFormType = campaign.side === 'LONG' ? 'SELL' : 'BUY';

          // Tìm Form 5m mới hình thành SAU lệnh trước đó, đã đạt độ chín 70-80% (KHÔNG cần ngoài 40-60)
          let readyForm5 = null;
          for (let k = forms5m.length - 1; k >= 0; k--) {
            const f5 = forms5m[k];
            if (f5.type !== wantFormType) continue;
            if (f5.startTime <= campaign.lastEntryTime) break;
            if (usedForm5Ids.has(f5.id)) continue;
            if (f5.matureTime == null || f5.matureTime > sbCloseTime) continue;
            if (sbCloseTime - f5.matureTime > 12 * TIMEFRAME_MS['5m']) continue;
            readyForm5 = f5;
            break;
          }

          if (readyForm5) {
            // Tìm Form đối ứng trên khung 1m nằm trong nhịp chỉnh của Form 5m này
            const trig1m = findTriggerOppositeForm(
              forms1m,
              oppFormType,
              readyForm5.startTime,
              sb.time
            );

            if (trig1m) {
              const triggerLevel =
                campaign.side === 'LONG'
                  ? getCausalExtreme(trig1m, sb.time, 'high')
                  : getCausalExtreme(trig1m, sb.time, 'low');

              const broke =
                campaign.side === 'LONG'
                  ? sb.close > triggerLevel
                  : sb.close < triggerLevel;

              if (broke) {
                const rawSl =
                  campaign.side === 'LONG'
                    ? getCausalExtreme(readyForm5, sbCloseTime, 'low')
                    : getCausalExtreme(readyForm5, sbCloseTime, 'high');
                const slPrice =
                  campaign.side === 'LONG'
                    ? rawSl * bufferMultLong
                    : rawSl * bufferMultShort;

                const slValid =
                  campaign.side === 'LONG' ? slPrice < sb.close : slPrice > sb.close;

                if (slValid) {
                  campaign.entriesCount += 1;
                  const pos = {
                    id: tradeCounter++,
                    entryNum: campaign.entriesCount,
                    tag: `E${campaign.entriesCount} [5m→1m]`,
                    side: campaign.side,
                    entryTime: sb.time,
                    entryPrice: sb.close,
                    slPrice,
                    rawSlPrice: rawSl,
                    triggerLevel,
                    triggerStartTime: trig1m.startTime,
                    formId: readyForm5.id,
                    formMaturity: readyForm5.maturityPct,
                    exitTime: null,
                    exitPrice: null,
                    exitReason: 'OPEN',
                    priceMovePct: 0,
                    pnlPct: 0,
                    rMultiple: 0,
                    status: 'OPEN',
                  };
                  trades.push(pos);
                  campaign.openPositions.push(pos);
                  usedForm5Ids.add(readyForm5.id);
                  campaign.lastEntryTime = sb.time;
                  campaign.lastEntryPrice = sb.close;
                  campaign.lastSlPrice = slPrice;
                  campaign.bestSinceLastEntry = sb.close;
                }
              }
            }
          }
        }
      }

      // 1C. Kiểm tra điều kiện THOÁT TOÀN BỘ trên giá đóng nến (close) khung 5m
      if (campaign && campaign.openPositions.length > 0) {
        const wantFormType = campaign.side === 'LONG' ? 'BUY' : 'SELL';
        let exitAllTriggered = false;
        let breachedLevel = null;

        // Quét các Form Buy 5m (với LONG) / Form Sell 5m (với SHORT) đã hình thành trong chiến dịch
        for (let k = forms5m.length - 1; k >= 0; k--) {
          const f5 = forms5m[k];
          if (f5.type !== wantFormType) continue;
          if (f5.startTime < campaign.startTime) break;
          // Form phải đã định hình đáy/đỉnh (ít nhất qua Pha A -> B) trước cây nến hiện tại
          if (f5.peakTime >= bar5.time) continue;
          if (f5.matureTime == null || f5.matureTime > bar5.time) continue;

          if (campaign.side === 'LONG') {
            const formLow = getCausalExtreme(f5, bar5.time - 1, 'low');
            if (bar5.close < formLow) {
              exitAllTriggered = true;
              breachedLevel = formLow;
              break;
            }
          } else {
            const formHigh = getCausalExtreme(f5, bar5.time - 1, 'high');
            if (bar5.close > formHigh) {
              exitAllTriggered = true;
              breachedLevel = formHigh;
              break;
            }
          }
        }

        if (exitAllTriggered) {
          const reason =
            campaign.side === 'LONG'
              ? 'EXIT ALL (5m Close < Đáy Form 5m)'
              : 'EXIT ALL (5m Close > Đỉnh Form 5m)';
          for (const pos of campaign.openPositions) {
            closeTrade(pos, bar5.time, bar5.close, reason);
            pos.exitBreakLevel = breachedLevel;
          }
          campaign = null;
        }
      }

      continue;
    }

    // --------------------------------------------------------
    // TRƯỜNG HỢP 2: CHƯA CÓ LỆNH -> QUÉT ENTRY 1 (45m -> 5m)
    // --------------------------------------------------------
    let candidate45 = null;
    for (let j = forms45m.length - 1; j >= 0; j--) {
      const f45 = forms45m[j];
      if (!f45.outside4060) continue; // Bắt buộc có phần nằm ngoài vùng 40-60
      if (f45.matureTime == null || f45.matureTime > bar5CloseTime) continue;
      if (usedForm45Ids.has(f45.id)) continue;
      // Chỉ xét form 45m còn hiệu lực (trong vòng 10 nến 45m sau khi chín)
      if (bar5CloseTime - f45.matureTime > 10 * TIMEFRAME_MS['45m']) break;

      if (f45.type === 'BUY' && !allowLong) continue;
      if (f45.type === 'SELL' && !allowShort) continue;

      candidate45 = f45;
      break;
    }

    if (!candidate45) continue;

    const side = candidate45.type === 'BUY' ? 'LONG' : 'SHORT';
    const oppType = side === 'LONG' ? 'SELL' : 'BUY';

    // Tìm Form đối ứng trên 5m (Form Sell 5m cho lệnh BUY, Form Buy 5m cho lệnh SELL)
    const trig5m = findTriggerOppositeForm(
      forms5m,
      oppType,
      candidate45.startTime,
      bar5.time
    );

    if (!trig5m) continue;

    const triggerLevel =
      side === 'LONG'
        ? getCausalExtreme(trig5m, bar5.time - 1, 'high')
        : getCausalExtreme(trig5m, bar5.time - 1, 'low');

    const prevBar5 = candles5m[i5 - 1];
    const broke =
      side === 'LONG'
        ? bar5.close > triggerLevel && prevBar5.close <= triggerLevel * 1.003
        : bar5.close < triggerLevel && prevBar5.close >= triggerLevel * 0.997;

    if (!broke) continue;

    // SL đầu tiên đặt ở đáy Form Buy 45' (hoặc đỉnh Form Sell 45') + dư ra slBufferPct%
    const rawSl =
      side === 'LONG'
        ? getCausalExtreme(candidate45, bar5CloseTime, 'low')
        : getCausalExtreme(candidate45, bar5CloseTime, 'high');
    const slPrice = side === 'LONG' ? rawSl * bufferMultLong : rawSl * bufferMultShort;

    const slValid = side === 'LONG' ? slPrice < bar5.close : slPrice > bar5.close;
    if (!slValid) continue;

    const pos = {
      id: tradeCounter++,
      entryNum: 1,
      tag: 'E1 [45m→5m]',
      side,
      entryTime: bar5.time,
      entryPrice: bar5.close,
      slPrice,
      rawSlPrice: rawSl,
      triggerLevel,
      triggerStartTime: trig5m.startTime,
      formId: candidate45.id,
      formMaturity: candidate45.maturityPct,
      exitTime: null,
      exitPrice: null,
      exitReason: 'OPEN',
      priceMovePct: 0,
      pnlPct: 0,
      rMultiple: 0,
      status: 'OPEN',
    };

    trades.push(pos);
    usedForm45Ids.add(candidate45.id);
    campaign = {
      side,
      startTime: bar5.time,
      lastEntryTime: bar5.time,
      lastEntryPrice: bar5.close,
      lastSlPrice: slPrice,
      bestSinceLastEntry: bar5.high,
      entriesCount: 1,
      openPositions: [pos],
      form45Id: candidate45.id,
    };
    if (side === 'SHORT') campaign.bestSinceLastEntry = bar5.low;
  }

  // Cập nhật PnL (% tài khoản theo Risk cố định) cho các lệnh đang mở ở cuối biểu đồ
  const lastPrice = candles5m.length ? candles5m[candles5m.length - 1].close : 0;
  for (const t of trades) {
    if (t.status === 'OPEN' && lastPrice > 0) {
      const diff = t.side === 'LONG' ? lastPrice - t.entryPrice : t.entryPrice - lastPrice;
      t.exitPrice = lastPrice;
      t.priceMovePct = (diff / t.entryPrice) * 100;
      const risk = Math.abs(t.entryPrice - t.slPrice);
      t.rMultiple = risk > 0 ? diff / risk : 0;
      t.pnlPct = t.rMultiple * config.riskPct;
    }
  }

  // Tính toán bộ chỉ số hiệu suất (KPI Summary)
  const summary = computePerformanceMetrics(trades, config);

  // Xác định trạng thái Live hiện tại ở nến cuối cùng
  const latestForm45 = forms45m.length ? forms45m[forms45m.length - 1] : null;
  const liveStatus = {
    activeCampaign: campaign
      ? {
          side: campaign.side,
          entriesCount: campaign.entriesCount,
          maxEntries: config.maxEntries,
          openCount: campaign.openPositions.length,
        }
      : null,
    latestForm45: latestForm45
      ? {
          type: latestForm45.type,
          maturityPct: latestForm45.maturityPct,
          outside4060: latestForm45.outside4060,
          extremeRsi: latestForm45.extremeRsi,
        }
      : null,
  };

  const evalStartTime = candles5m.length > 60 ? candles5m[60].time : candles5m[0]?.time ?? null;
  const evalEndTime = candles5m.length ? candles5m[candles5m.length - 1].time : null;
  const period = {
    startTime: evalStartTime,
    endTime: evalEndTime,
    days: evalStartTime != null && evalEndTime != null ? (evalEndTime - evalStartTime) / 86_400_000 : 0,
    start1mTime: candles1m.length ? candles1m[0].time : null,
    firstTradeTime: trades.length ? trades[0].entryTime : null,
    lastTradeTime: trades.length ? trades[trades.length - 1].entryTime : null,
  };

  return {
    config,
    trades,
    summary,
    period,
    formsByTf: {
      '45m': forms45m,
      '5m': forms5m,
      '1m': forms1m,
    },
    liveStatus,
  };
}

function computePerformanceMetrics(trades, config) {
  const closed = trades.filter((t) => t.status === 'CLOSED');
  const open = trades.filter((t) => t.status === 'OPEN');

  let netProfitPct = 0;      // Cộng dồn % đơn (mỗi lệnh dính SL = -riskPct%)
  let grossProfitPct = 0;
  let grossLossPct = 0;
  let wins = 0;
  let losses = 0;
  let totalR = 0;
  let bestTradePct = 0;
  let worstTradePct = 0;

  let equitySimple = 0;
  let peakSimple = 0;
  let maxDrawdownPct = 0;

  let equityCompound = 100;
  let peakCompound = 100;
  let maxDrawdownCompoundPct = 0;

  // Sắp xếp theo thời gian đóng lệnh để tính Max Drawdown chính xác
  const ordered = [...trades].sort((a, b) => (a.exitTime || Infinity) - (b.exitTime || Infinity));
  for (const t of ordered) {
    const pct = t.pnlPct || 0;
    netProfitPct += pct;
    totalR += t.rMultiple || 0;
    if (pct > bestTradePct) bestTradePct = pct;
    if (pct < worstTradePct) worstTradePct = pct;

    if (pct >= 0) {
      grossProfitPct += pct;
      wins += 1;
    } else {
      grossLossPct += Math.abs(pct);
      losses += 1;
    }

    // Equity đơn (%)
    equitySimple += pct;
    if (equitySimple > peakSimple) peakSimple = equitySimple;
    const ddSimple = peakSimple - equitySimple;
    if (ddSimple > maxDrawdownPct) maxDrawdownPct = ddSimple;

    // Equity lãi kép (%)
    equityCompound = Math.max(0, equityCompound * (1 + pct / 100));
    if (equityCompound > peakCompound) peakCompound = equityCompound;
    const ddComp = peakCompound > 0 ? ((peakCompound - equityCompound) / peakCompound) * 100 : 0;
    if (ddComp > maxDrawdownCompoundPct) maxDrawdownCompoundPct = ddComp;
  }

  const totalTrades = trades.length;
  const compoundedReturnPct = equityCompound - 100;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const profitFactor = grossLossPct > 0 ? grossProfitPct / grossLossPct : grossProfitPct > 0 ? 99.9 : 0;
  const avgWinPct = wins > 0 ? grossProfitPct / wins : 0;
  const avgLossPct = losses > 0 ? grossLossPct / losses : 0;
  const avgR = totalTrades > 0 ? totalR / totalTrades : 0;

  const entry1Count = trades.filter((t) => t.entryNum === 1).length;
  const addonCount = trades.filter((t) => t.entryNum > 1).length;
  const longCount = trades.filter((t) => t.side === 'LONG').length;
  const shortCount = trades.filter((t) => t.side === 'SHORT').length;

  return {
    riskPct: config.riskPct,
    totalTrades,
    closedCount: closed.length,
    openCount: open.length,
    wins,
    losses,
    winRate,
    netProfitPct,
    compoundedReturnPct,
    grossProfitPct,
    grossLossPct,
    profitFactor,
    maxDrawdownPct,
    maxDrawdownCompoundPct,
    avgWinPct,
    avgLossPct,
    avgR,
    totalR,
    bestTradePct,
    worstTradePct,
    entry1Count,
    addonCount,
    longCount,
    shortCount,
  };
}

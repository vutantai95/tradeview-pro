export function computeSMA(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function computeEMA(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function computeEMANullSafe(values, period) {
  const out = new Array(values.length).fill(null);
  const validVals = [];
  const validIdx = [];
  for (let i = 0; i < values.length; i++) {
    if (values[i] != null && Number.isFinite(values[i])) {
      validVals.push(values[i]);
      validIdx.push(i);
    }
  }
  const ema = computeEMA(validVals, period);
  for (let j = 0; j < ema.length; j++) {
    if (ema[j] != null) out[validIdx[j]] = ema[j];
  }
  return out;
}

export function computeWMA(values, period) {
  const out = new Array(values.length).fill(null);
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let weightedSum = 0;
    let valid = true;
    for (let k = 0; k < period; k++) {
      const v = values[i - k];
      if (v == null || !Number.isFinite(v)) {
        valid = false;
        break;
      }
      weightedSum += v * (period - k);
    }
    if (valid) out[i] = weightedSum / denom;
  }
  return out;
}

export function computeBollinger(values, period = 20, mult = 2) {
  const middle = computeSMA(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);

  for (let i = period - 1; i < values.length; i++) {
    const mean = middle[i];
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - mean;
      variance += d * d;
    }
    const std = Math.sqrt(variance / period);
    upper[i] = mean + mult * std;
    lower[i] = mean - mult * std;
  }
  return { upper, middle, lower };
}

export function computeRSI(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computePulsarSpectrum(values, rsiLength = 14, emaFastLen = 9, wmaSlowLen = 45) {
  const rsi = computeRSI(values, rsiLength);
  const emaFast = computeEMANullSafe(rsi, emaFastLen);
  const wmaSlow = computeWMA(rsi, wmaSlowLen);

  const n = values.length;
  const crossText = new Array(n).fill('No Cross');
  const signalText = new Array(n).fill('No Cross 50');

  const checkCross = (aPrev, aCurr, bPrev, bCurr) => {
    if (aPrev == null || aCurr == null || bPrev == null || bCurr == null) {
      return [false, false, false];
    }
    const up = aCurr > bCurr && aPrev <= bPrev;
    const down = aCurr < bCurr && aPrev >= bPrev;
    return [up || down, up, down];
  };

  for (let i = 1; i < n; i++) {
    const [cross9] = checkCross(rsi[i - 1], rsi[i], emaFast[i - 1], emaFast[i]);
    const [cross45] = checkCross(rsi[i - 1], rsi[i], wmaSlow[i - 1], wmaSlow[i]);
    crossText[i] =
      cross9 && cross45
        ? 'Cross both'
        : cross9
          ? 'Cross 9'
          : cross45
            ? 'Cross 45'
            : 'No Cross';

    const [, cross50Up, cross50Down] = checkCross(rsi[i - 1], rsi[i], 50, 50);
    signalText[i] = cross50Up
      ? 'Cross 50 Up'
      : cross50Down
        ? 'Cross 50 Down'
        : 'No Cross 50';
  }

  return {
    rsi,
    emaFast,
    wmaSlow,
    crossText,
    signalText,
  };
}

export function computeMACD(values, fast = 12, slow = 26, signalPeriod = 9) {
  const emaFast = computeEMA(values, fast);
  const emaSlow = computeEMA(values, slow);
  const macd = values.map((_, i) =>
    emaFast[i] != null && emaSlow[i] != null ? emaFast[i] - emaSlow[i] : null
  );

  const validMacd = [];
  const validIndices = [];
  macd.forEach((v, i) => {
    if (v != null) {
      validMacd.push(v);
      validIndices.push(i);
    }
  });

  const signalRaw = computeEMA(validMacd, signalPeriod);
  const signal = new Array(values.length).fill(null);
  const histogram = new Array(values.length).fill(null);

  signalRaw.forEach((val, idx) => {
    const origIdx = validIndices[idx];
    signal[origIdx] = val;
    if (val != null && macd[origIdx] != null) {
      histogram[origIdx] = macd[origIdx] - val;
    }
  });

  return { macd, signal, histogram };
}

export function computeHeikinAshi(candles) {
  const out = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? (c.open + c.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    out.push({
      time: c.time,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
      volume: c.volume,
    });
  }
  return out;
}

export function computeAllIndicators(candles) {
  const closes = candles.map((c) => c.close);
  return {
    ema20: computeEMA(closes, 20),
    sma50: computeSMA(closes, 50),
    bb: computeBollinger(closes, 20, 2),
    rsi: computeRSI(closes, 14),
    psspec: computePulsarSpectrum(closes, 14, 9, 45),
    macd: computeMACD(closes, 12, 26, 9),
    heikin: computeHeikinAshi(candles),
  };
}

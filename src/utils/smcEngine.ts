export interface Candle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface SwingPoint {
  index: number;
  time: number;
  price: number;
  type: 'high' | 'low';
}

export interface StructureLine {
  type: 'BOS' | 'LQ';
  direction: 'bullish' | 'bearish';
  startIndex: number;
  endIndex: number;
  price: number;
}

export interface FairValueGap {
  direction: 'bullish' | 'bearish';
  startIndex: number;
  endIndex: number;
  top: number;
  bottom: number;
  mitigated: boolean;
}

export interface VolumeProfileBin {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  volume: number;
  ratio: number; // 0 to 1 relative to max volume bin
  isPoc: boolean;
  inValueArea: boolean;
}

export interface EntryZone {
  direction: 'BUY' | 'SELL';
  fib1: number;
  fib2: number;
  level67: number; // corresponds to fib1 (default 0.67)
  level75: number; // corresponds to fib2 (default 0.75)
  level0: number;
  level100: number;
  startIndex: number;
  endIndex: number;
}

export interface SmcChecklist {
  htfAlignment: boolean;
  htfDetail: string;
  breakOfStructure: boolean;
  liquiditySweep: boolean;
  imbalance: boolean;
  pocAligned: boolean;
}

export interface RsiDivergence {
  type: 'bullish' | 'bearish';
  label: 'Bull' | 'Bear';
  startIndex: number;
  endIndex: number;
  startRsi: number;
  endRsi: number;
  startPrice: number;
  endPrice: number;
}

export interface SmcAnalysis {
  direction: 'BUY' | 'SELL';
  score: number; // 0 - 100
  htfZone: 'PREMIUM' | 'DISCOUNT' | 'EQ';
  htfBadge: string;
  checklist: SmcChecklist;
  swings: SwingPoint[];
  bos: StructureLine | null;
  lq: StructureLine | null;
  fvgs: FairValueGap[];
  entryZone: EntryZone | null;
  volumeProfile: VolumeProfileBin[];
  pocPrice: number | null;
  vpStartIndex: number;
  vpEndIndex: number;
  rsiSeries: Array<number | null>;
  rsiDivergences: RsiDivergence[];
  suggestedEntry: number;
  suggestedStop: number;
  suggestedTarget: number;
  stopPercent: number;
  riskReward: number;
  inEntryZone: boolean;
}

export function getHtfConfig(interval: string): { htfInterval: string; htfLabel: string } {
  switch (interval) {
    case '1m':
      return { htfInterval: '15m', htfLabel: '15m' };
    case '5m':
      return { htfInterval: '1h', htfLabel: '1h' };
    case '15m':
      return { htfInterval: '4h', htfLabel: '4h' };
    case '30m':
      return { htfInterval: '4h', htfLabel: '4h' };
    case '1h':
      return { htfInterval: '1d', htfLabel: '1d' };
    case '4h':
      return { htfInterval: '1d', htfLabel: '1d' };
    case '1d':
      return { htfInterval: '1w', htfLabel: '1w' };
    default:
      return { htfInterval: '1d', htfLabel: '1d' };
  }
}

export function detectSwings(candles: Candle[], left = 3, right = 3): SwingPoint[] {
  const swings: SwingPoint[] = [];
  if (candles.length < left + right + 1) return swings;

  for (let i = left; i < candles.length - right; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    let isHigh = true;
    let isLow = true;

    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].high >= high) isHigh = false;
      if (candles[j].low <= low) isLow = false;
      if (!isHigh && !isLow) break;
    }

    if (isHigh) {
      swings.push({ index: i, time: candles[i].time, price: high, type: 'high' });
    }
    if (isLow) {
      swings.push({ index: i, time: candles[i].time, price: low, type: 'low' });
    }
  }

  return swings;
}

export function calculateRsiSeries(candles: Candle[], period = 14): Array<number | null> {
  const n = candles.length;
  const result = new Array<number | null>(n).fill(null);
  if (n <= period) return result;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff > 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return result;
}

export function detectRsiDivergences(
  candles: Candle[],
  rsiSeries: Array<number | null>,
  left = 4,
  right = 2
): RsiDivergence[] {
  const n = candles.length;
  const pivotLows: Array<{ index: number; rsi: number; price: number }> = [];
  const pivotHighs: Array<{ index: number; rsi: number; price: number }> = [];

  for (let i = left; i < n - right; i++) {
    const r = rsiSeries[i];
    if (r === null) continue;

    let isLow = true;
    let isHigh = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      const rj = rsiSeries[j];
      if (rj === null) {
        isLow = false;
        isHigh = false;
        break;
      }
      if (rj <= r) isLow = false;
      if (rj >= r) isHigh = false;
      if (!isLow && !isHigh) break;
    }

    if (isLow) {
      pivotLows.push({ index: i, rsi: r, price: candles[i].low });
    }
    if (isHigh) {
      pivotHighs.push({ index: i, rsi: r, price: candles[i].high });
    }
  }

  const divergences: RsiDivergence[] = [];
  const minBars = 5;
  const maxBars = 60;

  // Compare consecutive RSI pivot lows for Regular Bullish Divergences (only when RSI < 50)
  for (let i = 1; i < pivotLows.length; i++) {
    const curr = pivotLows[i];
    const prev = pivotLows[i - 1];
    const barDist = curr.index - prev.index;
    if (barDist < minBars || barDist > maxBars) continue;

    // Regular Bullish: Price Lower Low + RSI Higher Low, both RSI pivots strictly below 50
    if (curr.price < prev.price && curr.rsi > prev.rsi + 1.2 && prev.rsi < 50 && curr.rsi < 50) {
      divergences.push({
        type: 'bullish',
        label: 'Bull',
        startIndex: prev.index,
        endIndex: curr.index,
        startRsi: prev.rsi,
        endRsi: curr.rsi,
        startPrice: prev.price,
        endPrice: curr.price,
      });
    }
  }

  // Compare consecutive RSI pivot highs for Regular Bearish Divergences (only when RSI > 50)
  for (let i = 1; i < pivotHighs.length; i++) {
    const curr = pivotHighs[i];
    const prev = pivotHighs[i - 1];
    const barDist = curr.index - prev.index;
    if (barDist < minBars || barDist > maxBars) continue;

    // Regular Bearish: Price Higher High + RSI Lower High, both RSI pivots strictly above 50
    if (curr.price > prev.price && curr.rsi < prev.rsi - 1.2 && prev.rsi > 50 && curr.rsi > 50) {
      divergences.push({
        type: 'bearish',
        label: 'Bear',
        startIndex: prev.index,
        endIndex: curr.index,
        startRsi: prev.rsi,
        endRsi: curr.rsi,
        startPrice: prev.price,
        endPrice: curr.price,
      });
    }
  }

  divergences.sort((a, b) => a.endIndex - b.endIndex);
  return divergences;
}

export function analyzeSMC(
  candles: Candle[],
  htfCandles: Candle[] = [],
  htfLabel = '1d',
  fibLevel1 = 0.67,
  fibLevel2 = 0.75
): SmcAnalysis {
  const n = candles.length;
  const fallbackPrice = n > 0 ? candles[n - 1].close : 0;
  const rsiSeries = calculateRsiSeries(candles, 14);
  const rsiDivergences = detectRsiDivergences(candles, rsiSeries, 4, 2);

  if (n < 20) {
    return {
      direction: 'BUY',
      score: 0,
      htfZone: 'EQ',
      htfBadge: 'HTF EQ',
      checklist: {
        htfAlignment: false,
        htfDetail: `${htfLabel} Neutral`,
        breakOfStructure: false,
        liquiditySweep: false,
        imbalance: false,
        pocAligned: false,
      },
      swings: [],
      bos: null,
      lq: null,
      fvgs: [],
      entryZone: null,
      volumeProfile: [],
      pocPrice: null,
      vpStartIndex: 0,
      vpEndIndex: Math.max(0, n - 1),
      rsiSeries,
      rsiDivergences,
      suggestedEntry: fallbackPrice,
      suggestedStop: fallbackPrice * 0.99,
      suggestedTarget: fallbackPrice * 1.02,
      stopPercent: 1,
      riskReward: 2,
      inEntryZone: false,
    };
  }

  const lastPrice = candles[n - 1].close;
  const swings = detectSwings(candles, 3, 3);
  const swingHighs = swings.filter((s) => s.type === 'high');
  const swingLows = swings.filter((s) => s.type === 'low');

  // 1. HTF Premium / Discount analysis
  const htfWindow = htfCandles.length >= 10 ? htfCandles.slice(-30) : candles.slice(-Math.min(n, 80));
  let htfHigh = -Infinity;
  let htfLow = Infinity;
  for (const c of htfWindow) {
    if (c.high > htfHigh) htfHigh = c.high;
    if (c.low < htfLow) htfLow = c.low;
  }
  const htfRange = htfHigh - htfLow;
  const htfPos = htfRange > 0 ? (lastPrice - htfLow) / htfRange : 0.5;
  const htfZone: 'PREMIUM' | 'DISCOUNT' | 'EQ' =
    htfPos >= 0.52 ? 'PREMIUM' : htfPos <= 0.48 ? 'DISCOUNT' : 'EQ';
  const htfBadge =
    htfZone === 'PREMIUM'
      ? 'HTF PREMIUM'
      : htfZone === 'DISCOUNT'
        ? 'HTF DISCOUNT'
        : 'HTF EQ';

  // 2. Detect most recent Break of Structure (BOS) within recent 90 bars
  const searchStart = Math.max(0, n - 90);
  let latestBos: StructureLine | null = null;

  // Check bearish BOS (close below a swing low)
  for (let sIdx = swingLows.length - 1; sIdx >= 0; sIdx--) {
    const sw = swingLows[sIdx];
    if (sw.index < searchStart - 30) break;
    if (sw.index >= n - 2) continue;

    for (let i = sw.index + 2; i < n; i++) {
      if (candles[i].close < sw.price) {
        if (!latestBos || i > latestBos.endIndex) {
          latestBos = {
            type: 'BOS',
            direction: 'bearish',
            startIndex: sw.index,
            endIndex: i,
            price: sw.price,
          };
        }
        break;
      }
    }
  }

  // Check bullish BOS (close above a swing high)
  for (let sIdx = swingHighs.length - 1; sIdx >= 0; sIdx--) {
    const sw = swingHighs[sIdx];
    if (sw.index < searchStart - 30) break;
    if (sw.index >= n - 2) continue;

    for (let i = sw.index + 2; i < n; i++) {
      if (candles[i].close > sw.price) {
        if (!latestBos || i > latestBos.endIndex) {
          latestBos = {
            type: 'BOS',
            direction: 'bullish',
            startIndex: sw.index,
            endIndex: i,
            price: sw.price,
          };
        }
        break;
      }
    }
  }

  // Determine overall setup direction
  let direction: 'BUY' | 'SELL';
  if (latestBos) {
    direction = latestBos.direction === 'bullish' ? 'BUY' : 'SELL';
  } else {
    direction = htfZone === 'PREMIUM' ? 'SELL' : 'BUY';
  }

  // 3. Identify the active impulse leg for Entry Zone (0.67-0.75) & Volume Profile
  let legStartIndex = Math.max(0, n - 45);
  let legEndIndex = n - 1;
  let legHigh = -Infinity;
  let legLow = Infinity;

  if (latestBos) {
    if (direction === 'SELL') {
      // Origin is highest high between (bos.startIndex - 20) and bos.endIndex
      const originSearchFrom = Math.max(0, latestBos.startIndex - 20);
      let originIdx = originSearchFrom;
      let maxH = -Infinity;
      for (let i = originSearchFrom; i <= latestBos.endIndex; i++) {
        if (candles[i].high > maxH) {
          maxH = candles[i].high;
          originIdx = i;
        }
      }
      // Impulse low is lowest low from bos.endIndex to current bar
      let extremeIdx = latestBos.endIndex;
      let minL = Infinity;
      for (let i = latestBos.endIndex; i < n; i++) {
        if (candles[i].low < minL) {
          minL = candles[i].low;
          extremeIdx = i;
        }
      }
      legStartIndex = originIdx;
      legEndIndex = extremeIdx;
      legHigh = maxH;
      legLow = minL;
    } else {
      // Origin is lowest low between (bos.startIndex - 20) and bos.endIndex
      const originSearchFrom = Math.max(0, latestBos.startIndex - 20);
      let originIdx = originSearchFrom;
      let minL = Infinity;
      for (let i = originSearchFrom; i <= latestBos.endIndex; i++) {
        if (candles[i].low < minL) {
          minL = candles[i].low;
          originIdx = i;
        }
      }
      // Impulse high is highest high from bos.endIndex to current bar
      let extremeIdx = latestBos.endIndex;
      let maxH = -Infinity;
      for (let i = latestBos.endIndex; i < n; i++) {
        if (candles[i].high > maxH) {
          maxH = candles[i].high;
          extremeIdx = i;
        }
      }
      legStartIndex = originIdx;
      legEndIndex = extremeIdx;
      legHigh = maxH;
      legLow = minL;
    }
  } else {
    for (let i = legStartIndex; i < n; i++) {
      if (candles[i].high > legHigh) legHigh = candles[i].high;
      if (candles[i].low < legLow) legLow = candles[i].low;
    }
  }

  // 4. Detect Liquidity Sweep (LQ) supporting the direction
  let lq: StructureLine | null = null;
  if (direction === 'SELL') {
    // Look for a sweep above a prior swing high around leg origin
    const windowEnd = Math.min(n - 1, Math.max(legStartIndex + 3, latestBos ? latestBos.endIndex : n - 1));
    const windowStart = Math.max(0, legStartIndex - 40);
    const candidateHighs = swingHighs.filter((s) => s.index >= windowStart && s.index < legStartIndex);

    for (let sIdx = candidateHighs.length - 1; sIdx >= 0; sIdx--) {
      const priorHigh = candidateHighs[sIdx];
      for (let i = priorHigh.index + 2; i <= windowEnd; i++) {
        if (candles[i].high > priorHigh.price && candles[i].close <= priorHigh.price * 1.0015) {
          lq = {
            type: 'LQ',
            direction: 'bearish',
            startIndex: priorHigh.index,
            endIndex: i,
            price: priorHigh.price,
          };
          break;
        }
      }
      if (lq) break;
    }
  } else {
    // Look for a sweep below a prior swing low around leg origin
    const windowEnd = Math.min(n - 1, Math.max(legStartIndex + 3, latestBos ? latestBos.endIndex : n - 1));
    const windowStart = Math.max(0, legStartIndex - 40);
    const candidateLows = swingLows.filter((s) => s.index >= windowStart && s.index < legStartIndex);

    for (let sIdx = candidateLows.length - 1; sIdx >= 0; sIdx--) {
      const priorLow = candidateLows[sIdx];
      for (let i = priorLow.index + 2; i <= windowEnd; i++) {
        if (candles[i].low < priorLow.price && candles[i].close >= priorLow.price * 0.9985) {
          lq = {
            type: 'LQ',
            direction: 'bullish',
            startIndex: priorLow.index,
            endIndex: i,
            price: priorLow.price,
          };
          break;
        }
      }
      if (lq) break;
    }
  }

  // 5. Detect Fair Value Gaps (Imbalances) along the impulse leg & recent bars
  const fvgs: FairValueGap[] = [];
  const fvgFrom = Math.max(2, legStartIndex);
  const minGapPct = 0.0008;

  for (let i = fvgFrom; i < n; i++) {
    const cPrev2 = candles[i - 2];
    const cCurr = candles[i];

    // Bearish FVG
    if (cPrev2.low > cCurr.high) {
      const gapSize = (cPrev2.low - cCurr.high) / cCurr.high;
      if (gapSize >= minGapPct) {
        let mitigated = false;
        for (let k = i + 1; k < n; k++) {
          if (candles[k].high >= cPrev2.low) {
            mitigated = true;
            break;
          }
        }
        fvgs.push({
          direction: 'bearish',
          startIndex: i - 1,
          endIndex: Math.min(n - 1, i + 10),
          top: cPrev2.low,
          bottom: cCurr.high,
          mitigated,
        });
      }
    }

    // Bullish FVG
    if (cCurr.low > cPrev2.high) {
      const gapSize = (cCurr.low - cPrev2.high) / cPrev2.high;
      if (gapSize >= minGapPct) {
        let mitigated = false;
        for (let k = i + 1; k < n; k++) {
          if (candles[k].low <= cPrev2.high) {
            mitigated = true;
            break;
          }
        }
        fvgs.push({
          direction: 'bullish',
          startIndex: i - 1,
          endIndex: Math.min(n - 1, i + 10),
          top: cCurr.low,
          bottom: cPrev2.high,
          mitigated,
        });
      }
    }
  }

  const alignedFvgs = fvgs.filter((f) =>
    direction === 'SELL' ? f.direction === 'bearish' : f.direction === 'bullish'
  );
  // Keep up to 4 most relevant recent FVGs for clean visual chart clarity
  const displayFvgs = (alignedFvgs.length > 0 ? alignedFvgs : fvgs).slice(-4);

  // 6. Entry Zone (customizable Fibonacci retracement levels, default 0.67 - 0.75)
  const f1 = Math.max(0.05, Math.min(0.95, Number.isFinite(fibLevel1) ? fibLevel1 : 0.67));
  const f2 = Math.max(0.05, Math.min(0.95, Number.isFinite(fibLevel2) ? fibLevel2 : 0.75));
  const legRange = Math.max(0.0000001, legHigh - legLow);
  const entryZone: EntryZone =
    direction === 'SELL'
      ? {
          direction: 'SELL',
          fib1: f1,
          fib2: f2,
          level0: legLow,
          level100: legHigh,
          level67: legLow + legRange * f1,
          level75: legLow + legRange * f2,
          startIndex: legStartIndex,
          endIndex: n - 1,
        }
      : {
          direction: 'BUY',
          fib1: f1,
          fib2: f2,
          level0: legHigh,
          level100: legLow,
          level67: legHigh - legRange * f1,
          level75: legHigh - legRange * f2,
          startIndex: legStartIndex,
          endIndex: n - 1,
        };

  // 7. Fixed Range Volume Profile (FRVP) across the impulse leg + 70% Value Area
  const vpStartIndex = Math.max(0, legStartIndex);
  const vpEndIndex = n - 1;
  const binCount = 44;
  const binHeight = legRange / binCount;
  const rawBins = new Array<number>(binCount).fill(0);

  for (let i = vpStartIndex; i <= vpEndIndex; i++) {
    const c = candles[i];
    const vol = Math.max(c.volume || 0, 0.0001);
    const lowIdx = Math.max(0, Math.min(binCount - 1, Math.floor((c.low - legLow) / binHeight)));
    const highIdx = Math.max(0, Math.min(binCount - 1, Math.floor((c.high - legLow) / binHeight)));
    const span = highIdx - lowIdx + 1;
    const volPerBin = vol / span;
    for (let b = lowIdx; b <= highIdx; b++) {
      rawBins[b] += volPerBin;
    }
  }

  let maxBinVol = 0;
  let pocBinIdx = 0;
  let totalProfileVol = 0;
  for (let b = 0; b < binCount; b++) {
    totalProfileVol += rawBins[b];
    if (rawBins[b] > maxBinVol) {
      maxBinVol = rawBins[b];
      pocBinIdx = b;
    }
  }

  // Standard 70% Value Area expanding outward from POC
  const vaIndices = new Set<number>([pocBinIdx]);
  let vaVol = rawBins[pocBinIdx] || 0;
  let upPtr = pocBinIdx + 1;
  let downPtr = pocBinIdx - 1;
  const targetVaVol = totalProfileVol * 0.7;

  while (vaVol < targetVaVol && (upPtr < binCount || downPtr >= 0)) {
    const upVol = upPtr < binCount ? rawBins[upPtr] : -1;
    const downVol = downPtr >= 0 ? rawBins[downPtr] : -1;
    if (upVol >= downVol && upPtr < binCount) {
      vaIndices.add(upPtr);
      vaVol += upVol;
      upPtr++;
    } else if (downPtr >= 0) {
      vaIndices.add(downPtr);
      vaVol += downVol;
      downPtr--;
    } else {
      break;
    }
  }

  const volumeProfile: VolumeProfileBin[] = rawBins.map((vol, idx) => {
    const priceLow = legLow + idx * binHeight;
    const priceHigh = priceLow + binHeight;
    return {
      priceLow,
      priceHigh,
      priceMid: (priceLow + priceHigh) / 2,
      volume: vol,
      ratio: maxBinVol > 0 ? vol / maxBinVol : 0,
      isPoc: idx === pocBinIdx,
      inValueArea: vaIndices.has(idx) || (maxBinVol > 0 && vol / maxBinVol >= 0.52),
    };
  });

  const pocPrice = volumeProfile[pocBinIdx]?.priceMid ?? null;

  // Check if POC is aligned with entry zone (tolerance around fib1-fib2 or inside an aligned FVG)
  let pocAligned = false;
  if (pocPrice !== null) {
    const zoneLow = Math.min(entryZone.level67, entryZone.level75) - legRange * 0.08;
    const zoneHigh = Math.max(entryZone.level67, entryZone.level75) + legRange * 0.08;
    if (pocPrice >= zoneLow && pocPrice <= zoneHigh) {
      pocAligned = true;
    } else if (alignedFvgs.some((f) => pocPrice >= f.bottom && pocPrice <= f.top)) {
      pocAligned = true;
    }
  }

  // 8. Compute Trade Score (0 - 100) + Checklist
  const htfAlignment =
    (direction === 'SELL' && htfZone === 'PREMIUM') ||
    (direction === 'BUY' && htfZone === 'DISCOUNT');
  const breakOfStructure = latestBos !== null;
  const liquiditySweep = lq !== null;
  const imbalance = alignedFvgs.length > 0;

  let score = 0;
  if (htfAlignment) score += 25;
  if (breakOfStructure) score += 25;
  if (liquiditySweep) score += 25;
  if (imbalance) score += 25;

  const htfDetail =
    htfZone === 'PREMIUM'
      ? `${htfLabel} Premium`
      : htfZone === 'DISCOUNT'
        ? `${htfLabel} Discount`
        : `${htfLabel} Equilibrium`;

  // 9. Suggested Entry (fib 1) / Stop (range extreme) / Target for Auto Lot
  const suggestedEntry = entryZone.level67;
  const buffer = legRange * 0.04;
  const suggestedStop =
    direction === 'SELL' ? legHigh + buffer : Math.max(0.0000001, legLow - buffer);
  const suggestedTarget = direction === 'SELL' ? legLow : legHigh;

  const riskDist = Math.abs(suggestedEntry - suggestedStop);
  const rewardDist = Math.abs(suggestedTarget - suggestedEntry);
  const stopPercent = suggestedEntry > 0 ? (riskDist / suggestedEntry) * 100 : 1;
  const riskReward = riskDist > 0 ? rewardDist / riskDist : 2;

  // 10. Check if current candle touches or is inside the Entry Zone (fib1 - fib2)
  const latestCandle = candles[n - 1];
  const ezLow = Math.min(entryZone.level67, entryZone.level75);
  const ezHigh = Math.max(entryZone.level67, entryZone.level75);
  const inEntryZone =
    latestCandle.high >= ezLow && latestCandle.low <= ezHigh;

  return {
    direction,
    score,
    htfZone,
    htfBadge,
    checklist: {
      htfAlignment,
      htfDetail,
      breakOfStructure,
      liquiditySweep,
      imbalance,
      pocAligned,
    },
    swings: swings.slice(-60),
    bos: latestBos,
    lq,
    fvgs: displayFvgs,
    entryZone,
    volumeProfile,
    pocPrice,
    vpStartIndex,
    vpEndIndex,
    rsiSeries,
    rsiDivergences,
    suggestedEntry,
    suggestedStop,
    suggestedTarget,
    stopPercent: Number(stopPercent.toFixed(2)),
    riskReward: Number(riskReward.toFixed(2)),
    inEntryZone,
  };
}

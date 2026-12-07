import type { Candle, SmcAnalysis } from './smcEngine';

const UTC_MINUS_3_SEC = -3 * 3600;

function formatSnapPrice(price: number): string {
  if (!Number.isFinite(price)) return '0.00';
  const abs = Math.abs(price);
  if (abs >= 1000) return price.toFixed(2);
  if (abs >= 10) return price.toFixed(3);
  if (abs >= 1) return price.toFixed(4);
  if (abs >= 0.01) return price.toFixed(5);
  return price.toFixed(6);
}

function formatSnapAxisTime(unixSec: number, interval: string): string {
  if (interval === '1d') {
    const dUtc = new Date(unixSec * 1000);
    const day = String(dUtc.getUTCDate()).padStart(2, '0');
    const month = dUtc.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    return `${day} ${month}`;
  }
  const d = new Date((unixSec + UTC_MINUS_3_SEC) * 1000);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) return `${day} ${month}`;
  return `${hh}:${mm}`;
}

function encodeCanvasCompact(canvas: HTMLCanvasElement): string {
  try {
    const webp = canvas.toDataURL('image/webp', 0.78);
    if (webp.startsWith('data:image/webp')) return webp;
  } catch {
    // fallback to jpeg
  }
  return canvas.toDataURL('image/jpeg', 0.8);
}

/**
 * Downscales a live chart canvas into a compact, crisp WebP/JPEG data URL (~25-45 KB)
 * suitable for storing inside localStorage trade journal records.
 */
export function compressCanvasSnapshot(
  sourceCanvas: HTMLCanvasElement,
  maxWidth = 860
): string | null {
  try {
    if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) return null;
    const scale = Math.min(1, maxWidth / sourceCanvas.width);
    const targetW = Math.max(320, Math.round(sourceCanvas.width * scale));
    const targetH = Math.max(180, Math.round(sourceCanvas.height * scale));

    const out = document.createElement('canvas');
    out.width = targetW;
    out.height = targetH;
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#0a0b0e';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);
    return encodeCanvasCompact(out);
  } catch {
    return null;
  }
}

/**
 * Renders a self-contained dark-theme SMC chart snapshot offscreen for ANY symbol
 * (even coins in the Scanner that are not currently displayed on the main chart).
 */
export function renderSmcChartSnapshot(params: {
  symbol: string;
  interval: string;
  candles: Candle[];
  analysis: SmcAnalysis;
  palette?: 'gold' | 'classic';
}): string | null {
  try {
    const { symbol, interval, candles, analysis, palette = 'gold' } = params;
    if (!candles || candles.length < 15) return null;

    const width = 820;
    const height = 440;
    const priceAxisWidth = 74;
    const timeAxisHeight = 24;
    const chartWidth = width - priceAxisWidth;
    const chartHeight = height - timeAxisHeight;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Background
    ctx.fillStyle = '#0a0b0e';
    ctx.fillRect(0, 0, width, height);

    // Show the most recent ~85 candles plus right space for Volume Profile & labels
    const visibleBars = Math.min(88, candles.length);
    const rightSpaceBars = 22;
    const startIdx = Math.max(0, candles.length - visibleBars);
    const totalSlotBars = visibleBars + rightSpaceBars;
    const barSpacing = chartWidth / totalSlotBars;

    const indexToX = (idx: number) => (idx - startIdx + 0.5) * barSpacing;

    // Price bounds across visible candles + entry zone + stop/target
    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = startIdx; i < candles.length; i++) {
      if (candles[i].low < minP) minP = candles[i].low;
      if (candles[i].high > maxP) maxP = candles[i].high;
    }
    if (analysis.entryZone) {
      minP = Math.min(minP, analysis.entryZone.level0, analysis.entryZone.level100);
      maxP = Math.max(maxP, analysis.entryZone.level0, analysis.entryZone.level100);
    }
    if (analysis.suggestedStop > 0) {
      minP = Math.min(minP, analysis.suggestedStop);
      maxP = Math.max(maxP, analysis.suggestedStop);
    }
    if (analysis.suggestedTarget > 0) {
      minP = Math.min(minP, analysis.suggestedTarget);
      maxP = Math.max(maxP, analysis.suggestedTarget);
    }
    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) return null;

    const pad = (maxP - minP) * 0.11;
    minP -= pad;
    maxP += pad;
    const priceSpan = maxP - minP;
    const priceToY = (p: number) => ((maxP - p) / priceSpan) * chartHeight;

    // 1. Subtle horizontal grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    const gridSteps = 6;
    for (let g = 1; g < gridSteps; g++) {
      const y = Math.round((chartHeight / gridSteps) * g) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartWidth, y);
      ctx.stroke();

      const pVal = maxP - (priceSpan * g) / gridSteps;
      ctx.fillStyle = '#737988';
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatSnapPrice(pVal), chartWidth + 6, y);
    }

    // 2. Fair Value Gaps (Imbalance)
    for (const fvg of analysis.fvgs) {
      if (fvg.endIndex < startIdx) continue;
      const x1 = Math.max(0, indexToX(fvg.startIndex));
      const x2 = Math.min(chartWidth, indexToX(Math.min(candles.length + 6, fvg.endIndex + 10)));
      const y1 = priceToY(fvg.top);
      const y2 = priceToY(fvg.bottom);
      ctx.fillStyle =
        fvg.direction === 'bullish' ? 'rgba(16, 185, 129, 0.11)' : 'rgba(239, 68, 68, 0.11)';
      ctx.fillRect(x1, Math.min(y1, y2), Math.max(2, x2 - x1), Math.max(2, Math.abs(y2 - y1)));
    }

    // 3. Volume Profile + POC
    if (analysis.volumeProfile.length > 0) {
      const vpRightX = Math.min(chartWidth - 8, indexToX(candles.length - 1) + barSpacing * 12);
      const maxBarW = Math.min(95, barSpacing * 11);
      for (const bin of analysis.volumeProfile) {
        const yTop = priceToY(bin.priceHigh);
        const yBot = priceToY(bin.priceLow);
        const barH = Math.max(1.5, Math.abs(yBot - yTop) - 1);
        const barW = Math.max(2, bin.ratio * maxBarW);
        ctx.fillStyle = bin.isPoc
          ? 'rgba(212, 179, 95, 0.85)'
          : bin.inValueArea
            ? 'rgba(212, 179, 95, 0.28)'
            : 'rgba(100, 116, 139, 0.22)';
        ctx.fillRect(vpRightX - barW, Math.min(yTop, yBot), barW, barH);
      }
    }

    // 4. Fibonacci Entry Zone
    if (analysis.entryZone) {
      const ez = analysis.entryZone;
      const xStart = Math.max(0, indexToX(ez.startIndex));
      const xEnd = chartWidth;
      const y67 = priceToY(ez.level67);
      const y75 = priceToY(ez.level75);
      const bandTop = Math.min(y67, y75);
      const bandH = Math.max(2, Math.abs(y75 - y67));

      ctx.fillStyle = 'rgba(212, 179, 95, 0.16)';
      ctx.fillRect(xStart, bandTop, xEnd - xStart, bandH);

      ctx.strokeStyle = 'rgba(212, 179, 95, 0.72)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xStart, y67);
      ctx.lineTo(xEnd, y67);
      ctx.moveTo(xStart, y75);
      ctx.lineTo(xEnd, y75);
      ctx.stroke();

      ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#e5c87b';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ez.fib1), chartWidth - 6, y67 - 7);
      ctx.fillText(String(ez.fib2), chartWidth - 6, y75 + 8);
    }

    // 5. BOS & LQ lines
    const drawStruct = (line: SmcAnalysis['bos'], color: string) => {
      if (!line || line.endIndex < startIdx) return;
      const x1 = Math.max(0, indexToX(line.startIndex));
      const x2 = Math.min(chartWidth, indexToX(line.endIndex));
      const y = priceToY(line.price);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(line.type, (x1 + x2) / 2, y - 3);
    };
    drawStruct(analysis.bos, '#cbd5e1');
    drawStruct(analysis.lq, '#d4b35f');

    // 6. Candlesticks
    const bodyW = Math.max(2.5, Math.min(9, barSpacing * 0.68));
    const bullColor = palette === 'classic' ? '#10b981' : '#d4b35f';
    const bearColor = palette === 'classic' ? '#ef4444' : '#58667e';

    for (let i = startIdx; i < candles.length; i++) {
      const c = candles[i];
      const cx = indexToX(i);
      const isBull = c.close >= c.open;
      const color = isBull ? bullColor : bearColor;

      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      ctx.fillStyle = color;
      const topY = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
      ctx.fillRect(cx - bodyW / 2, topY, bodyW, bodyH);
    }

    // 7. Entry / Stop / Target dashed reference lines + price axis tags
    const drawLevel = (price: number, label: string, color: string) => {
      if (!(price > 0)) return;
      const y = priceToY(price);
      if (y < 6 || y > chartHeight - 6) return;

      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartWidth, y);
      ctx.stroke();
      ctx.restore();

      // Label above line
      ctx.fillStyle = color;
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${label} ${formatSnapPrice(price)}`, 10, y - 3);

      // Right price-axis badge
      ctx.fillStyle = color;
      ctx.fillRect(chartWidth + 1, y - 8, priceAxisWidth - 2, 16);
      ctx.fillStyle = '#050505';
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatSnapPrice(price), chartWidth + 5, y);
    };

    drawLevel(analysis.suggestedTarget, 'TARGET', '#10b981');
    drawLevel(analysis.suggestedEntry, 'ENTRY', '#d4b35f');
    drawLevel(analysis.suggestedStop, 'STOP', '#ef4444');

    // 8. Axes dividers
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(chartWidth + 0.5, 0);
    ctx.lineTo(chartWidth + 0.5, height);
    ctx.moveTo(0, chartHeight + 0.5);
    ctx.lineTo(width, chartHeight + 0.5);
    ctx.stroke();

    // Time axis ticks (UTC-3)
    const tickStep = Math.max(8, Math.floor(visibleBars / 6));
    ctx.fillStyle = '#737988';
    ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = startIdx + 4; i < candles.length; i += tickStep) {
      const x = indexToX(i);
      if (x > 28 && x < chartWidth - 28) {
        ctx.fillText(formatSnapAxisTime(candles[i].time, interval), x, chartHeight + timeAxisHeight / 2);
      }
    }
    ctx.fillText('UTC-3', chartWidth + priceAxisWidth / 2, chartHeight + timeAxisHeight / 2);

    // 9. Top-left Trade Stamp Overlay
    const lastPrice = candles[candles.length - 1].close;
    const badgeText = `${symbol} · ${interval.toUpperCase()} · ${analysis.direction} · Score ${analysis.score}${
      analysis.checklist.pocAligned ? ' + POC' : ''
    } · ${formatSnapPrice(lastPrice)}`;
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const textW = ctx.measureText(badgeText).width;
    ctx.fillStyle = 'rgba(10, 11, 14, 0.86)';
    ctx.fillRect(10, 10, textW + 18, 24);
    ctx.strokeStyle =
      analysis.direction === 'BUY' ? 'rgba(16, 185, 129, 0.55)' : 'rgba(239, 68, 68, 0.55)';
    ctx.strokeRect(10, 10, textW + 18, 24);
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, 19, 22);

    return encodeCanvasCompact(canvas);
  } catch {
    return null;
  }
}

/**
 * Quota-safe localStorage writer for tradeJournalRecords.
 * If browser storage is near 5MB, strips chartImage from the oldest records first
 * so trade statistics and history are always preserved.
 */
export function saveTradeJournalRecordsSafe(records: any[]): void {
  try {
    localStorage.setItem('tradeJournalRecords', JSON.stringify(records));
    return;
  } catch {
    // Strip oldest chart screenshots until payload fits cleanly
    const trimmed = records.map((r) => ({ ...r }));
    for (let i = trimmed.length - 1; i >= 0; i--) {
      if (trimmed[i].chartImage) {
        delete trimmed[i].chartImage;
        try {
          localStorage.setItem('tradeJournalRecords', JSON.stringify(trimmed));
          return;
        } catch {
          // continue stripping older images
        }
      }
    }
  }
}

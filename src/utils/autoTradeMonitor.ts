import { saveTradeJournalRecordsSafe } from './chartSnapshot';

export interface AutoClosedTradeEvent {
  id: string;
  pair: string;
  direction: 'Long' | 'Short';
  result: 'Win' | 'Loss';
  pnl: number;
  closePrice: number;
  closedAt: number;
}

const BINANCE_KLINE_HOSTS = [
  'https://data-api.binance.vision/api/v3/klines',
  'https://api.binance.com/api/v3/klines',
];

function parsePriceFromNotes(notes: string | undefined, label: 'Entrada' | 'Stop' | 'Alvo'): number {
  if (!notes) return 0;
  const regex = new RegExp(`${label}:\\s*([0-9]+(?:\\.[0-9]+)?)`, 'i');
  const match = notes.match(regex);
  if (!match) return 0;
  const val = parseFloat(match[1]);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function formatMonitorPrice(price: number): string {
  if (!Number.isFinite(price)) return '0';
  const abs = Math.abs(price);
  if (abs >= 1000) return price.toFixed(2);
  if (abs >= 10) return price.toFixed(3);
  if (abs >= 1) return price.toFixed(4);
  if (abs >= 0.01) return price.toFixed(5);
  return price.toFixed(6);
}

async function fetchCandlesSince(
  symbol: string,
  openedAtMs: number
): Promise<Array<{ openTime: number; open: number; high: number; low: number; close: number }>> {
  const ageMs = Math.max(0, Date.now() - openedAtMs);
  let interval = '1m';
  if (ageMs > 10 * 24 * 60 * 60 * 1000) interval = '1h';
  else if (ageMs > 3 * 24 * 60 * 60 * 1000) interval = '15m';
  else if (ageMs > 15 * 60 * 60 * 1000) interval = '5m';

  for (const host of BINANCE_KLINE_HOSTS) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    try {
      const url = `${host}?symbol=${encodeURIComponent(symbol)}&interval=${interval}&startTime=${openedAtMs}&limit=1000`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) continue;
      const raw = await res.json();
      if (!Array.isArray(raw)) continue;

      if (raw.length > 0) {
        return raw.map((k: any) => ({
          openTime: Number(k[0]),
          open: parseFloat(k[1]),
          high: parseFloat(k[2]),
          low: parseFloat(k[3]),
          close: parseFloat(k[4]),
        }));
      }

      // Trade just opened within the current 1m candle: check live close price only (avoid prior wick)
      const latestUrl = `${host}?symbol=${encodeURIComponent(symbol)}&interval=1m&limit=1`;
      const latestRes = await fetch(latestUrl, { signal: controller.signal });
      if (!latestRes.ok) continue;
      const latestRaw = await latestRes.json();
      if (Array.isArray(latestRaw) && latestRaw.length > 0) {
        const c = parseFloat(latestRaw[0][4]);
        if (Number.isFinite(c)) {
          return [{ openTime: Date.now(), open: c, high: c, low: c, close: c }];
        }
      }
      return [];
    } catch {
      // try next mirror
    } finally {
      window.clearTimeout(timer);
    }
  }
  return [];
}

let isChecking = false;

export async function checkAndAutoCloseOpenTrades(): Promise<AutoClosedTradeEvent[]> {
  if (isChecking) return [];
  isChecking = true;
  const closedEvents: AutoClosedTradeEvent[] = [];

  try {
    const raw = localStorage.getItem('tradeJournalRecords');
    if (!raw) return [];
    const records: any[] = JSON.parse(raw);
    if (!Array.isArray(records) || records.length === 0) return [];

    const openCandidates = records.filter((r) => {
      if (!r || r.result !== 'Open' || !r.pair) return false;
      const stop = Number(r.stopPrice) || parsePriceFromNotes(r.notes, 'Stop');
      const target = Number(r.targetPrice) || parsePriceFromNotes(r.notes, 'Alvo');
      return stop > 0 && target > 0;
    });

    if (openCandidates.length === 0) return [];

    // Group earliest openedAt per symbol to minimize requests
    const earliestBySymbol = new Map<string, number>();
    for (const r of openCandidates) {
      const sym = String(r.pair).toUpperCase();
      const parsedOpened = Number(r.openedAt) || new Date(r.date).getTime() || Date.now();
      const prev = earliestBySymbol.get(sym);
      if (prev === undefined || parsedOpened < prev) {
        earliestBySymbol.set(sym, parsedOpened);
      }
    }

    const candlesBySymbol = new Map<
      string,
      Array<{ openTime: number; open: number; high: number; low: number; close: number }>
    >();

    await Promise.all(
      Array.from(earliestBySymbol.entries()).map(async ([sym, sinceMs]) => {
        const list = await fetchCandlesSince(sym, sinceMs);
        if (list.length > 0) candlesBySymbol.set(sym, list);
      })
    );

    if (candlesBySymbol.size === 0) return [];

    let changed = false;
    const updatedRecords = records.map((r) => {
      if (!r || r.result !== 'Open' || !r.pair) return r;

      const sym = String(r.pair).toUpperCase();
      const candles = candlesBySymbol.get(sym);
      if (!candles || candles.length === 0) return r;

      const stop = Number(r.stopPrice) || parsePriceFromNotes(r.notes, 'Stop');
      const target = Number(r.targetPrice) || parsePriceFromNotes(r.notes, 'Alvo');
      if (!(stop > 0 && target > 0)) return r;

      const openedAt = Number(r.openedAt) || new Date(r.date).getTime() || 0;
      const isLong = r.direction === 'Long';

      let outcome: 'Win' | 'Loss' | null = null;
      let closePrice = 0;
      let closedAt = Date.now();

      for (const c of candles) {
        if (c.openTime < openedAt && candles.length > 1) continue;

        const hitStop = isLong ? c.low <= stop : c.high >= stop;
        const hitTarget = isLong ? c.high >= target : c.low <= target;

        if (hitStop && hitTarget) {
          // Conservative tie-breaker if both hit in the same candle: stop first
          outcome = 'Loss';
          closePrice = stop;
          closedAt = c.openTime;
          break;
        }
        if (hitStop) {
          outcome = 'Loss';
          closePrice = stop;
          closedAt = c.openTime;
          break;
        }
        if (hitTarget) {
          outcome = 'Win';
          closePrice = target;
          closedAt = c.openTime;
          break;
        }
      }

      if (!outcome) return r;

      const finalPnl =
        outcome === 'Win'
          ? Number.isFinite(Number(r.suggestedWinPnl))
            ? Number(r.suggestedWinPnl)
            : 0
          : Number.isFinite(Number(r.suggestedLossPnl))
            ? Number(r.suggestedLossPnl)
            : 0;

      const closedTimeStr = new Date(closedAt).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const closeTag =
        outcome === 'Win'
          ? `✅ Fechado Auto (ALVO ${formatMonitorPrice(closePrice)} às ${closedTimeStr})`
          : `🛑 Fechado Auto (STOP ${formatMonitorPrice(closePrice)} às ${closedTimeStr})`;

      changed = true;
      closedEvents.push({
        id: r.id,
        pair: sym,
        direction: r.direction,
        result: outcome,
        pnl: finalPnl,
        closePrice,
        closedAt,
      });

      return {
        ...r,
        result: outcome,
        pnl: finalPnl,
        closedAt,
        autoClosed: true,
        notes: r.notes ? `${r.notes} | ${closeTag}` : closeTag,
      };
    });

    if (changed) {
      saveTradeJournalRecordsSafe(updatedRecords);
      window.dispatchEvent(new Event('tradeJournalUpdated'));
    }
  } catch (err) {
    console.error('Auto close trade monitor error:', err);
  } finally {
    isChecking = false;
  }

  return closedEvents;
}

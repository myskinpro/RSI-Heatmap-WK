import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import axios from 'axios';
import {
  Camera,
  BookOpen,
  RotateCcw,
  Maximize2,
  Minimize2,
  Flag,
  ChevronDown,
  Search,
  Settings,
  Check,
  Star,
  RefreshCw,
  Play,
  Pause,
  SkipForward,
  X,
  ArrowUpRight,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  analyzeSMC,
  getHtfConfig,
  type Candle,
  type SmcAnalysis,
} from '../utils/smcEngine';
import {
  renderSmcChartSnapshot,
  saveTradeJournalRecordsSafe,
} from '../utils/chartSnapshot';
import {
  TradingChartCanvas,
  formatChartPrice,
  type SmcVisibility,
  type TradingChartHandle,
} from './TradingChartCanvas';

interface ScannerItem {
  symbol: string;
  base: string;
  name: string;
  price: number;
  changePct: number;
  direction: 'BUY' | 'SELL';
  score: number;
  pocAligned: boolean;
  inEntryZone?: boolean;
  htfZone: 'PREMIUM' | 'DISCOUNT' | 'EQ';
  htfBadge: string;
  stopPercent: number;
  riskReward: number;
  suggestedEntry?: number;
  suggestedStop?: number;
  suggestedTarget?: number;
}

interface ChartsWorkspaceProps {
  onNavigateToJournal?: () => void;
}

const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const;

const DEFAULT_PAIRS: Array<{ symbol: string; base: string; name: string }> = [
  { symbol: 'BTCUSDT', base: 'BTC', name: 'Bitcoin / Tether' },
  { symbol: 'ETHUSDT', base: 'ETH', name: 'Ethereum / Tether' },
  { symbol: 'SOLUSDT', base: 'SOL', name: 'Solana / Tether' },
  { symbol: 'BNBUSDT', base: 'BNB', name: 'BNB / Tether' },
  { symbol: 'XRPUSDT', base: 'XRP', name: 'XRP / Tether' },
  { symbol: 'ADAUSDT', base: 'ADA', name: 'Cardano / Tether' },
  { symbol: 'DOGEUSDT', base: 'DOGE', name: 'Dogecoin / Tether' },
  { symbol: 'AVAXUSDT', base: 'AVAX', name: 'Avalanche / Tether' },
  { symbol: 'LINKUSDT', base: 'LINK', name: 'Chainlink / Tether' },
  { symbol: 'SUIUSDT', base: 'SUI', name: 'Sui / Tether' },
  { symbol: 'NEARUSDT', base: 'NEAR', name: 'NEAR Protocol / Tether' },
  { symbol: 'DOTUSDT', base: 'DOT', name: 'Polkadot / Tether' },
  { symbol: 'APTUSDT', base: 'APT', name: 'Aptos / Tether' },
  { symbol: 'ARBUSDT', base: 'ARB', name: 'Arbitrum / Tether' },
  { symbol: 'OPUSDT', base: 'OP', name: 'Optimism / Tether' },
  { symbol: 'INJUSDT', base: 'INJ', name: 'Injective / Tether' },
  { symbol: 'AAVEUSDT', base: 'AAVE', name: 'Aave / Tether' },
  { symbol: 'UNIUSDT', base: 'UNI', name: 'Uniswap / Tether' },
  { symbol: 'LTCUSDT', base: 'LTC', name: 'Litecoin / Tether' },
  { symbol: 'BCHUSDT', base: 'BCH', name: 'Bitcoin Cash / Tether' },
  { symbol: 'ATOMUSDT', base: 'ATOM', name: 'Cosmos / Tether' },
  { symbol: 'RENDERUSDT', base: 'RENDER', name: 'Render / Tether' },
  { symbol: 'FILUSDT', base: 'FIL', name: 'Filecoin / Tether' },
  { symbol: 'TIAUSDT', base: 'TIA', name: 'Celestia / Tether' },
  { symbol: 'HBARUSDT', base: 'HBAR', name: 'Hedera / Tether' },
  { symbol: 'ZECUSDT', base: 'ZEC', name: 'Zcash / Tether' },
  { symbol: 'SEIUSDT', base: 'SEI', name: 'Sei / Tether' },
  { symbol: 'ZROUSDT', base: 'ZRO', name: 'LayerZero / Tether' },
  { symbol: 'ALGOUSDT', base: 'ALGO', name: 'Algorand / Tether' },
  { symbol: 'HYPERUSDT', base: 'HYPER', name: 'Hyperlane / Tether' },
  { symbol: 'MORPHOUSDT', base: 'MORPHO', name: 'Morpho / Tether' },
  { symbol: 'JUPUSDT', base: 'JUP', name: 'Jupiter / Tether' },
  { symbol: 'ICPUSDT', base: 'ICP', name: 'Internet Computer / Tether' },
  { symbol: 'ONDOUSDT', base: 'ONDO', name: 'Ondo / Tether' },
  { symbol: 'ENAUSDT', base: 'ENA', name: 'Ethena / Tether' },
];

function mapIntervalToJournalTf(interval: string): string {
  switch (interval) {
    case '1m':
      return 'M1';
    case '5m':
      return 'M5';
    case '15m':
      return 'M15';
    case '30m':
      return 'M30';
    case '1h':
      return '1H';
    case '4h':
      return '4H';
    case '1d':
      return '1D';
    default:
      return '1H';
  }
}

function getLocalIsoDateTime(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 16);
}

const DIRECT_BINANCE_KLINE_HOSTS = [
  'https://data-api.binance.vision/api/v3/klines',
  'https://api.binance.com/api/v3/klines',
];

async function fetchDirectBinanceCandles(
  symbol: string,
  interval: string,
  limit: number
): Promise<Candle[]> {
  for (const host of DIRECT_BINANCE_KLINE_HOSTS) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    try {
      const url = `${host}?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        if (res.status === 400) return [];
        continue;
      }
      const raw = await res.json();
      if (!Array.isArray(raw) || raw.length === 0) continue;
      const mapped: Candle[] = raw
        .map((k: any) => ({
          time: Math.floor(Number(k[0]) / 1000),
          open: parseFloat(k[1]),
          high: parseFloat(k[2]),
          low: parseFloat(k[3]),
          close: parseFloat(k[4]),
          volume: parseFloat(k[5]),
        }))
        .filter((c: Candle) => Number.isFinite(c.open) && Number.isFinite(c.close));
      if (mapped.length > 0) return mapped;
    } catch {
      // try next mirror
    } finally {
      window.clearTimeout(timer);
    }
  }
  return [];
}

export const ChartsWorkspace: React.FC<ChartsWorkspaceProps> = ({ onNavigateToJournal }) => {
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<TradingChartHandle | null>(null);

  const [symbol, setSymbol] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('smcChartSymbol');
      return saved && saved.trim().length >= 3 ? saved.trim().toUpperCase() : 'BTCUSDT';
    } catch {
      return 'BTCUSDT';
    }
  });
  const [interval, setIntervalTf] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('smcChartInterval');
      return saved && (TIMEFRAMES as readonly string[]).includes(saved) ? saved : '1h';
    } catch {
      return '1h';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('smcChartSymbol', symbol);
    } catch {
      // ignore
    }
  }, [symbol]);

  useEffect(() => {
    try {
      localStorage.setItem('smcChartInterval', interval);
    } catch {
      // ignore
    }
  }, [interval]);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [htfCandles, setHtfCandles] = useState<Candle[]>([]);
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);

  // Symbol dropdown
  const [symbolDropdownOpen, setSymbolDropdownOpen] = useState(false);
  const [symbolSearch, setSymbolSearch] = useState('');

  // Flagged symbols
  const [flaggedSymbols, setFlaggedSymbols] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('smcChartFlagged');
      return saved ? JSON.parse(saved) : ['BTCUSDT'];
    } catch {
      return ['BTCUSDT'];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('smcChartFlagged', JSON.stringify(flaggedSymbols));
    } catch {
      // ignore
    }
  }, [flaggedSymbols]);

  // Scanner state
  const [scannerItems, setScannerItems] = useState<ScannerItem[]>([]);
  const [scannerLoading, setScannerLoading] = useState(true);
  const [scannerMinScore, setScannerMinScore] = useState<0 | 100>(100);
  const [scannerOnlyEntryZone, setScannerOnlyEntryZone] = useState(false);

  // Entry Zone touch alert (sound + toast + automatic journal logging)
  const [entrySoundEnabled, setEntrySoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('smcEntryZoneSoundAlert');
      return saved !== null ? saved === 'true' : true;
    } catch {
      return true;
    }
  });
  const [autoJournalEnabled, setAutoJournalEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('smcAutoJournalEnabled');
      return saved !== null ? saved === 'true' : true;
    } catch {
      return true;
    }
  });
  const [entryAlertToast, setEntryAlertToast] = useState<{
    symbol: string;
    direction: 'BUY' | 'SELL';
    price: number;
    autoSaved?: boolean;
  } | null>(null);
  const entrySoundEnabledRef = useRef(entrySoundEnabled);
  const autoJournalEnabledRef = useRef(autoJournalEnabled);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const prevInEntryZoneRef = useRef<Set<string>>(new Set());
  const entryZoneSeededRef = useRef(false);
  const entryToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    entrySoundEnabledRef.current = entrySoundEnabled;
    try {
      localStorage.setItem('smcEntryZoneSoundAlert', String(entrySoundEnabled));
    } catch {
      // ignore
    }
  }, [entrySoundEnabled]);

  useEffect(() => {
    autoJournalEnabledRef.current = autoJournalEnabled;
    try {
      localStorage.setItem('smcAutoJournalEnabled', String(autoJournalEnabled));
    } catch {
      // ignore
    }
  }, [autoJournalEnabled]);

  const getAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  useEffect(() => {
    const unlock = () => {
      if (entrySoundEnabledRef.current) getAudioContext();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [getAudioContext]);

  const playEntryZoneChime = useCallback(
    (direction: 'BUY' | 'SELL') => {
      try {
        const ctx = getAudioContext();
        if (!ctx || ctx.state !== 'running') return;
        const now = ctx.currentTime;
        const notes = direction === 'BUY' ? [587.33, 880] : [880, 587.33];
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const start = now + idx * 0.13;
          const duration = 0.38;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.linearRampToValueAtTime(0.055, start + 0.025);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start);
          osc.stop(start + duration + 0.02);
        });
      } catch {
        // ignore audio errors
      }
    },
    [getAudioContext]
  );

  const handleToggleEntrySound = () => {
    setEntrySoundEnabled((prev) => {
      const next = !prev;
      if (next) {
        const ctx = getAudioContext();
        if (ctx) {
          if (ctx.state === 'suspended') {
            ctx.resume().then(() => playEntryZoneChime('BUY')).catch(() => {});
          } else {
            playEntryZoneChime('BUY');
          }
        }
      }
      return next;
    });
  };

  // SMC overlay & Fibonacci entry level settings
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [candlePalette, setCandlePalette] = useState<'gold' | 'classic'>('gold');
  const [fibLevel1, setFibLevel1] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('smcFibLevel1');
      return saved ? Number(saved) : 0.67;
    } catch {
      return 0.67;
    }
  });
  const [fibLevel2, setFibLevel2] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('smcFibLevel2');
      return saved ? Number(saved) : 0.75;
    } catch {
      return 0.75;
    }
  });
  const [smcVisibility, setSmcVisibility] = useState<SmcVisibility>({
    swings: true,
    structure: true,
    fvg: true,
    entryZone: true,
    volumeProfile: true,
    tradePlan: false,
    rsiDivergence: true,
  });

  // Replay mode state
  const [replayActive, setReplayActive] = useState(false);
  const [replayPickMode, setReplayPickMode] = useState(false);
  const [replayCursor, setReplayCursor] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<number>(1);

  // Auto Lot Account state (Account size + Currency + Risk per trade %)
  const [accountSize, setAccountSize] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('smcAccountSize');
      return saved ? Math.max(10, Number(saved)) : 10000;
    } catch {
      return 10000;
    }
  });
  const [accountCurrency, setAccountCurrency] = useState<'USDT' | 'USD' | 'BRL'>(() => {
    try {
      const saved = localStorage.getItem('smcAccountCurrency');
      if (saved === 'USD' || saved === 'BRL' || saved === 'USDT') return saved;
      return 'USDT';
    } catch {
      return 'USDT';
    }
  });
  const [riskPerTradePct, setRiskPerTradePct] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('smcRiskPerTradePct');
      return saved ? Math.max(0.1, Number(saved)) : 1;
    } catch {
      return 1;
    }
  });
  const [lotSettingsOpen, setLotSettingsOpen] = useState(false);
  const [customStopPct, setCustomStopPct] = useState<string>('');

  // Journal Quick Modal
  const [journalModalOpen, setJournalModalOpen] = useState(false);
  const [journalResult, setJournalResult] = useState<'Win' | 'Loss' | 'Breakeven' | 'Open'>('Open');
  const [journalPnl, setJournalPnl] = useState('');
  const [journalNotes, setJournalNotes] = useState('');
  const [journalSnapshot, setJournalSnapshot] = useState<string | null>(null);
  const [journalSavedToast, setJournalSavedToast] = useState(false);

  // Cache latest scanner candle + SMC analysis per symbol for offscreen chart snapshots
  const scannerDataMapRef = useRef<Map<string, { candles: Candle[]; analysis: SmcAnalysis }>>(
    new Map()
  );

  // Fullscreen state
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('smcFibLevel1', String(fibLevel1));
      localStorage.setItem('smcFibLevel2', String(fibLevel2));
    } catch {
      // ignore
    }
  }, [fibLevel1, fibLevel2]);

  useEffect(() => {
    try {
      localStorage.setItem('smcAccountSize', String(accountSize));
      localStorage.setItem('smcAccountCurrency', accountCurrency);
      localStorage.setItem('smcRiskPerTradePct', String(riskPerTradePct));
    } catch {
      // ignore
    }
  }, [accountSize, accountCurrency, riskPerTradePct]);

  // Fetch chart candles (direct browser fetch from Binance CORS API first, backend fallback second)
  const activeRequestRef = useRef(0);
  const fetchCandles = useCallback(
    async (sym: string, tf: string, silent = false) => {
      const reqId = ++activeRequestRef.current;
      if (!silent) {
        setChartLoading(true);
        setChartError(null);
      }
      try {
        const { htfInterval } = getHtfConfig(tf);
        const [directCandles, directHtf] = await Promise.all([
          fetchDirectBinanceCandles(sym, tf, 260),
          fetchDirectBinanceCandles(sym, htfInterval, 60).catch(() => [] as Candle[]),
        ]);
        if (reqId !== activeRequestRef.current) return;

        if (directCandles.length > 0) {
          setCandles(directCandles);
          setHtfCandles(directHtf);
          setChartError(null);
          return;
        }

        // Fallback to backend proxy (includes Binance mirrors + OKX + KuCoin fallbacks)
        const res = await axios.get('/api/chart/klines', {
          params: { symbol: sym, interval: tf, limit: 260 },
          timeout: 15000,
        });
        if (reqId !== activeRequestRef.current) return;
        if (res.data && Array.isArray(res.data.candles) && res.data.candles.length > 0) {
          setCandles(res.data.candles);
          setHtfCandles(Array.isArray(res.data.htfCandles) ? res.data.htfCandles : []);
          setChartError(null);
        } else if (!silent) {
          setChartError('Não foi possível carregar este par.');
        }
      } catch (err: any) {
        if (reqId !== activeRequestRef.current) return;
        if (!silent) {
          setChartError(err?.response?.data?.error || 'Não foi possível carregar este par.');
        }
      } finally {
        if (!silent && reqId === activeRequestRef.current) setChartLoading(false);
      }
    },
    []
  );

  // Fetch scanner items (direct browser scan first to save Render.com quota, backend fallback second)
  const activeScannerReqRef = useRef(0);
  const fetchScanner = useCallback(
    async (tf: string, silent = false) => {
      const reqId = ++activeScannerReqRef.current;
      if (!silent) setScannerLoading(true);
      try {
        const { htfInterval, htfLabel } = getHtfConfig(tf);
        const items: ScannerItem[] = [];
        const batchSize = 7;

        for (let i = 0; i < DEFAULT_PAIRS.length; i += batchSize) {
          if (reqId !== activeScannerReqRef.current) return;
          const batch = DEFAULT_PAIRS.slice(i, i + batchSize);
          const batchResults = await Promise.all(
            batch.map(async (pair): Promise<ScannerItem | null> => {
              try {
                const [pairCandles, pairHtf] = await Promise.all([
                  fetchDirectBinanceCandles(pair.symbol, tf, 150),
                  fetchDirectBinanceCandles(pair.symbol, htfInterval, 40).catch(() => [] as Candle[]),
                ]);
                if (pairCandles.length < 25) return null;

                const smc = analyzeSMC(pairCandles, pairHtf, htfLabel, fibLevel1, fibLevel2);
                scannerDataMapRef.current.set(pair.symbol, { candles: pairCandles, analysis: smc });
                const latest = pairCandles[pairCandles.length - 1];
                const prev = pairCandles[Math.max(0, pairCandles.length - 2)];
                const changePct =
                  prev.close > 0 ? ((latest.close - prev.close) / prev.close) * 100 : 0;

                return {
                  symbol: pair.symbol,
                  base: pair.base,
                  name: pair.name,
                  price: latest.close,
                  changePct: Number(changePct.toFixed(2)),
                  direction: smc.direction,
                  score: smc.score,
                  pocAligned: smc.checklist.pocAligned,
                  inEntryZone: smc.inEntryZone,
                  htfZone: smc.htfZone,
                  htfBadge: smc.htfBadge,
                  stopPercent: smc.stopPercent,
                  riskReward: smc.riskReward,
                  suggestedEntry: smc.suggestedEntry,
                  suggestedStop: smc.suggestedStop,
                  suggestedTarget: smc.suggestedTarget,
                };
              } catch {
                return null;
              }
            })
          );
          for (const item of batchResults) {
            if (item) items.push(item);
          }
        }

        if (reqId !== activeScannerReqRef.current) return;

        if (items.length >= 3) {
          items.sort((a, b) => {
            if (Boolean(a.inEntryZone) !== Boolean(b.inEntryZone)) {
              return a.inEntryZone ? -1 : 1;
            }
            if (b.score !== a.score) return b.score - a.score;
            if (a.pocAligned !== b.pocAligned) return a.pocAligned ? -1 : 1;
            return a.symbol.localeCompare(b.symbol);
          });
          setScannerItems(items);
          return;
        }

        // Fallback to backend scanner if direct browser requests were blocked
        const res = await axios.get('/api/chart/scanner', {
          params: { interval: tf, fib1: fibLevel1, fib2: fibLevel2 },
          timeout: 25000,
        });
        if (reqId !== activeScannerReqRef.current) return;
        if (res.data && Array.isArray(res.data.items)) {
          setScannerItems(res.data.items);
        }
      } catch (err) {
        console.error('Scanner fetch error:', err);
      } finally {
        if (!silent && reqId === activeScannerReqRef.current) setScannerLoading(false);
      }
    },
    [fibLevel1, fibLevel2]
  );

  // Load initial candles once from server, then stream real-time ticks directly from Binance WebSocket (0 Render.com load)
  useEffect(() => {
    setReplayActive(false);
    setReplayPickMode(false);
    setReplayCursor(null);
    setReplayPlaying(false);
    setCustomStopPct('');

    fetchCandles(symbol, interval, false);

    const { htfInterval } = getHtfConfig(interval);
    const symLower = symbol.toLowerCase();
    const streams =
      htfInterval && htfInterval !== interval
        ? `${symLower}@kline_${interval}/${symLower}@kline_${htfInterval}`
        : `${symLower}@kline_${interval}`;

    const wsHosts = [
      'wss://data-stream.binance.vision/stream?streams=',
      'wss://stream.binance.com:9443/stream?streams=',
    ];

    let ws: WebSocket | null = null;
    let closedByCleanup = false;
    let reconnectTimer: number | null = null;
    let fallbackPollTimer: number | null = null;
    let attempt = 0;

    const mergeLiveCandle = (prev: Candle[], incoming: Candle): Candle[] => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      if (incoming.time < last.time) return prev;
      if (incoming.time === last.time) {
        if (
          last.open === incoming.open &&
          last.high === incoming.high &&
          last.low === incoming.low &&
          last.close === incoming.close &&
          last.volume === incoming.volume
        ) {
          return prev;
        }
        const next = prev.slice();
        next[next.length - 1] = incoming;
        return next;
      }
      const next = prev.length >= 300 ? prev.slice(1) : prev.slice();
      next.push(incoming);
      return next;
    };

    const stopFallbackPolling = () => {
      if (fallbackPollTimer !== null) {
        window.clearInterval(fallbackPollTimer);
        fallbackPollTimer = null;
      }
    };

    const startFallbackPolling = () => {
      if (fallbackPollTimer !== null) return;
      fallbackPollTimer = window.setInterval(() => {
        if (document.hidden) return;
        fetchCandles(symbol, interval, true);
      }, 15000);
    };

    const connectWs = () => {
      if (closedByCleanup) return;
      const host = wsHosts[attempt % wsHosts.length];
      try {
        ws = new WebSocket(`${host}${streams}`);
      } catch {
        startFallbackPolling();
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        stopFallbackPolling();
      };

      ws.onmessage = (event) => {
        if (closedByCleanup) return;
        try {
          const msg = JSON.parse(event.data);
          const k = msg?.data?.k ?? msg?.k;
          if (!k || typeof k.t !== 'number') return;

          const liveCandle: Candle = {
            time: Math.floor(k.t / 1000),
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close: parseFloat(k.c),
            volume: parseFloat(k.v),
          };
          if (!Number.isFinite(liveCandle.close)) return;

          if (k.i === interval) {
            setCandles((prev) => mergeLiveCandle(prev, liveCandle));
          } else if (k.i === htfInterval) {
            setHtfCandles((prev) => mergeLiveCandle(prev, liveCandle));
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (closedByCleanup) return;
        attempt += 1;
        if (attempt >= 2) {
          startFallbackPolling();
        }
        const delay = Math.min(15000, 1500 * Math.pow(1.6, Math.min(attempt, 5)));
        reconnectTimer = window.setTimeout(connectWs, delay);
      };
    };

    connectWs();

    const handleVisibility = () => {
      if (!document.hidden && (!ws || ws.readyState !== WebSocket.OPEN)) {
        fetchCandles(symbol, interval, true);
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connectWs();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      closedByCleanup = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      stopFallbackPolling();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [symbol, interval, fetchCandles]);

  // Load scanner on interval/fib change & poll every 45s
  useEffect(() => {
    entryZoneSeededRef.current = false;
    prevInEntryZoneRef.current = new Set();
    fetchScanner(interval, false);
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      fetchScanner(interval, true);
    }, 45000);
    return () => window.clearInterval(timer);
  }, [interval, fetchScanner]);

  // Replay playback timer
  useEffect(() => {
    if (!replayActive || !replayPlaying || replayCursor === null) return;
    const delayMs = Math.max(160, Math.round(750 / replaySpeed));
    const timer = window.setInterval(() => {
      setReplayCursor((prev) => {
        if (prev === null || prev >= candles.length - 1) {
          setReplayPlaying(false);
          return candles.length - 1;
        }
        return prev + 1;
      });
    }, delayMs);
    return () => window.clearInterval(timer);
  }, [replayActive, replayPlaying, replayCursor, replaySpeed, candles.length]);

  // Visible candles (full live list OR sliced at replayCursor)
  const visibleCandles = useMemo(() => {
    if (replayActive && replayCursor !== null) {
      return candles.slice(0, Math.max(20, Math.min(candles.length, replayCursor + 1)));
    }
    return candles;
  }, [candles, replayActive, replayCursor]);

  const { htfLabel } = useMemo(() => getHtfConfig(interval), [interval]);

  // Live SMC Engine evaluation on visible candles (works identically in Live & Replay!)
  const analysis = useMemo(
    () => analyzeSMC(visibleCandles, htfCandles, htfLabel, fibLevel1, fibLevel2),
    [visibleCandles, htfCandles, htfLabel, fibLevel1, fibLevel2]
  );

  const latestPrice =
    visibleCandles.length > 0 ? visibleCandles[visibleCandles.length - 1].close : 0;

  const activePairInfo = useMemo(() => {
    const found =
      scannerItems.find((s) => s.symbol === symbol) ||
      DEFAULT_PAIRS.find((p) => p.symbol === symbol);
    if (found) return found;
    const base = symbol.replace(/USDT$/, '');
    return { symbol, base, name: `${base} / Tether` };
  }, [scannerItems, symbol]);

  // Auto Lot math derived from Account Size, Risk % and Entry(fib 1) vs Stop(range)
  const riskUsdt = useMemo(
    () => Number(((accountSize * riskPerTradePct) / 100).toFixed(2)),
    [accountSize, riskPerTradePct]
  );

  const effectiveStopPct = useMemo(() => {
    const parsed = parseFloat(customStopPct);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    return Math.max(0.15, analysis.stopPercent);
  }, [customStopPct, analysis.stopPercent]);

  const positionNotionalUsdt = effectiveStopPct > 0 ? riskUsdt / (effectiveStopPct / 100) : 0;
  const entryRefPrice = analysis.suggestedEntry > 0 ? analysis.suggestedEntry : latestPrice;
  const positionUnits = entryRefPrice > 0 ? positionNotionalUsdt / entryRefPrice : 0;

  // Toggle Flag
  const isCurrentFlagged = flaggedSymbols.includes(symbol);
  const toggleFlag = (sym: string) => {
    setFlaggedSymbols((prev) =>
      prev.includes(sym) ? prev.filter((s) => s !== sym) : [sym, ...prev]
    );
  };

  // Toggle Replay
  const handleToggleReplay = () => {
    if (replayActive || replayPickMode) {
      setReplayActive(false);
      setReplayPickMode(false);
      setReplayCursor(null);
      setReplayPlaying(false);
    } else {
      setReplayPickMode(true);
    }
  };

  const handleReplayPickIndex = (idx: number) => {
    setReplayPickMode(false);
    setReplayActive(true);
    setReplayCursor(idx);
    setReplayPlaying(false);
  };

  // Fullscreen toggle
  const handleFullscreen = () => {
    const el = workspaceRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Open Quick Journal modal prefilled with SMC Engine PRO data + live chart snapshot
  const openJournalModal = () => {
    const autoNote = `SMC Score ${analysis.score}/100${analysis.checklist.pocAligned ? ' + POC Bonus' : ''} | ${analysis.htfBadge} | Entrada: ${formatChartPrice(analysis.suggestedEntry)} | Stop: ${formatChartPrice(analysis.suggestedStop)} (${effectiveStopPct.toFixed(2)}%) | Alvo: ${formatChartPrice(analysis.suggestedTarget)} | Posição: ${positionUnits.toFixed(4)} ${activePairInfo.base} ($${positionNotionalUsdt.toFixed(0)} USDT) | Risco: $${riskUsdt} USDT`;
    setJournalNotes(autoNote);
    setJournalPnl(
      journalResult === 'Win'
        ? (riskUsdt * analysis.riskReward).toFixed(2)
        : journalResult === 'Loss'
          ? (-riskUsdt).toFixed(2)
          : '0'
    );
    const liveShot =
      chartRef.current?.captureSnapshot() ||
      renderSmcChartSnapshot({
        symbol,
        interval,
        candles: visibleCandles,
        analysis,
        palette: candlePalette,
      });
    setJournalSnapshot(liveShot);
    setJournalModalOpen(true);
  };

  const handleSaveToJournal = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = localStorage.getItem('tradeJournalRecords');
      const existing = saved ? JSON.parse(saved) : [];
      const now = Date.now();
      const localDateTime = getLocalIsoDateTime();

      const newRecord = {
        id: now.toString(),
        date: localDateTime,
        openedAt: now,
        pair: symbol,
        direction: analysis.direction === 'BUY' ? 'Long' : 'Short',
        strategy: 'SMC Engine PRO',
        timeframe: mapIntervalToJournalTf(interval),
        riskReward: `${analysis.riskReward.toFixed(1)}x1`,
        result: journalResult,
        pnl: journalResult === 'Open' ? 0 : parseFloat(journalPnl) || 0,
        entryPrice: analysis.suggestedEntry,
        stopPrice: analysis.suggestedStop,
        targetPrice: analysis.suggestedTarget,
        suggestedWinPnl: Number((riskUsdt * analysis.riskReward).toFixed(2)),
        suggestedLossPnl: Number((-riskUsdt).toFixed(2)),
        notes: journalNotes,
        chartImage: journalSnapshot || undefined,
      };

      const updated = [newRecord, ...existing].sort(
        (a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
      saveTradeJournalRecordsSafe(updated);
      window.dispatchEvent(new Event('tradeJournalUpdated'));
      setJournalModalOpen(false);
      setJournalSavedToast(true);
      window.setTimeout(() => setJournalSavedToast(false), 3500);
    } catch (err) {
      console.error('Failed to save journal entry:', err);
    }
  };

  // Filtered symbol dropdown list
  const filteredSymbolOptions = useMemo(() => {
    const q = symbolSearch.trim().toUpperCase();
    const list = scannerItems.length > 0 ? scannerItems : DEFAULT_PAIRS;
    if (!q) return list;
    return list.filter(
      (item) => item.symbol.includes(q) || item.name.toUpperCase().includes(q)
    );
  }, [scannerItems, symbolSearch]);

  // Sync live WebSocket status of the active chart symbol into scanner items
  const liveScannerItems = useMemo(() => {
    if (replayActive || candles.length < 25) return scannerItems;
    return scannerItems.map((item) =>
      item.symbol === symbol
        ? {
            ...item,
            price: latestPrice || item.price,
            direction: analysis.direction,
            score: analysis.score,
            pocAligned: analysis.checklist.pocAligned,
            inEntryZone: analysis.inEntryZone,
            stopPercent: analysis.stopPercent,
            riskReward: analysis.riskReward,
            suggestedEntry: analysis.suggestedEntry,
            suggestedStop: analysis.suggestedStop,
            suggestedTarget: analysis.suggestedTarget,
          }
        : item
    );
  }, [scannerItems, symbol, replayActive, candles.length, latestPrice, analysis]);

  // Automatically record Entry Zone alerted trades into Trade Journal (strict no-duplicate across timeframes & open trades)
  const autoLogEntryZoneTrades = useCallback(
    (zoneItems: ScannerItem[]): Set<string> => {
      const loggedSymbols = new Set<string>();
      if (!autoJournalEnabledRef.current || zoneItems.length === 0) return loggedSymbols;

      try {
        const now = Date.now();
        const savedRecordsRaw = localStorage.getItem('tradeJournalRecords');
        const existingRecords: any[] = savedRecordsRaw ? JSON.parse(savedRecordsRaw) : [];

        const savedKeysRaw = localStorage.getItem('smcAutoJournalKeys');
        const loggedKeys: Record<string, number> = savedKeysRaw ? JSON.parse(savedKeysRaw) : {};

        // Prune keys older than 24h
        for (const k of Object.keys(loggedKeys)) {
          if (now - loggedKeys[k] > 24 * 60 * 60 * 1000) {
            delete loggedKeys[k];
          }
        }

        // Strict guard 1: never log a pair if it ALREADY has an Open trade in the journal (any timeframe/direction)
        const openPairs = new Set<string>(
          existingRecords
            .filter((r) => r && r.result === 'Open' && r.pair)
            .map((r) => String(r.pair).toUpperCase())
        );

        // Strict guard 2: never duplicate an existing setup key across timeframes
        const existingAlertKeys = new Set<string>(
          existingRecords.map((r) => r?.autoAlertKey).filter(Boolean)
        );

        const newRecords: any[] = [];
        const localDateTime = getLocalIsoDateTime();
        const tfLabel = mapIntervalToJournalTf(interval);
        const cooldownMs = 2 * 60 * 60 * 1000; // Cross-timeframe cooldown for same pair + direction

        for (const item of zoneItems) {
          // Rule: only auto-log setups with 100/100 score + POC Aligned
          if (item.score < 100 || !item.pocAligned) {
            continue;
          }

          const pairUpper = item.symbol.toUpperCase();
          if (openPairs.has(pairUpper)) {
            continue;
          }

          const entry = item.suggestedEntry && item.suggestedEntry > 0 ? item.suggestedEntry : item.price;
          const stop = item.suggestedStop && item.suggestedStop > 0 ? item.suggestedStop : 0;
          const target = item.suggestedTarget && item.suggestedTarget > 0 ? item.suggestedTarget : 0;

          // Timeframe-agnostic keys so switching timeframes never duplicates the same pair/setup
          const setupKey = `${pairUpper}|${item.direction}|${formatChartPrice(entry)}|${formatChartPrice(stop)}`;
          const cooldownKey = `cd|${pairUpper}|${item.direction}`;

          if (
            existingAlertKeys.has(setupKey) ||
            loggedKeys[setupKey] ||
            (loggedKeys[cooldownKey] && now - loggedKeys[cooldownKey] < cooldownMs)
          ) {
            continue;
          }

          const stopPct = Math.max(0.15, item.stopPercent || 1);
          const rr = item.riskReward > 0 ? item.riskReward : 2;
          const notional = riskUsdt / (stopPct / 100);
          const units = entry > 0 ? notional / entry : 0;
          const suggestedWinPnl = Number((riskUsdt * rr).toFixed(2));
          const suggestedLossPnl = Number((-riskUsdt).toFixed(2));

          const noteParts = [
            `🎯 Alerta Auto (Zona de Entrada)`,
            `Score ${item.score}/100${item.pocAligned ? ' + POC' : ''}`,
            item.htfBadge,
            `Preço: ${formatChartPrice(item.price)}`,
            `Entrada: ${formatChartPrice(entry)}`,
            stop > 0 ? `Stop: ${formatChartPrice(stop)} (${stopPct.toFixed(2)}%)` : `Stop: ${stopPct.toFixed(2)}%`,
            target > 0 ? `Alvo: ${formatChartPrice(target)}` : null,
            units > 0 ? `Posição: ${units >= 1 ? units.toFixed(3) : units.toFixed(5)} ${item.base}` : null,
            `Risco: ${riskUsdt} ${accountCurrency}`,
          ].filter(Boolean);

          let chartImage: string | undefined;
          if (pairUpper === symbol.toUpperCase()) {
            chartImage =
              chartRef.current?.captureSnapshot() ||
              renderSmcChartSnapshot({
                symbol: pairUpper,
                interval,
                candles: visibleCandles,
                analysis,
                palette: candlePalette,
              }) ||
              undefined;
          } else {
            const cachedSnapData = scannerDataMapRef.current.get(pairUpper);
            if (cachedSnapData) {
              chartImage =
                renderSmcChartSnapshot({
                  symbol: pairUpper,
                  interval,
                  candles: cachedSnapData.candles,
                  analysis: cachedSnapData.analysis,
                  palette: candlePalette,
                }) || undefined;
            }
          }

          newRecords.push({
            id: `auto_${now}_${pairUpper}`,
            date: localDateTime,
            openedAt: now,
            pair: pairUpper,
            direction: item.direction === 'BUY' ? 'Long' : 'Short',
            strategy: 'SMC Engine PRO',
            timeframe: tfLabel,
            riskReward: `${rr.toFixed(1)}x1`,
            result: 'Open',
            pnl: 0,
            entryPrice: entry,
            stopPrice: stop,
            targetPrice: target,
            notes: noteParts.join(' | '),
            chartImage,
            autoLogged: true,
            autoAlertKey: setupKey,
            suggestedWinPnl,
            suggestedLossPnl,
          });

          openPairs.add(pairUpper);
          loggedKeys[setupKey] = now;
          loggedKeys[cooldownKey] = now;
          existingAlertKeys.add(setupKey);
          loggedSymbols.add(item.symbol);
        }

        if (newRecords.length > 0) {
          const updated = [...newRecords, ...existingRecords].sort(
            (a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()
          );
          saveTradeJournalRecordsSafe(updated);
          localStorage.setItem('smcAutoJournalKeys', JSON.stringify(loggedKeys));
          window.dispatchEvent(new Event('tradeJournalUpdated'));
        }
      } catch (err) {
        console.error('Auto journal logging error:', err);
      }

      return loggedSymbols;
    },
    [accountCurrency, analysis, candlePalette, interval, riskUsdt, symbol, visibleCandles]
  );

  // Trigger soft audio + toast alert + auto-journal log when coins touch the Entry Zone
  useEffect(() => {
    if (liveScannerItems.length === 0) return;

    const currentInZone = new Set<string>();
    const activeZoneItems: ScannerItem[] = [];
    let newlyTouched: ScannerItem | null = null;

    for (const item of liveScannerItems) {
      if (item.inEntryZone) {
        currentInZone.add(item.symbol);
        activeZoneItems.push(item);
        if (
          entryZoneSeededRef.current &&
          !prevInEntryZoneRef.current.has(item.symbol) &&
          !newlyTouched
        ) {
          newlyTouched = item;
        }
      }
    }

    const newlyLogged = autoLogEntryZoneTrades(activeZoneItems);

    prevInEntryZoneRef.current = currentInZone;
    if (!entryZoneSeededRef.current) {
      entryZoneSeededRef.current = true;
      if (newlyLogged.size > 0) {
        const firstLogged = activeZoneItems.find((i) => newlyLogged.has(i.symbol));
        if (firstLogged) {
          setEntryAlertToast({
            symbol: firstLogged.symbol,
            direction: firstLogged.direction,
            price: firstLogged.price,
            autoSaved: true,
          });
          if (entryToastTimerRef.current !== null) {
            window.clearTimeout(entryToastTimerRef.current);
          }
          entryToastTimerRef.current = window.setTimeout(() => {
            setEntryAlertToast(null);
          }, 6500);
        }
      }
      return;
    }

    if (newlyTouched) {
      if (entrySoundEnabledRef.current) {
        playEntryZoneChime(newlyTouched.direction);
      }
      setEntryAlertToast({
        symbol: newlyTouched.symbol,
        direction: newlyTouched.direction,
        price: newlyTouched.price,
        autoSaved: newlyLogged.has(newlyTouched.symbol),
      });
      if (entryToastTimerRef.current !== null) {
        window.clearTimeout(entryToastTimerRef.current);
      }
      entryToastTimerRef.current = window.setTimeout(() => {
        setEntryAlertToast(null);
      }, 6500);
    }
  }, [liveScannerItems, playEntryZoneChime, autoLogEntryZoneTrades]);

  useEffect(() => {
    return () => {
      if (entryToastTimerRef.current !== null) {
        window.clearTimeout(entryToastTimerRef.current);
      }
    };
  }, []);

  // Split scanner into Flagged and Scanned (with optional 100% and 🎯 Entry Zone filters)
  const { flaggedList, scannedList, count100, countInEntryZone } = useMemo(() => {
    const filtered = liveScannerItems.filter((item) => {
      if (item.score < scannerMinScore) return false;
      if (scannerOnlyEntryZone && !item.inEntryZone) return false;
      return true;
    });
    const flagged = filtered.filter((item) => flaggedSymbols.includes(item.symbol));
    const scanned = filtered.filter((item) => !flaggedSymbols.includes(item.symbol));
    const perfectCount = liveScannerItems.filter((item) => item.score >= 100).length;
    const entryCount = liveScannerItems.filter((item) => item.inEntryZone).length;
    return {
      flaggedList: flagged,
      scannedList: scanned,
      count100: perfectCount,
      countInEntryZone: entryCount,
    };
  }, [liveScannerItems, flaggedSymbols, scannerMinScore, scannerOnlyEntryZone]);

  // Circular score ring math
  const ringRadius = 15;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - analysis.score / 100);
  const scoreStrokeColor =
    analysis.score >= 75 ? '#10b981' : analysis.score >= 50 ? '#d4b35f' : '#64748b';

  return (
    <div
      ref={workspaceRef}
      className="flex-1 min-h-0 flex flex-col bg-bg text-text-main lg:overflow-hidden"
    >
      {/* TOP BAR — Single row matching the screenshot's exact layout */}
      <div className="shrink-0 px-4 py-2 border-b border-border bg-surface flex flex-wrap items-center justify-between gap-3">
        {/* Left Zone: Symbol Selector + Flag + Timeframes + Live Price */}
        <div className="flex items-center gap-3 flex-wrap">
          {/* Symbol Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setSymbolDropdownOpen((o) => !o)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-light border border-border hover:border-accent/60 text-xs transition-colors cursor-pointer"
            >
              <span className="font-bold text-white font-mono tracking-tight">{symbol}</span>
              <span className="text-text-dim hidden sm:inline">· {activePairInfo.name}</span>
              <ChevronDown className="w-3.5 h-3.5 text-text-dim" />
            </button>

            {symbolDropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setSymbolDropdownOpen(false)}
                />
                <div className="absolute left-0 top-full mt-1.5 w-72 bg-surface border border-border rounded-xl shadow-2xl z-40 overflow-hidden">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cleaned = symbolSearch.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
                      if (cleaned.length >= 2) {
                        setSymbol(cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`);
                        setSymbolDropdownOpen(false);
                        setSymbolSearch('');
                      }
                    }}
                    className="p-2 border-b border-border flex items-center gap-2"
                  >
                    <Search className="w-3.5 h-3.5 text-text-dim shrink-0" />
                    <input
                      type="text"
                      autoFocus
                      value={symbolSearch}
                      onChange={(e) => setSymbolSearch(e.target.value)}
                      placeholder="Buscar ou digitar par (ex: PEPE)..."
                      className="w-full bg-transparent text-xs text-white outline-none placeholder:text-text-dim"
                    />
                  </form>
                  <div className="max-h-64 overflow-y-auto divide-y divide-border/40">
                    {filteredSymbolOptions.map((item) => (
                      <button
                        key={item.symbol}
                        type="button"
                        onClick={() => {
                          setSymbol(item.symbol);
                          setSymbolDropdownOpen(false);
                          setSymbolSearch('');
                        }}
                        className={`w-full px-3 py-2 flex items-center justify-between text-xs hover:bg-surface-light transition-colors cursor-pointer ${
                          item.symbol === symbol ? 'bg-surface-light text-white' : 'text-text-main'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-bold">{item.symbol}</span>
                          <span className="text-text-dim text-[11px] truncate">{item.name}</span>
                        </div>
                        {'score' in item && (
                          <span className="font-mono text-[11px] font-semibold text-[#10b981] ml-2">
                            {(item as ScannerItem).score}
                          </span>
                        )}
                      </button>
                    ))}
                    {filteredSymbolOptions.length === 0 && (
                      <div className="p-3 text-xs text-text-dim text-center">
                        Pressione Enter para abrir{' '}
                        <span className="text-white font-mono">
                          {symbolSearch.trim().toUpperCase().endsWith('USDT')
                            ? symbolSearch.trim().toUpperCase()
                            : `${symbolSearch.trim().toUpperCase()}USDT`}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Flag current pair */}
          <button
            type="button"
            onClick={() => toggleFlag(symbol)}
            title={isCurrentFlagged ? 'Remover dos marcados' : 'Marcar no Scanner'}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              isCurrentFlagged
                ? 'bg-[#d4b35f]/15 border-[#d4b35f]/50 text-[#d4b35f]'
                : 'bg-surface-light border-border text-text-dim hover:text-white'
            }`}
          >
            <Flag className="w-3.5 h-3.5" />
          </button>

          {/* Timeframe Selector */}
          <div className="flex items-center gap-0.5 bg-bg border border-border rounded-lg p-0.5">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setIntervalTf(tf)}
                className={`px-2.5 py-1 rounded-md text-xs font-mono font-medium transition-colors cursor-pointer ${
                  interval === tf
                    ? 'bg-white text-[#0a0b0e] font-bold'
                    : 'text-text-dim hover:text-white'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {/* Live Price Readout */}
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums pl-1">
            {replayActive ? (
              <span className="text-[#d4b35f] font-semibold">Replay</span>
            ) : (
              <span className="flex items-center gap-1.5 text-[#10b981] font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                Live
              </span>
            )}
            <span className="text-white font-bold">
              {latestPrice > 0 ? formatChartPrice(latestPrice) : '--'}
            </span>
          </div>
        </div>

        {/* Right Zone: Screenshot + Journal + Replay + Settings + Fullscreen */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => chartRef.current?.exportPng()}
            title="Salvar imagem do gráfico (PNG)"
            className="p-2 rounded-lg bg-surface-light border border-border text-text-dim hover:text-white transition-colors cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={openJournalModal}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-light border border-border hover:border-accent/60 text-xs font-medium text-text-main hover:text-white transition-colors cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-text-dim" />
            <span>Journal</span>
          </button>

          <button
            type="button"
            onClick={handleToggleReplay}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
              replayActive || replayPickMode
                ? 'bg-[#d4b35f] text-[#0a0b0e] border-[#d4b35f] font-bold'
                : 'bg-surface-light border-border text-text-main hover:text-white hover:border-accent/60'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{replayActive ? 'Sair Replay' : 'Replay'}</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setSettingsOpen((o) => !o)}
              title="Configurações do Engine SMC"
              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                settingsOpen
                  ? 'bg-accent/20 border-accent text-accent'
                  : 'bg-surface-light border-border text-text-dim hover:text-white'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
            </button>

            {settingsOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setSettingsOpen(false)} />
                <div className="absolute right-0 top-full mt-1.5 w-72 bg-surface border border-border rounded-xl shadow-2xl p-3.5 z-40 space-y-3">
                  <div className="text-xs font-bold text-white">Camadas SMC Engine</div>
                  <div className="space-y-2 text-xs">
                    {(
                      [
                        ['swings', 'Swings (Topos / Fundos)'],
                        ['structure', 'Estrutura (BOS & LQ)'],
                        ['fvg', 'Imbalance / FVG'],
                        ['entryZone', `Níveis Fibonacci (${fibLevel1} – ${fibLevel2})`],
                        ['volumeProfile', 'Volume Profile + POC'],
                        ['rsiDivergence', 'RSI Divergente (14)'],
                        ['tradePlan', 'Linhas Entry / Stop / Target'],
                      ] as Array<[keyof SmcVisibility, string]>
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className="flex items-center justify-between cursor-pointer text-text-main hover:text-white"
                      >
                        <span>{label}</span>
                        <input
                          type="checkbox"
                          checked={smcVisibility[key]}
                          onChange={() =>
                            setSmcVisibility((prev) => ({ ...prev, [key]: !prev[key] }))
                          }
                          className="accent-[#d4b35f] cursor-pointer"
                        />
                      </label>
                    ))}
                  </div>

                  {/* Customizable Fibonacci Entry Levels (Image 6) */}
                  <div className="pt-2.5 border-t border-border space-y-2">
                    <div className="text-[11px] font-semibold text-white">Níveis de Entrada Fibonacci</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-text-dim block mb-1">Fib 1 (Entrada)</label>
                        <input
                          type="number"
                          min={0.1}
                          max={0.95}
                          step={0.01}
                          value={fibLevel1}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (Number.isFinite(v)) setFibLevel1(Math.max(0.1, Math.min(0.95, v)));
                          }}
                          className="w-full bg-bg border border-border rounded-md px-2 py-1 font-mono text-xs text-[#e5c87b] outline-none focus:border-[#d4b35f]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-text-dim block mb-1">Fib 2 (Zona)</label>
                        <input
                          type="number"
                          min={0.1}
                          max={0.95}
                          step={0.01}
                          value={fibLevel2}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (Number.isFinite(v)) setFibLevel2(Math.max(0.1, Math.min(0.95, v)));
                          }}
                          className="w-full bg-bg border border-border rounded-md px-2 py-1 font-mono text-xs text-[#e5c87b] outline-none focus:border-[#d4b35f]"
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {[
                        { label: '0.67 / 0.75', a: 0.67, b: 0.75 },
                        { label: '0.618 / 0.786', a: 0.618, b: 0.786 },
                        { label: '0.50 / 0.705', a: 0.5, b: 0.705 },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setFibLevel1(preset.a);
                            setFibLevel2(preset.b);
                          }}
                          className={`flex-1 py-1 text-[10px] font-mono rounded border transition-colors cursor-pointer ${
                            fibLevel1 === preset.a && fibLevel2 === preset.b
                              ? 'bg-[#d4b35f]/20 border-[#d4b35f] text-[#e5c87b]'
                              : 'bg-bg border-border text-text-dim hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-border">
                    <div className="text-[11px] text-text-dim mb-1.5">Estilo dos Candles</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCandlePalette('gold')}
                        className={`py-1.5 text-[11px] rounded-md border font-medium cursor-pointer ${
                          candlePalette === 'gold'
                            ? 'bg-[#d4b35f]/20 border-[#d4b35f] text-[#d4b35f]'
                            : 'bg-bg border-border text-text-dim'
                        }`}
                      >
                        Gold & Slate
                      </button>
                      <button
                        type="button"
                        onClick={() => setCandlePalette('classic')}
                        className={`py-1.5 text-[11px] rounded-md border font-medium cursor-pointer ${
                          candlePalette === 'classic'
                            ? 'bg-[#10b981]/20 border-[#10b981] text-[#10b981]'
                            : 'bg-bg border-border text-text-dim'
                        }`}
                      >
                        Verde & Vermelho
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleFullscreen}
            title="Tela cheia"
            className="p-2 rounded-lg bg-surface-light border border-border text-text-dim hover:text-white transition-colors cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Toast confirmation when saved to Trade Journal */}
      {journalSavedToast && (
        <div className="fixed bottom-5 right-5 z-50 bg-surface border border-[#10b981]/60 text-white px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-3 text-xs">
          <Check className="w-4 h-4 text-[#10b981]" />
          <span>Setup registrado no Diário de Trade (SMC Engine PRO).</span>
          {onNavigateToJournal && (
            <button
              type="button"
              onClick={onNavigateToJournal}
              className="text-[#10b981] font-semibold hover:underline flex items-center gap-0.5 cursor-pointer"
            >
              Ver Diário <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Entry Zone Touch Alert Toast */}
      {entryAlertToast && (
        <div
          className={`fixed ${journalSavedToast ? 'bottom-16' : 'bottom-5'} right-5 z-50 bg-surface border border-[#d4b35f]/70 text-white px-3.5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2.5 text-xs`}
        >
          <span className="text-sm leading-none">🎯</span>
          <div className="flex items-center gap-1.5 font-mono">
            <strong className="text-[#e5c87b]">{entryAlertToast.symbol.replace('USDT', '')}</strong>
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                entryAlertToast.direction === 'BUY'
                  ? 'bg-[#10b981]/20 text-[#10b981]'
                  : 'bg-[#ef4444]/20 text-[#ef4444]'
              }`}
            >
              {entryAlertToast.direction}
            </span>
            <span className="font-sans text-text-main">
              tocou na Zona de Entrada
              {entryAlertToast.autoSaved && (
                <span className="text-[#10b981] font-medium"> · Salvo no Diário</span>
              )}
            </span>
          </div>
          {entryAlertToast.symbol !== symbol && (
            <button
              type="button"
              onClick={() => {
                setSymbol(entryAlertToast.symbol);
                setEntryAlertToast(null);
              }}
              className="text-[#d4b35f] font-semibold hover:underline cursor-pointer ml-1"
            >
              Abrir
            </button>
          )}
          {entryAlertToast.autoSaved && onNavigateToJournal && (
            <button
              type="button"
              onClick={() => {
                setEntryAlertToast(null);
                onNavigateToJournal();
              }}
              className="text-[#10b981] font-semibold hover:underline cursor-pointer ml-1"
            >
              Diário
            </button>
          )}
          <button
            type="button"
            onClick={() => setEntryAlertToast(null)}
            className="text-text-dim hover:text-white cursor-pointer"
            title="Fechar alerta"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MAIN WORKSPACE: Chart (left/center) + 3-Card Right Sidebar (-30% width -> 220px) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:items-stretch gap-2.5 p-2.5 lg:overflow-hidden">
        {/* LEFT: Interactive Chart Column */}
        <div className="flex-1 flex flex-col gap-2 min-w-0 min-h-[540px] lg:min-h-0 lg:h-full">
          {/* Replay Playback Bar (only visible when Replay is active) */}
          {replayActive && replayCursor !== null && (
            <div className="bg-surface border border-[#d4b35f]/40 rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReplayPlaying((p) => !p)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#d4b35f] text-[#0a0b0e] font-bold hover:opacity-90 cursor-pointer"
                >
                  {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{replayPlaying ? 'Pausar' : 'Reproduzir'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayCursor((c) =>
                      c === null ? null : Math.min(candles.length - 1, c + 1)
                    );
                  }}
                  disabled={replayCursor >= candles.length - 1}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-surface-light border border-border text-text-main hover:text-white disabled:opacity-40 cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  <span>+1 Candle</span>
                </button>
                <div className="flex items-center gap-1 ml-1">
                  {[0.5, 1, 2, 4].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setReplaySpeed(spd)}
                      className={`px-2 py-0.5 rounded font-mono text-[11px] cursor-pointer ${
                        replaySpeed === spd
                          ? 'bg-white text-[#0a0b0e] font-bold'
                          : 'bg-surface-light text-text-dim hover:text-white'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-3 font-mono text-[11px] text-text-dim tabular-nums">
                <span>
                  Candle <strong className="text-white">{replayCursor + 1}</strong> / {candles.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayPickMode(true);
                  }}
                  className="text-[#d4b35f] hover:underline cursor-pointer"
                >
                  Cortar outro ponto
                </button>
                <button
                  type="button"
                  onClick={handleToggleReplay}
                  className="text-text-dim hover:text-white cursor-pointer"
                  title="Voltar ao Ao Vivo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {chartError ? (
            <div className="flex-1 bg-surface border border-border rounded-xl flex flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm text-[#ef4444] font-medium">{chartError}</p>
              <button
                type="button"
                onClick={() => fetchCandles(symbol, interval, false)}
                className="px-4 py-2 rounded-lg bg-surface-light border border-border text-xs text-white hover:border-accent cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : (
            <TradingChartCanvas
              ref={chartRef}
              symbol={symbol}
              interval={interval}
              candles={visibleCandles}
              analysis={analysis}
              smcVisibility={smcVisibility}
              candlePalette={candlePalette}
              replayPickMode={replayPickMode}
              onReplayPickIndex={handleReplayPickIndex}
              loading={chartLoading}
            />
          )}
        </div>

        {/* RIGHT SIDEBAR — 3 Stacked Panels (-30% width: 220px) */}
        <aside className="w-full lg:w-[220px] shrink-0 flex flex-col gap-2 lg:h-full lg:min-h-0">
          {/* PANEL 1: SMC ENGINE SETUP SCORE (Compact) */}
          <div className="bg-surface border border-border rounded-xl p-2 flex flex-col gap-1.5 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold tracking-wider text-text-dim uppercase truncate">
                SMC Engine Setup
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen((o) => !o)}
                className="text-text-dim hover:text-white transition-colors cursor-pointer shrink-0"
                title="Configurar camadas"
              >
                <Settings className="w-3 h-3" />
              </button>
            </div>

            {/* Compact Circular Score + Direction + HTF */}
            <div className="flex items-center gap-2.5">
              <div className="relative w-9 h-9 shrink-0 flex items-center justify-center">
                <svg className="w-9 h-9 -rotate-90" viewBox="0 0 36 36">
                  <circle
                    cx="18"
                    cy="18"
                    r={ringRadius}
                    fill="none"
                    stroke="#22252d"
                    strokeWidth="3"
                  />
                  <circle
                    cx="18"
                    cy="18"
                    r={ringRadius}
                    fill="none"
                    stroke={scoreStrokeColor}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray={ringCirc}
                    strokeDashoffset={ringOffset}
                  />
                </svg>
                <span className="absolute text-[11px] font-bold font-mono tabular-nums text-white">
                  {analysis.score}
                </span>
              </div>

              <div className="flex flex-col gap-0.5 min-w-0">
                <div className="flex items-center gap-1 font-mono tabular-nums leading-none">
                  <span className="text-sm font-bold text-white">{analysis.score}</span>
                  <span className="text-[10px] text-text-dim">/100</span>
                  {analysis.checklist.pocAligned && (
                    <Star className="w-3 h-3 text-[#d4b35f] fill-[#d4b35f]" />
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-[9.5px] font-bold tracking-wide truncate">
                  <span
                    className={
                      analysis.direction === 'BUY' ? 'text-[#10b981]' : 'text-[#ef4444]'
                    }
                  >
                    {analysis.direction}
                  </span>
                  <span className="text-text-dim">·</span>
                  <span className="text-text-dim font-mono truncate">{analysis.htfBadge}</span>
                </div>
              </div>
            </div>

            {/* Compact 5-Row Checklist */}
            <div className="space-y-1">
              <ChecklistRow
                active={analysis.checklist.htfAlignment}
                label="HTF Align"
                sublabel={analysis.checklist.htfDetail}
                points="+25"
              />
              <ChecklistRow
                active={analysis.checklist.breakOfStructure}
                label="Break of Struct."
                points="+25"
              />
              <ChecklistRow
                active={analysis.checklist.liquiditySweep}
                label="Liquidity Sweep"
                points="+25"
              />
              <ChecklistRow
                active={analysis.checklist.imbalance}
                label="Imbalance"
                points="+25"
              />
              <div
                className={`flex items-center justify-between px-2 py-0.5 rounded-md border text-[10.5px] ${
                  analysis.checklist.pocAligned
                    ? 'bg-[#d4b35f]/10 border-[#d4b35f]/35 text-white'
                    : 'bg-bg/60 border-border/60 text-text-dim'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Star
                    className={`w-3 h-3 shrink-0 ${
                      analysis.checklist.pocAligned
                        ? 'text-[#d4b35f] fill-[#d4b35f]'
                        : 'text-text-dim/40'
                    }`}
                  />
                  <span className="font-medium truncate">POC Aligned</span>
                </div>
                <span
                  className={`text-[9px] font-mono font-bold px-1 py-0.5 rounded shrink-0 ${
                    analysis.checklist.pocAligned
                      ? 'bg-[#d4b35f]/20 text-[#d4b35f]'
                      : 'text-text-dim/50'
                  }`}
                >
                  BONUS
                </span>
              </div>
            </div>
          </div>

          {/* PANEL 2: LIVE SMC SCANNER (Expanded to fill available height) */}
          <div className="bg-surface border border-border rounded-xl p-2 flex flex-col flex-1 min-h-0">
            <div className="flex items-center justify-between mb-1.5 shrink-0">
              <div className="flex items-center gap-1 min-w-0">
                <span className="text-[10px] font-bold tracking-wider text-text-dim uppercase truncate">
                  Scanner
                </span>
                <span className="text-[10px] font-mono text-text-dim">{interval}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setScannerOnlyEntryZone((v) => !v)}
                  className={`text-[9.5px] font-mono font-semibold px-1 py-0.5 rounded border transition-colors cursor-pointer flex items-center gap-0.5 ${
                    scannerOnlyEntryZone
                      ? 'bg-[#d4b35f]/20 border-[#d4b35f]/60 text-[#e5c87b]'
                      : 'bg-bg border-border text-text-dim hover:text-white'
                  }`}
                  title="Filtrar apenas moedas tocando na Zona de Entrada (🎯)"
                >
                  <span className="leading-none">🎯</span>
                  {countInEntryZone > 0 && <span>{countInEntryZone}</span>}
                </button>
                <button
                  type="button"
                  onClick={() => setScannerMinScore((s) => (s === 0 ? 100 : 0))}
                  className={`text-[9.5px] font-mono font-semibold px-1 py-0.5 rounded border transition-colors cursor-pointer ${
                    scannerMinScore === 100
                      ? 'bg-[#10b981]/15 border-[#10b981]/40 text-[#10b981]'
                      : 'bg-bg border-border text-text-dim hover:text-white'
                  }`}
                  title="Filtrar apenas setups 100%"
                >
                  100%
                </button>
                <button
                  type="button"
                  onClick={() => setAutoJournalEnabled((v) => !v)}
                  title={
                    autoJournalEnabled
                      ? 'Registro automático no Diário (Zona de Entrada · 100 + POC Aligned): ON'
                      : 'Registro automático no Diário (Zona de Entrada · 100 + POC Aligned): OFF'
                  }
                  className={`p-0.5 rounded transition-colors cursor-pointer ${
                    autoJournalEnabled
                      ? 'text-[#10b981] hover:text-[#34d399]'
                      : 'text-text-dim/50 hover:text-white'
                  }`}
                >
                  <BookOpen className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={handleToggleEntrySound}
                  title={
                    entrySoundEnabled
                      ? 'Alerta sonoro de Zona de Entrada: ON (clique para desativar)'
                      : 'Alerta sonoro de Zona de Entrada: OFF (clique para ativar)'
                  }
                  className={`p-0.5 rounded transition-colors cursor-pointer ${
                    entrySoundEnabled
                      ? 'text-[#d4b35f] hover:text-[#e5c87b]'
                      : 'text-text-dim/50 hover:text-white'
                  }`}
                >
                  {entrySoundEnabled ? (
                    <Volume2 className="w-3 h-3" />
                  ) : (
                    <VolumeX className="w-3 h-3" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => fetchScanner(interval, false)}
                  disabled={scannerLoading}
                  title="Atualizar Scanner"
                  className="text-text-dim hover:text-white transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${scannerLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* Scanner List */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
              {scannerLoading && scannerItems.length === 0 ? (
                <div className="space-y-1 py-1">
                  {Array.from({ length: 12 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-4 rounded bg-surface-light/60 animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                <>
                  {/* FLAGGED Section */}
                  {flaggedList.length > 0 && (
                    <div>
                      <div className="text-[9px] font-mono uppercase tracking-wider text-text-dim mb-0.5">
                        Flagged · {flaggedList.length}
                      </div>
                      <div className="space-y-0">
                        {flaggedList.map((item) => (
                          <ScannerRow
                            key={item.symbol}
                            item={item}
                            active={item.symbol === symbol}
                            flagged
                            onSelect={() => setSymbol(item.symbol)}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* SCANNED Section */}
                  <div>
                    <div className="text-[9px] font-mono uppercase tracking-wider text-text-dim mb-0.5">
                      Scanned · {scannedList.length}
                    </div>
                    <div className="space-y-0">
                      {scannedList.map((item) => (
                        <ScannerRow
                          key={item.symbol}
                          item={item}
                          active={item.symbol === symbol}
                          flagged={false}
                          onSelect={() => setSymbol(item.symbol)}
                        />
                      ))}
                    </div>
                    {scannedList.length === 0 && flaggedList.length === 0 && (
                      <div className="py-4 text-center text-[11px] text-text-dim">
                        {scannerOnlyEntryZone
                          ? 'Nenhuma moeda na Zona de Entrada agora.'
                          : `Nenhum ativo com score ${scannerMinScore}%.`}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Scanner Footer */}
            <div className="pt-1.5 mt-1.5 border-t border-border/60 flex items-center justify-between text-[9.5px] font-mono text-text-dim shrink-0">
              <span>
                {liveScannerItems.length} pares · 🎯 {countInEntryZone} · 100%: {count100}
              </span>
              <span className="text-[#10b981]">live</span>
            </div>
          </div>

          {/* PANEL 3: AUTO LOT / RISK CALCULATOR (Compact) */}
          <div className="relative bg-surface border border-border rounded-xl p-2 flex flex-col gap-1.5 shrink-0">
            {/* Account & Trade Idea Popover */}
            {lotSettingsOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setLotSettingsOpen(false)} />
                <div className="absolute right-0 bottom-full mb-2 w-[260px] bg-surface border border-border rounded-xl shadow-2xl p-3.5 z-40 space-y-3 text-xs">
                  <div className="text-[10px] font-bold tracking-wider uppercase text-text-dim">
                    Account
                  </div>
                  <div>
                    <label className="text-[11px] text-text-dim block mb-1">Account size</label>
                    <input
                      type="number"
                      min={10}
                      step="100"
                      value={accountSize}
                      onChange={(e) => setAccountSize(Math.max(10, Number(e.target.value) || 10))}
                      className="w-full bg-bg border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-accent"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-text-dim block mb-1">Currency</label>
                      <select
                        value={accountCurrency}
                        onChange={(e) =>
                          setAccountCurrency(e.target.value as 'USDT' | 'USD' | 'BRL')
                        }
                        className="w-full bg-bg border border-border rounded-lg px-2 py-1.5 font-mono text-xs text-white outline-none focus:border-accent cursor-pointer"
                      >
                        <option value="USDT">USDT</option>
                        <option value="USD">USD</option>
                        <option value="BRL">BRL</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] text-text-dim block mb-1">Risk per trade %</label>
                      <input
                        type="number"
                        min={0.1}
                        max={25}
                        step={0.25}
                        value={riskPerTradePct}
                        onChange={(e) =>
                          setRiskPerTradePct(Math.max(0.1, Number(e.target.value) || 0.1))
                        }
                        className="w-full bg-bg border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-accent"
                      />
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-border space-y-1.5">
                    <div className="text-[10px] font-bold tracking-wider uppercase text-text-dim">
                      Trade Idea
                    </div>
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-text-dim">Entry (fib 1 · {fibLevel1})</span>
                      <span className="text-white font-semibold">
                        {formatChartPrice(analysis.suggestedEntry)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-text-dim">Stop (range)</span>
                      <span className="text-white font-semibold">
                        {formatChartPrice(analysis.suggestedStop)}
                      </span>
                    </div>
                    <div className="pt-1">
                      <label className="text-[10px] text-text-dim block mb-1">
                        Ajuste manual de Stop % (opcional)
                      </label>
                      <input
                        type="number"
                        min={0.05}
                        step="0.1"
                        placeholder={analysis.stopPercent.toFixed(2)}
                        value={customStopPct}
                        onChange={(e) => setCustomStopPct(e.target.value)}
                        className="w-full bg-bg border border-border rounded-lg px-2.5 py-1 font-mono text-xs text-white outline-none focus:border-accent"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold tracking-wider text-text-dim uppercase">
                Auto Lot
              </span>
              <div className="flex items-center gap-1.5">
                <span
                  className={`text-[9.5px] font-bold font-mono px-1.5 py-0.5 rounded ${
                    analysis.direction === 'BUY'
                      ? 'bg-[#10b981]/15 text-[#10b981]'
                      : 'bg-[#ef4444]/15 text-[#ef4444]'
                  }`}
                >
                  {analysis.direction}
                </span>
                <button
                  type="button"
                  onClick={() => setLotSettingsOpen((o) => !o)}
                  className={`p-0.5 rounded-full transition-colors cursor-pointer ${
                    lotSettingsOpen
                      ? 'bg-white text-[#0a0b0e]'
                      : 'text-text-dim hover:text-white'
                  }`}
                  title="Configurar conta, moeda e risco %"
                >
                  <Settings className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="flex items-baseline justify-between gap-1.5 font-mono tabular-nums">
              <div className="flex items-baseline gap-1 min-w-0">
                <span className="text-sm font-bold text-white truncate">
                  {positionUnits >= 100
                    ? positionUnits.toFixed(1)
                    : positionUnits >= 1
                      ? positionUnits.toFixed(3)
                      : positionUnits.toFixed(5)}
                </span>
                <span className="text-[10px] text-text-dim uppercase shrink-0">
                  {activePairInfo.base}
                </span>
              </div>
              <span className="text-[10px] text-text-dim shrink-0">
                {positionNotionalUsdt.toLocaleString(undefined, { maximumFractionDigits: 0 })}{' '}
                {accountCurrency}
              </span>
            </div>

            {/* Compact STOP + RISK strip */}
            <div className="grid grid-cols-2 gap-1.5">
              <div className="bg-bg border border-border/70 rounded-md px-2 py-1 flex items-center justify-between gap-1">
                <span className="text-[8.5px] font-mono uppercase text-text-dim">Stop</span>
                <span className="text-[10.5px] font-mono font-bold text-white tabular-nums">
                  {effectiveStopPct.toFixed(2)}%
                </span>
              </div>
              <div className="bg-bg border border-border/70 rounded-md px-2 py-1 flex items-center justify-between gap-1">
                <span className="text-[8.5px] font-mono uppercase text-text-dim">Risk</span>
                <span className="text-[10.5px] font-mono font-bold text-white tabular-nums truncate">
                  {riskUsdt} {accountCurrency}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={openJournalModal}
              className="w-full py-1.5 px-2 rounded-md bg-surface-light hover:bg-border border border-border text-[10.5px] font-semibold text-white transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <BookOpen className="w-3 h-3 text-[#d4b35f] shrink-0" />
              <span className="truncate">Enviar p/ Diário</span>
            </button>
          </div>
        </aside>
      </div>

      {/* QUICK SEND TO TRADE JOURNAL MODAL */}
      {journalModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface border border-border rounded-xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Registrar no Diário de Trade</h3>
                <p className="text-[11px] text-text-dim font-mono">
                  {symbol} · {analysis.direction === 'BUY' ? 'Long' : 'Short'} · {interval} · SMC Engine PRO
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJournalModalOpen(false)}
                className="p-1 text-text-dim hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveToJournal} className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums bg-bg border border-border rounded-lg p-2.5">
                <div>
                  <div className="text-[10px] text-text-dim">Entrada</div>
                  <div className="text-[#d4b35f] font-bold">
                    {formatChartPrice(analysis.suggestedEntry)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-text-dim">Stop</div>
                  <div className="text-[#ef4444] font-bold">
                    {formatChartPrice(analysis.suggestedStop)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-text-dim">Alvo ({analysis.riskReward}R)</div>
                  <div className="text-[#10b981] font-bold">
                    {formatChartPrice(analysis.suggestedTarget)}
                  </div>
                </div>
              </div>

              {journalSnapshot && (
                <div className="relative rounded-lg overflow-hidden border border-border bg-bg">
                  <img
                    src={journalSnapshot}
                    alt={`Captura do gráfico ${symbol}`}
                    className="w-full h-36 object-cover block"
                  />
                  <button
                    type="button"
                    onClick={() => setJournalSnapshot(null)}
                    title="Remover imagem"
                    className="absolute top-1.5 right-1.5 p-1 rounded bg-black/70 text-text-dim hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-text-dim block mb-1">Resultado</label>
                  <select
                    value={journalResult}
                    onChange={(e) => {
                      const val = e.target.value as 'Win' | 'Loss' | 'Breakeven' | 'Open';
                      setJournalResult(val);
                      if (val === 'Win') setJournalPnl((riskUsdt * analysis.riskReward).toFixed(2));
                      else if (val === 'Loss') setJournalPnl((-riskUsdt).toFixed(2));
                      else setJournalPnl('0');
                    }}
                    className="w-full bg-bg border border-border rounded-lg px-2.5 py-2 text-white outline-none focus:border-accent"
                  >
                    <option value="Open">Em Aberto (Monitor TP/SL)</option>
                    <option value="Win">Win</option>
                    <option value="Loss">Loss</option>
                    <option value="Breakeven">Breakeven</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-text-dim block mb-1">PNL Estimado (USDT)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={journalPnl}
                    onChange={(e) => setJournalPnl(e.target.value)}
                    className="w-full bg-bg border border-border rounded-lg px-2.5 py-2 font-mono text-white outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] text-text-dim block mb-1">Observações do Setup</label>
                <textarea
                  rows={3}
                  value={journalNotes}
                  onChange={(e) => setJournalNotes(e.target.value)}
                  className="w-full bg-bg border border-border rounded-lg px-2.5 py-2 text-text-main outline-none focus:border-accent resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setJournalModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-surface-light border border-border text-text-dim hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#10b981] text-[#050505] font-bold hover:opacity-90 cursor-pointer"
                >
                  Salvar no Diário
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

interface ChecklistRowProps {
  active: boolean;
  label: string;
  sublabel?: string;
  points: string;
}

const ChecklistRow: React.FC<ChecklistRowProps> = ({ active, label, sublabel, points }) => (
  <div
    title={sublabel ? `${label} (${sublabel})` : label}
    className={`flex items-center justify-between px-2 py-0.5 rounded-md border text-[10.5px] ${
      active
        ? 'bg-bg border-border/90 text-text-main'
        : 'bg-bg/50 border-border/40 text-text-dim/60'
    }`}
  >
    <div className="flex items-center gap-1.5 min-w-0">
      <div
        className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 ${
          active ? 'bg-[#10b981]/20 text-[#10b981]' : 'bg-surface-light text-text-dim/40'
        }`}
      >
        <Check className="w-2.5 h-2.5" />
      </div>
      <div className="flex items-center gap-1 min-w-0">
        <span className="font-medium leading-tight truncate">{label}</span>
        {sublabel && (
          <span className="text-[9px] text-text-dim leading-tight truncate shrink-0">
            · {sublabel}
          </span>
        )}
      </div>
    </div>
    <span
      className={`font-mono text-[10px] font-semibold tabular-nums ml-1.5 shrink-0 ${
        active ? 'text-[#10b981]' : 'text-text-dim/40'
      }`}
    >
      {active ? points : '0'}
    </span>
  </div>
);

interface ScannerRowProps {
  item: ScannerItem;
  active: boolean;
  flagged: boolean;
  onSelect: () => void;
}

const ScannerRow: React.FC<ScannerRowProps> = ({ item, active, flagged, onSelect }) => (
  <button
    type="button"
    onClick={onSelect}
    title={
      item.inEntryZone
        ? `${item.symbol}: Preço tocando na Zona de Entrada (${item.direction})`
        : item.symbol
    }
    className={`w-full px-1.5 py-[1px] rounded flex items-center justify-between text-[10px] leading-[15px] transition-colors cursor-pointer ${
      active
        ? 'bg-surface-light text-white ring-1 ring-border'
        : item.inEntryZone
          ? 'bg-[#d4b35f]/12 hover:bg-[#d4b35f]/20 text-white ring-1 ring-[#d4b35f]/35'
          : 'hover:bg-surface-light/60 text-text-main'
    }`}
  >
    <div className="flex items-center gap-1 min-w-0">
      {flagged && <Flag className="w-2.5 h-2.5 text-[#d4b35f] shrink-0" />}
      {item.inEntryZone && (
        <span className="text-[10px] leading-none shrink-0" aria-label="Na zona de entrada">
          🎯
        </span>
      )}
      <span className="font-mono font-bold text-[10px] tracking-tight truncate">
        {item.symbol.replace('USDT', '')}
      </span>
      <span
        className={`text-[8.5px] font-bold font-mono px-1 py-px rounded shrink-0 ${
          item.direction === 'BUY'
            ? 'bg-[#10b981]/15 text-[#10b981]'
            : 'bg-[#ef4444]/15 text-[#ef4444]'
        }`}
      >
        {item.direction}
      </span>
    </div>

    <div className="flex items-center gap-1 shrink-0 font-mono tabular-nums">
      {item.pocAligned ? (
        <Star className="w-2.5 h-2.5 text-[#d4b35f] fill-[#d4b35f]" />
      ) : (
        <span className="w-2.5 text-center text-text-dim/30">·</span>
      )}
      <span
        className={`text-[10px] font-bold w-6 text-right px-0.5 rounded ${
          item.score === 100
            ? 'bg-[#10b981]/15 text-[#10b981]'
            : item.score >= 75
              ? 'bg-[#d4b35f]/15 text-[#d4b35f]'
              : 'text-text-dim'
        }`}
      >
        {item.score}
      </span>
    </div>
  </button>
);

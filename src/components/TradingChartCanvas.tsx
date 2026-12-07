import React, {
  useRef,
  useEffect,
  useState,
  useCallback,
  forwardRef,
  useImperativeHandle,
} from 'react';
import {
  MousePointer2,
  TrendingUp,
  Minus,
  MoveUpRight,
  Square,
  SlidersHorizontal,
  Pencil,
  Type,
  Ruler,
  Magnet,
  Undo2,
  Redo2,
  Trash2,
  Maximize2,
} from 'lucide-react';
import type { Candle, SmcAnalysis } from '../utils/smcEngine';
import { compressCanvasSnapshot } from '../utils/chartSnapshot';

export type DrawingTool =
  | 'select'
  | 'measure'
  | 'longPos'
  | 'shortPos'
  | 'trendline'
  | 'hline'
  | 'ray'
  | 'rect'
  | 'fib'
  | 'brush'
  | 'text';

export interface ChartPoint {
  index: number; // Continuous bar index (can be beyond last candle)
  price: number;
}

export interface ChartDrawing {
  id: string;
  type: Exclude<DrawingTool, 'select' | 'measure'>;
  points: ChartPoint[];
  text?: string;
  color: string;
}

export interface SmcVisibility {
  swings: boolean;
  structure: boolean; // BOS & LQ
  fvg: boolean;
  entryZone: boolean;
  volumeProfile: boolean;
  tradePlan: boolean;
  rsiDivergence: boolean;
}

export interface TradingChartHandle {
  exportPng: () => void;
  resetView: () => void;
  captureSnapshot: () => string | null;
}

interface TradingChartCanvasProps {
  symbol: string;
  interval: string;
  candles: Candle[];
  analysis: SmcAnalysis;
  smcVisibility: SmcVisibility;
  candlePalette: 'gold' | 'classic';
  replayPickMode: boolean;
  onReplayPickIndex: (index: number) => void;
  loading: boolean;
}

const PRICE_AXIS_WIDTH = 76;
const TIME_AXIS_HEIGHT = 28;
const RSI_PANE_HEIGHT = 132;
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.67, 0.75, 1];

export function formatChartPrice(price: number): string {
  if (!Number.isFinite(price)) return '0.00';
  const abs = Math.abs(price);
  if (abs >= 1000) return price.toFixed(2);
  if (abs >= 10) return price.toFixed(3);
  if (abs >= 1) return price.toFixed(4);
  if (abs >= 0.01) return price.toFixed(5);
  return price.toFixed(6);
}

const CHART_UTC_OFFSET_SEC = -3 * 3600; // UTC-3 (Horário de Brasília)

function formatAxisTime(unixSec: number, interval: string): string {
  if (interval === '1d') {
    const dUtc = new Date(unixSec * 1000);
    const day = String(dUtc.getUTCDate()).padStart(2, '0');
    const month = dUtc.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    return `${day} ${month}`;
  }

  const d = new Date((unixSec + CHART_UTC_OFFSET_SEC) * 1000);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');

  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) {
    return `${day} ${month}`;
  }
  return `${hh}:${mm}`;
}

function formatCrosshairTime(unixSec: number): string {
  const d = new Date((unixSec + CHART_UTC_OFFSET_SEC) * 1000);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${hh}:${mm}`;
}

function getIntervalSeconds(interval: string): number {
  switch (interval) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '4h':
      return 14400;
    case '1d':
      return 86400;
    default:
      return 3600;
  }
}

function formatMeasureDuration(totalSeconds: number): string {
  const secs = Math.max(0, Math.round(totalSeconds));
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${Math.max(1, mins)}m`;
}

export const TradingChartCanvas = forwardRef<TradingChartHandle, TradingChartCanvasProps>(
  function TradingChartCanvas(
    {
      symbol,
      interval,
      candles,
      analysis,
      smcVisibility,
      candlePalette,
      replayPickMode,
      onReplayPickIndex,
      loading,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const [size, setSize] = useState({ width: 900, height: 600 });

    // Viewport state: barSpacing (px/bar), rightOffset (bars of empty space to the right of last candle)
    const [view, setView] = useState({
      barSpacing: 7.5,
      rightOffset: 38,
      autoPrice: true,
      priceMin: 0,
      priceMax: 100,
    });

    const [activeTool, setActiveTool] = useState<DrawingTool>('select');
    const [magnetOn, setMagnetOn] = useState(false);
    const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
    const [redoStack, setRedoStack] = useState<ChartDrawing[][]>([]);
    const [undoStack, setUndoStack] = useState<ChartDrawing[][]>([]);
    const [draftDrawing, setDraftDrawing] = useState<ChartDrawing | null>(null);
    const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
    const [measurement, setMeasurement] = useState<{
      start: ChartPoint;
      end: ChartPoint;
      locked: boolean;
    } | null>(null);

    const [pendingTextAnchor, setPendingTextAnchor] = useState<{
      point: ChartPoint;
      screenX: number;
      screenY: number;
    } | null>(null);
    const [textDraft, setTextDraft] = useState('');
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

    const [hoverState, setHoverState] = useState<{
      x: number;
      y: number;
      barIndex: number;
      price: number;
      inside: boolean;
    }>({ x: 0, y: 0, barIndex: -1, price: 0, inside: false });

    const [posHoverCursor, setPosHoverCursor] = useState<
      'ns-resize' | 'ew-resize' | 'nwse-resize' | 'nesw-resize' | 'move' | null
    >(null);

    const dragRef = useRef<{
      mode: 'pan' | 'price-scale' | 'brush' | 'pos-drag' | 'rect-drag' | null;
      startX: number;
      startY: number;
      startRightOffset: number;
      startPriceMin: number;
      startPriceMax: number;
      posId?: string;
      posPart?: 'target' | 'stop' | 'entry' | 'right' | 'body';
      rectId?: string;
      rectPart?: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e' | 'body';
      rectOrigBounds?: {
        leftIdx: number;
        rightIdx: number;
        topPrice: number;
        bottomPrice: number;
      };
      posStartIndex?: number;
      posStartPrice?: number;
      origPoints?: ChartPoint[];
      beforeDrawings?: ChartDrawing[];
      moved?: boolean;
    }>({
      mode: null,
      startX: 0,
      startY: 0,
      startRightOffset: 38,
      startPriceMin: 0,
      startPriceMax: 100,
    });

    const pinchRef = useRef<{
      active: boolean;
      startDist: number;
      startMidX: number;
      startBarSpacing: number;
      startRightOffset: number;
      anchorIndex: number;
    }>({
      active: false,
      startDist: 0,
      startMidX: 0,
      startBarSpacing: 7.5,
      startRightOffset: 38,
      anchorIndex: 0,
    });
    const lastTouchTimeRef = useRef(0);
    const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });
    const touchStartPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
    const longPressTimerRef = useRef<number | null>(null);

    const clearLongPress = useCallback(() => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }, []);

    useEffect(() => {
      return () => clearLongPress();
    }, [clearLongPress]);

    // Clear drawings only when symbol changes
    const prevSymbolRef = useRef(symbol);
    useEffect(() => {
      if (prevSymbolRef.current !== symbol) {
        prevSymbolRef.current = symbol;
        setDrawings([]);
        setUndoStack([]);
        setRedoStack([]);
        setDraftDrawing(null);
        setSelectedDrawingId(null);
        setMeasurement(null);
        setView((v) => ({ ...v, barSpacing: 7.5, rightOffset: 38, autoPrice: true }));
      }
    }, [symbol]);

    // ResizeObserver for crisp full-bleed canvas
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const obs = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.max(300, Math.floor(entry.contentRect.width));
          const h = Math.max(260, Math.floor(entry.contentRect.height));
          setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
        }
      });
      obs.observe(el);
      return () => obs.disconnect();
    }, []);

    const chartWidth = Math.max(100, size.width - PRICE_AXIS_WIDTH);
    const rsiPaneHeight = smcVisibility.rsiDivergence ? RSI_PANE_HEIGHT : 0;
    const chartHeight = Math.max(140, size.height - TIME_AXIS_HEIGHT - rsiPaneHeight);
    const rsiTop = chartHeight;
    const timeAxisTop = chartHeight + rsiPaneHeight;

    // Coordinate conversion helpers
    const indexToX = useCallback(
      (barIndex: number, rightOffset = view.rightOffset, barSpacing = view.barSpacing) => {
        const lastIndex = Math.max(0, candles.length - 1);
        const rightEdgeIndex = lastIndex + rightOffset;
        return chartWidth - (rightEdgeIndex - barIndex) * barSpacing;
      },
      [candles.length, chartWidth, view.rightOffset, view.barSpacing]
    );

    const xToIndex = useCallback(
      (x: number, rightOffset = view.rightOffset, barSpacing = view.barSpacing) => {
        const lastIndex = Math.max(0, candles.length - 1);
        const rightEdgeIndex = lastIndex + rightOffset;
        return rightEdgeIndex - (chartWidth - x) / barSpacing;
      },
      [candles.length, chartWidth, view.rightOffset, view.barSpacing]
    );

    // Compute visible price range (auto-fit or manual)
    const getPriceBounds = useCallback(() => {
      if (!view.autoPrice && view.priceMax > view.priceMin) {
        return { min: view.priceMin, max: view.priceMax };
      }

      if (candles.length === 0) return { min: 0, max: 100 };

      const firstVisible = Math.max(0, Math.floor(xToIndex(0)) - 2);
      const lastVisible = Math.min(candles.length - 1, Math.ceil(xToIndex(chartWidth)) + 2);

      let minP = Infinity;
      let maxP = -Infinity;

      for (let i = firstVisible; i <= lastVisible; i++) {
        const c = candles[i];
        if (!c) continue;
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
      }

      if (smcVisibility.entryZone && analysis.entryZone) {
        if (analysis.entryZone.level0 < minP) minP = analysis.entryZone.level0;
        if (analysis.entryZone.level0 > maxP) maxP = analysis.entryZone.level0;
        if (analysis.entryZone.level100 < minP) minP = analysis.entryZone.level100;
        if (analysis.entryZone.level100 > maxP) maxP = analysis.entryZone.level100;
      }

      if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
        const refP = candles[candles.length - 1]?.close || 100;
        return { min: refP * 0.98, max: refP * 1.02 };
      }

      const pad = (maxP - minP) * 0.12;
      return { min: minP - pad, max: maxP + pad };
    }, [candles, chartWidth, xToIndex, view.autoPrice, view.priceMin, view.priceMax, smcVisibility.entryZone, analysis.entryZone]);

    const priceToY = useCallback(
      (price: number, minP: number, maxP: number) => {
        if (maxP <= minP) return chartHeight / 2;
        return ((maxP - price) / (maxP - minP)) * chartHeight;
      },
      [chartHeight]
    );

    const yToPrice = useCallback(
      (y: number, minP: number, maxP: number) => {
        return maxP - (y / chartHeight) * (maxP - minP);
      },
      [chartHeight]
    );

    const snapPoint = useCallback(
      (rawX: number, rawY: number): ChartPoint => {
        const { min, max } = getPriceBounds();
        const rawIdx = xToIndex(rawX);
        const rawPrice = yToPrice(rawY, min, max);

        if (!magnetOn) {
          return { index: rawIdx, price: rawPrice };
        }

        const idx = Math.max(0, Math.min(candles.length - 1, Math.round(rawIdx)));
        const c = candles[idx];
        if (!c) return { index: rawIdx, price: rawPrice };

        const candidates = [c.high, c.low, c.open, c.close];
        let best = candidates[0];
        let bestDist = Math.abs(rawPrice - best);
        for (const p of candidates) {
          const d = Math.abs(rawPrice - p);
          if (d < bestDist) {
            best = p;
            bestDist = d;
          }
        }
        return { index: idx, price: best };
      },
      [candles, getPriceBounds, magnetOn, xToIndex, yToPrice]
    );

    const commitDrawings = useCallback(
      (next: ChartDrawing[]) => {
        setUndoStack((u) => [...u.slice(-25), drawings]);
        setRedoStack([]);
        setDrawings(next);
      },
      [drawings]
    );

    const handleUndo = useCallback(() => {
      setUndoStack((prev) => {
        if (prev.length === 0) return prev;
        const previous = prev[prev.length - 1];
        setRedoStack((r) => [...r, drawings]);
        setDrawings(previous);
        return prev.slice(0, -1);
      });
    }, [drawings]);

    const handleRedo = useCallback(() => {
      setRedoStack((prev) => {
        if (prev.length === 0) return prev;
        const restored = prev[prev.length - 1];
        setUndoStack((u) => [...u, drawings]);
        setDrawings(restored);
        return prev.slice(0, -1);
      });
    }, [drawings]);

    const handleClearDrawings = useCallback(() => {
      if (drawings.length > 0) {
        commitDrawings([]);
      }
      setSelectedDrawingId(null);
      setDraftDrawing(null);
      setMeasurement(null);
      setPendingTextAnchor(null);
    }, [drawings, commitDrawings]);

    const handleResetView = useCallback(() => {
      setView({
        barSpacing: 7.5,
        rightOffset: 38,
        autoPrice: true,
        priceMin: 0,
        priceMax: 100,
      });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        exportPng: () => {
          const canvas = canvasRef.current;
          if (!canvas) return;
          const url = canvas.toDataURL('image/png');
          const a = document.createElement('a');
          a.href = url;
          a.download = `${symbol}_${interval}_SMC.png`;
          a.click();
        },
        resetView: handleResetView,
        captureSnapshot: () => {
          const canvas = canvasRef.current;
          if (!canvas) return null;
          return compressCanvasSnapshot(canvas, 860);
        },
      }),
      [symbol, interval, handleResetView]
    );

    // Keyboard shortcuts: Esc, Delete, Ctrl+Z
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

        if (e.key === 'Escape') {
          setDraftDrawing(null);
          setMeasurement(null);
          setActiveTool('select');
          setPendingTextAnchor(null);
          setSelectedDrawingId(null);
          setContextMenu(null);
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingId) {
          commitDrawings(drawings.filter((d) => d.id !== selectedDrawingId));
          setSelectedDrawingId(null);
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [selectedDrawingId, drawings, commitDrawings, handleUndo, handleRedo]);

    // Hit-test interactive handles on Long / Short Position drawings
    const findPositionHandle = useCallback(
      (
        screenX: number,
        screenY: number
      ): { id: string; part: 'target' | 'stop' | 'entry' | 'right' | 'body' } | null => {
        const { min, max } = getPriceBounds();

        for (let i = drawings.length - 1; i >= 0; i--) {
          const d = drawings[i];
          if ((d.type !== 'longPos' && d.type !== 'shortPos') || d.points.length < 3) continue;

          const x1 = indexToX(d.points[0].index);
          const x2 = indexToX(d.points[1].index);
          const leftX = Math.min(x1, x2);
          const rightX = Math.max(x1, x2);
          const yEntry = priceToY(d.points[0].price, min, max);
          const yTarget = priceToY(d.points[1].price, min, max);
          const yStop = priceToY(d.points[2].price, min, max);
          const minY = Math.min(yTarget, yStop, yEntry);
          const maxY = Math.max(yTarget, yStop, yEntry);

          // Left entry anchor dot -> adjust entry price & start bar independently
          if (Math.hypot(screenX - leftX, screenY - yEntry) <= 10) {
            return { id: d.id, part: 'entry' };
          }
          // Right edge width handle -> resize horizontal bar width
          if (
            Math.abs(screenX - rightX) <= 9 &&
            screenY >= minY - 6 &&
            screenY <= maxY + 6
          ) {
            return { id: d.id, part: 'right' };
          }
          // Target line -> resize TP vertically
          if (
            Math.abs(screenY - yTarget) <= 8 &&
            screenX >= leftX - 8 &&
            screenX <= rightX + 8
          ) {
            return { id: d.id, part: 'target' };
          }
          // Stop line -> resize SL vertically
          if (
            Math.abs(screenY - yStop) <= 8 &&
            screenX >= leftX - 8 &&
            screenX <= rightX + 8
          ) {
            return { id: d.id, part: 'stop' };
          }
          // Anywhere inside the position box -> move entire position
          if (
            screenX >= leftX - 4 &&
            screenX <= rightX + 4 &&
            screenY >= minY - 4 &&
            screenY <= maxY + 4
          ) {
            return { id: d.id, part: 'body' };
          }
        }
        return null;
      },
      [drawings, getPriceBounds, indexToX, priceToY]
    );

    // Hit-test interactive corners, edges & body on Rectangle drawings
    const findRectHandle = useCallback(
      (
        screenX: number,
        screenY: number
      ): {
        id: string;
        part: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e' | 'body';
      } | null => {
        const { min, max } = getPriceBounds();

        for (let i = drawings.length - 1; i >= 0; i--) {
          const d = drawings[i];
          if (d.type !== 'rect' || d.points.length < 2) continue;

          const x1 = indexToX(d.points[0].index);
          const y1 = priceToY(d.points[0].price, min, max);
          const x2 = indexToX(d.points[1].index);
          const y2 = priceToY(d.points[1].price, min, max);
          const leftX = Math.min(x1, x2);
          const rightX = Math.max(x1, x2);
          const topY = Math.min(y1, y2);
          const bottomY = Math.max(y1, y2);

          // 4 Corners first (generous 10px radius)
          if (Math.hypot(screenX - leftX, screenY - topY) <= 10) return { id: d.id, part: 'nw' };
          if (Math.hypot(screenX - rightX, screenY - topY) <= 10) return { id: d.id, part: 'ne' };
          if (Math.hypot(screenX - leftX, screenY - bottomY) <= 10) return { id: d.id, part: 'sw' };
          if (Math.hypot(screenX - rightX, screenY - bottomY) <= 10) return { id: d.id, part: 'se' };

          // 4 Edges (7px tolerance)
          if (Math.abs(screenY - topY) <= 7 && screenX >= leftX - 4 && screenX <= rightX + 4) {
            return { id: d.id, part: 'n' };
          }
          if (Math.abs(screenY - bottomY) <= 7 && screenX >= leftX - 4 && screenX <= rightX + 4) {
            return { id: d.id, part: 's' };
          }
          if (Math.abs(screenX - leftX) <= 7 && screenY >= topY - 4 && screenY <= bottomY + 4) {
            return { id: d.id, part: 'w' };
          }
          if (Math.abs(screenX - rightX) <= 7 && screenY >= topY - 4 && screenY <= bottomY + 4) {
            return { id: d.id, part: 'e' };
          }

          // Interior -> move whole rectangle
          if (screenX >= leftX && screenX <= rightX && screenY >= topY && screenY <= bottomY) {
            return { id: d.id, part: 'body' };
          }
        }
        return null;
      },
      [drawings, getPriceBounds, indexToX, priceToY]
    );

    // Hit-test existing drawing in select mode
    const findDrawingAt = useCallback(
      (screenX: number, screenY: number): string | null => {
        const { min, max } = getPriceBounds();
        const threshold = 9;

        for (let i = drawings.length - 1; i >= 0; i--) {
          const d = drawings[i];
          if ((d.type === 'longPos' || d.type === 'shortPos') && d.points.length >= 3) {
            const x1 = indexToX(d.points[0].index);
            const x2 = indexToX(d.points[1].index);
            const yEntry = priceToY(d.points[0].price, min, max);
            const yTarget = priceToY(d.points[1].price, min, max);
            const yStop = priceToY(d.points[2].price, min, max);
            const minX = Math.min(x1, x2);
            const maxX = Math.max(x1, x2);
            const minY = Math.min(yEntry, yTarget, yStop);
            const maxY = Math.max(yEntry, yTarget, yStop);
            if (screenX >= minX - 6 && screenX <= maxX + 6 && screenY >= minY - 6 && screenY <= maxY + 6) {
              return d.id;
            }
          } else if (d.type === 'hline' && d.points[0]) {
            const y = priceToY(d.points[0].price, min, max);
            if (Math.abs(screenY - y) <= threshold) return d.id;
          } else if ((d.type === 'trendline' || d.type === 'ray') && d.points.length >= 2) {
            const x1 = indexToX(d.points[0].index);
            const y1 = priceToY(d.points[0].price, min, max);
            const x2 = indexToX(d.points[1].index);
            const y2 = priceToY(d.points[1].price, min, max);
            const dx = x2 - x1;
            const dy = y2 - y1;
            const lenSq = dx * dx + dy * dy;
            if (lenSq > 0) {
              let t = ((screenX - x1) * dx + (screenY - y1) * dy) / lenSq;
              t = d.type === 'ray' ? Math.max(0, t) : Math.max(0, Math.min(1, t));
              const projX = x1 + t * dx;
              const projY = y1 + t * dy;
              if (Math.hypot(screenX - projX, screenY - projY) <= threshold) return d.id;
            }
          } else if ((d.type === 'rect' || d.type === 'fib') && d.points.length >= 2) {
            const x1 = indexToX(d.points[0].index);
            const y1 = priceToY(d.points[0].price, min, max);
            const x2 = indexToX(d.points[1].index);
            const y2 = priceToY(d.points[1].price, min, max);
            const minX = Math.min(x1, x2);
            const maxX = Math.max(x1, x2);
            const minY = Math.min(y1, y2);
            const maxY = Math.max(y1, y2);
            if (screenX >= minX - 4 && screenX <= maxX + 4 && screenY >= minY - 4 && screenY <= maxY + 4) {
              return d.id;
            }
          } else if (d.type === 'text' && d.points[0]) {
            const x = indexToX(d.points[0].index);
            const y = priceToY(d.points[0].price, min, max);
            if (Math.hypot(screenX - x, screenY - y) <= 28) return d.id;
          } else if (d.type === 'brush') {
            for (const pt of d.points) {
              const px = indexToX(pt.index);
              const py = priceToY(pt.price, min, max);
              if (Math.hypot(screenX - px, screenY - py) <= threshold) return d.id;
            }
          }
        }
        return null;
      },
      [drawings, getPriceBounds, indexToX, priceToY]
    );

    // Mouse / wheel handlers
    const handleWheel = useCallback(
      (e: React.WheelEvent<HTMLCanvasElement>) => {
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        if (mouseX > chartWidth) return;

        const zoomFactor = e.deltaY < 0 ? 1.12 : 0.89;
        setContextMenu(null);
        setView((prev) => {
          const nextSpacing = Math.max(2.4, Math.min(34, prev.barSpacing * zoomFactor));
          const anchorBar = xToIndex(mouseX, prev.rightOffset, prev.barSpacing);
          const lastIndex = Math.max(0, candles.length - 1);
          const nextRightEdgeIndex = anchorBar + (chartWidth - mouseX) / nextSpacing;
          const nextRightOffset = Math.max(-candles.length + 12, Math.min(180, nextRightEdgeIndex - lastIndex));
          return {
            ...prev,
            barSpacing: nextSpacing,
            rightOffset: nextRightOffset,
          };
        });
      },
      [candles.length, chartWidth, xToIndex]
    );

    const handleContextMenu = useCallback(
      (e: React.MouseEvent<HTMLCanvasElement>) => {
        e.preventDefault();
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const rawX = e.clientX - rect.left;
        const rawY = e.clientY - rect.top;
        const menuW = 186;
        const menuH = 88;
        setContextMenu({
          x: Math.max(8, Math.min(size.width - menuW - 8, rawX)),
          y: Math.max(8, Math.min(size.height - menuH - 8, rawY)),
        });
      },
      [size.width, size.height]
    );

    const startPointerAt = useCallback(
      (x: number, y: number, shiftKey: boolean) => {
        setContextMenu(null);

        if (y > timeAxisTop) return;

        // If user clicks inside the bottom RSI pane, allow smooth horizontal panning
        if (y > chartHeight) {
          if (x <= chartWidth && !replayPickMode) {
            const bounds = getPriceBounds();
            dragRef.current = {
              mode: 'pan',
              startX: x,
              startY: y,
              startRightOffset: view.rightOffset,
              startPriceMin: bounds.min,
              startPriceMax: bounds.max,
            };
          }
          return;
        }

        // Replay pick mode: click any candle to slice replay cursor
        if (replayPickMode && x <= chartWidth) {
          const idx = Math.max(25, Math.min(candles.length - 1, Math.round(xToIndex(x))));
          onReplayPickIndex(idx);
          return;
        }

        // Price axis vertical drag -> manual Y zoom
        if (x > chartWidth) {
          const bounds = getPriceBounds();
          dragRef.current = {
            mode: 'price-scale',
            startX: x,
            startY: y,
            startRightOffset: view.rightOffset,
            startPriceMin: bounds.min,
            startPriceMax: bounds.max,
          };
          return;
        }

        // Ruler / Measure tool (via toolbar OR Shift+Click shortcut)
        if (activeTool === 'measure' || (shiftKey && activeTool === 'select')) {
          const pt = snapPoint(x, y);
          if (!measurement || measurement.locked) {
            setMeasurement({ start: pt, end: pt, locked: false });
          } else {
            setMeasurement({ ...measurement, end: pt, locked: true });
            setActiveTool('select');
          }
          return;
        }

        // Active drawing tool handling
        if (activeTool !== 'select') {
          setMeasurement(null);
          const pt = snapPoint(x, y);

          if (activeTool === 'longPos' || activeTool === 'shortPos') {
            const bounds = getPriceBounds();
            const span = Math.max(pt.price * 0.01, bounds.max - bounds.min);
            const stopDist = Math.min(pt.price * 0.35, span * 0.11);
            const targetDist = stopDist * 2;
            const isLong = activeTool === 'longPos';
            const targetPrice = isLong
              ? pt.price + targetDist
              : Math.max(pt.price * 0.0001, pt.price - targetDist);
            const stopPrice = isLong
              ? Math.max(pt.price * 0.0001, pt.price - stopDist)
              : pt.price + stopDist;
            const endIndex = pt.index + 24;

            const newPos: ChartDrawing = {
              id: `d_${Date.now()}`,
              type: activeTool,
              points: [
                { index: pt.index, price: pt.price },
                { index: endIndex, price: targetPrice },
                { index: endIndex, price: stopPrice },
              ],
              color: isLong ? '#10b981' : '#ef4444',
            };
            commitDrawings([...drawings, newPos]);
            setSelectedDrawingId(newPos.id);
            setActiveTool('select');
            return;
          }

          if (activeTool === 'hline') {
            const newDrawing: ChartDrawing = {
              id: `d_${Date.now()}`,
              type: 'hline',
              points: [pt],
              color: '#d4b35f',
            };
            commitDrawings([...drawings, newDrawing]);
            setActiveTool('select');
            return;
          }

          if (activeTool === 'text') {
            setPendingTextAnchor({ point: pt, screenX: x, screenY: y });
            setTextDraft('');
            return;
          }

          if (activeTool === 'brush') {
            const draft: ChartDrawing = {
              id: `d_${Date.now()}`,
              type: 'brush',
              points: [pt],
              color: '#3d8bff',
            };
            setDraftDrawing(draft);
            dragRef.current.mode = 'brush';
            return;
          }

          // Two-click tools: trendline, ray, rect, fib
          if (!draftDrawing) {
            setDraftDrawing({
              id: `d_${Date.now()}`,
              type: activeTool,
              points: [pt, pt],
              color: activeTool === 'fib' ? '#d4b35f' : activeTool === 'rect' ? '#3d8bff' : '#e2e8f0',
            });
          } else {
            const completed: ChartDrawing = {
              ...draftDrawing,
              points: [draftDrawing.points[0], pt],
            };
            commitDrawings([...drawings, completed]);
            if (completed.type === 'rect') {
              setSelectedDrawingId(completed.id);
            }
            setDraftDrawing(null);
            setActiveTool('select');
          }
          return;
        }

        // Clicking in normal select mode clears any locked ruler measurement
        if (measurement) {
          setMeasurement(null);
        }

        // Select mode: check Long/Short Position handles first for interactive dragging
        const posHit = findPositionHandle(x, y);
        if (posHit) {
          const targetDrawing = drawings.find((d) => d.id === posHit.id);
          setSelectedDrawingId(posHit.id);
          if (targetDrawing && targetDrawing.points.length >= 3) {
            const bounds = getPriceBounds();
            dragRef.current = {
              mode: 'pos-drag',
              startX: x,
              startY: y,
              startRightOffset: view.rightOffset,
              startPriceMin: bounds.min,
              startPriceMax: bounds.max,
              posId: posHit.id,
              posPart: posHit.part,
              posStartIndex: xToIndex(x),
              posStartPrice: yToPrice(y, bounds.min, bounds.max),
              origPoints: targetDrawing.points.map((p) => ({ ...p })),
              beforeDrawings: drawings,
              moved: false,
            };
            return;
          }
        }

        // Select mode: check Rectangle handles/body for interactive dragging & resizing
        const rectHit = findRectHandle(x, y);
        if (rectHit) {
          const targetRect = drawings.find((d) => d.id === rectHit.id);
          setSelectedDrawingId(rectHit.id);
          if (targetRect && targetRect.points.length >= 2) {
            const bounds = getPriceBounds();
            const leftIdx = Math.min(targetRect.points[0].index, targetRect.points[1].index);
            const rightIdx = Math.max(targetRect.points[0].index, targetRect.points[1].index);
            const topPrice = Math.max(targetRect.points[0].price, targetRect.points[1].price);
            const bottomPrice = Math.min(targetRect.points[0].price, targetRect.points[1].price);
            dragRef.current = {
              mode: 'rect-drag',
              startX: x,
              startY: y,
              startRightOffset: view.rightOffset,
              startPriceMin: bounds.min,
              startPriceMax: bounds.max,
              rectId: rectHit.id,
              rectPart: rectHit.part,
              rectOrigBounds: { leftIdx, rightIdx, topPrice, bottomPrice },
              posStartIndex: xToIndex(x),
              posStartPrice: yToPrice(y, bounds.min, bounds.max),
              beforeDrawings: drawings,
              moved: false,
            };
            return;
          }
        }

        // Select mode: hit test other drawings
        const hitId = findDrawingAt(x, y);
        setSelectedDrawingId(hitId);

        // Start panning
        const bounds = getPriceBounds();
        dragRef.current = {
          mode: 'pan',
          startX: x,
          startY: y,
          startRightOffset: view.rightOffset,
          startPriceMin: bounds.min,
          startPriceMax: bounds.max,
        };
      },
      [
        activeTool,
        candles.length,
        chartHeight,
        chartWidth,
        commitDrawings,
        draftDrawing,
        drawings,
        findDrawingAt,
        findPositionHandle,
        findRectHandle,
        getPriceBounds,
        measurement,
        onReplayPickIndex,
        replayPickMode,
        snapPoint,
        timeAxisTop,
        view.rightOffset,
        xToIndex,
        yToPrice,
      ]
    );

    const handleMouseDown = useCallback(
      (e: React.MouseEvent<HTMLCanvasElement>) => {
        if (Date.now() - lastTouchTimeRef.current < 500) return;
        if (e.button !== 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        startPointerAt(e.clientX - rect.left, e.clientY - rect.top, e.shiftKey);
      },
      [startPointerAt]
    );

    const movePointerAt = useCallback(
      (x: number, y: number) => {
        const { min, max } = getPriceBounds();

        const barIndex = Math.round(xToIndex(x));
        const price = yToPrice(y, min, max);

        setHoverState({
          x,
          y,
          barIndex,
          price,
          inside: x >= 0 && x <= chartWidth && y >= 0 && y <= timeAxisTop,
        });

        if (dragRef.current.mode === 'brush') {
          const pt = snapPoint(x, y);
          setDraftDrawing((prev) => (prev ? { ...prev, points: [...prev.points, pt] } : prev));
          return;
        }

        if (
          dragRef.current.mode === 'pos-drag' &&
          dragRef.current.posId &&
          dragRef.current.posPart &&
          dragRef.current.origPoints
        ) {
          const { posId, posPart, origPoints, posStartIndex = 0, posStartPrice = price } =
            dragRef.current;
          const clampedY = Math.max(4, Math.min(chartHeight - 4, y));
          const snappedPt = snapPoint(x, clampedY);
          const rawIndex = xToIndex(x);
          const rawPrice = yToPrice(clampedY, min, max);
          const dIdx = rawIndex - posStartIndex;
          const dPrice = rawPrice - posStartPrice;

          dragRef.current.moved = true;

          setDrawings((prev) =>
            prev.map((d) => {
              if (d.id !== posId || (d.type !== 'longPos' && d.type !== 'shortPos')) return d;
              const isLong = d.type === 'longPos';
              const p0 = { ...origPoints[0] };
              const p1 = { ...origPoints[1] };
              const p2 = { ...origPoints[2] };
              const minStep = Math.max(p0.price * 0.0005, (max - min) * 0.004);

              if (posPart === 'target') {
                const nextTp = snappedPt.price;
                p1.price = isLong
                  ? Math.max(p0.price + minStep, nextTp)
                  : Math.max(0.000001, Math.min(p0.price - minStep, nextTp));
              } else if (posPart === 'stop') {
                const nextSl = snappedPt.price;
                p2.price = isLong
                  ? Math.max(0.000001, Math.min(p0.price - minStep, nextSl))
                  : Math.max(p0.price + minStep, nextSl);
              } else if (posPart === 'right') {
                const nextEnd = Math.max(p0.index + 3, rawIndex);
                p1.index = nextEnd;
                p2.index = nextEnd;
              } else if (posPart === 'entry') {
                const nextEntry = snappedPt.price;
                const clampedEntry = isLong
                  ? Math.max(p2.price + minStep, Math.min(p1.price - minStep, nextEntry))
                  : Math.max(p1.price + minStep, Math.min(p2.price - minStep, nextEntry));
                p0.price = clampedEntry;
                p0.index = Math.min(p1.index - 3, rawIndex);
              } else if (posPart === 'body') {
                const minOrig = Math.min(p0.price, p1.price, p2.price);
                const safeDeltaP = minOrig + dPrice > 0.000001 ? dPrice : 0.000001 - minOrig;
                p0.index += dIdx;
                p1.index += dIdx;
                p2.index += dIdx;
                p0.price += safeDeltaP;
                p1.price += safeDeltaP;
                p2.price += safeDeltaP;
              }

              return { ...d, points: [p0, p1, p2] };
            })
          );
          return;
        }

        if (
          dragRef.current.mode === 'rect-drag' &&
          dragRef.current.rectId &&
          dragRef.current.rectPart &&
          dragRef.current.rectOrigBounds
        ) {
          const {
            rectId,
            rectPart,
            rectOrigBounds,
            posStartIndex = 0,
            posStartPrice = price,
          } = dragRef.current;
          const clampedY = Math.max(4, Math.min(chartHeight - 4, y));
          const snappedPt = snapPoint(x, clampedY);
          const rawIndex = xToIndex(x);
          const rawPrice = yToPrice(clampedY, min, max);
          const dIdx = rawIndex - posStartIndex;
          const dPrice = rawPrice - posStartPrice;

          dragRef.current.moved = true;

          setDrawings((prev) =>
            prev.map((d) => {
              if (d.id !== rectId || d.type !== 'rect') return d;
              let { leftIdx, rightIdx, topPrice, bottomPrice } = rectOrigBounds;

              if (rectPart === 'body') {
                const safeDeltaP = bottomPrice + dPrice > 0.000001 ? dPrice : 0.000001 - bottomPrice;
                leftIdx += dIdx;
                rightIdx += dIdx;
                topPrice += safeDeltaP;
                bottomPrice += safeDeltaP;
              } else {
                if (rectPart === 'n' || rectPart === 'nw' || rectPart === 'ne') {
                  topPrice = Math.max(0.000001, snappedPt.price);
                }
                if (rectPart === 's' || rectPart === 'sw' || rectPart === 'se') {
                  bottomPrice = Math.max(0.000001, snappedPt.price);
                }
                if (rectPart === 'w' || rectPart === 'nw' || rectPart === 'sw') {
                  leftIdx = rawIndex;
                }
                if (rectPart === 'e' || rectPart === 'ne' || rectPart === 'se') {
                  rightIdx = rawIndex;
                }
              }

              const nextLeft = Math.min(leftIdx, rightIdx);
              const nextRight = Math.max(leftIdx, rightIdx);
              const nextTop = Math.max(topPrice, bottomPrice);
              const nextBottom = Math.min(topPrice, bottomPrice);

              return {
                ...d,
                points: [
                  { index: nextLeft, price: nextTop },
                  { index: nextRight, price: nextBottom },
                ],
              };
            })
          );
          return;
        }

        if (measurement && !measurement.locked) {
          const pt = snapPoint(x, Math.min(chartHeight, y));
          setMeasurement((prev) => (prev ? { ...prev, end: pt } : prev));
          return;
        }

        if (
          draftDrawing &&
          activeTool !== 'brush' &&
          activeTool !== 'select' &&
          activeTool !== 'measure' &&
          activeTool !== 'longPos' &&
          activeTool !== 'shortPos'
        ) {
          const pt = snapPoint(x, y);
          setDraftDrawing((prev) => (prev ? { ...prev, points: [prev.points[0], pt] } : prev));
          return;
        }

        if (dragRef.current.mode === 'pan') {
          const dx = x - dragRef.current.startX;
          const dy = y - dragRef.current.startY;
          const deltaBars = dx / view.barSpacing;
          const nextOffset = Math.max(
            -candles.length + 12,
            Math.min(180, dragRef.current.startRightOffset - deltaBars)
          );

          setView((prev) => {
            if (prev.autoPrice) {
              return { ...prev, rightOffset: nextOffset };
            }
            const span = dragRef.current.startPriceMax - dragRef.current.startPriceMin;
            const deltaPrice = (dy / chartHeight) * span;
            return {
              ...prev,
              rightOffset: nextOffset,
              priceMin: dragRef.current.startPriceMin + deltaPrice,
              priceMax: dragRef.current.startPriceMax + deltaPrice,
            };
          });
        } else if (dragRef.current.mode === 'price-scale') {
          const dy = y - dragRef.current.startY;
          const scale = Math.max(0.25, Math.min(4, 1 + dy * 0.005));
          const mid = (dragRef.current.startPriceMax + dragRef.current.startPriceMin) / 2;
          const halfSpan = ((dragRef.current.startPriceMax - dragRef.current.startPriceMin) / 2) * scale;
          setView((prev) => ({
            ...prev,
            autoPrice: false,
            priceMin: mid - halfSpan,
            priceMax: mid + halfSpan,
          }));
        } else if (activeTool === 'select' && !replayPickMode && x <= chartWidth && y <= chartHeight) {
          const hit = findPositionHandle(x, y);
          if (hit) {
            if (hit.part === 'target' || hit.part === 'stop') {
              setPosHoverCursor('ns-resize');
            } else if (hit.part === 'right') {
              setPosHoverCursor('ew-resize');
            } else {
              setPosHoverCursor('move');
            }
          } else {
            const rHit = findRectHandle(x, y);
            if (!rHit) {
              setPosHoverCursor(null);
            } else if (rHit.part === 'nw' || rHit.part === 'se') {
              setPosHoverCursor('nwse-resize');
            } else if (rHit.part === 'ne' || rHit.part === 'sw') {
              setPosHoverCursor('nesw-resize');
            } else if (rHit.part === 'n' || rHit.part === 's') {
              setPosHoverCursor('ns-resize');
            } else if (rHit.part === 'w' || rHit.part === 'e') {
              setPosHoverCursor('ew-resize');
            } else {
              setPosHoverCursor('move');
            }
          }
        } else {
          setPosHoverCursor(null);
        }
      },
      [
        activeTool,
        candles.length,
        chartHeight,
        chartWidth,
        draftDrawing,
        findPositionHandle,
        findRectHandle,
        getPriceBounds,
        measurement,
        replayPickMode,
        snapPoint,
        timeAxisTop,
        view.barSpacing,
        xToIndex,
        yToPrice,
      ]
    );

    const handleMouseMove = useCallback(
      (e: React.MouseEvent<HTMLCanvasElement>) => {
        if (Date.now() - lastTouchTimeRef.current < 500) return;
        const rect = e.currentTarget.getBoundingClientRect();
        movePointerAt(e.clientX - rect.left, e.clientY - rect.top);
      },
      [movePointerAt]
    );

    const finishPointer = useCallback(() => {
      if (dragRef.current.mode === 'brush' && draftDrawing) {
        if (draftDrawing.points.length > 1) {
          commitDrawings([...drawings, draftDrawing]);
        }
        setDraftDrawing(null);
        setActiveTool('select');
      } else if (
        (dragRef.current.mode === 'pos-drag' || dragRef.current.mode === 'rect-drag') &&
        dragRef.current.moved &&
        dragRef.current.beforeDrawings
      ) {
        const snapshot = dragRef.current.beforeDrawings;
        setUndoStack((u) => [...u.slice(-29), snapshot]);
        setRedoStack([]);
      }
      dragRef.current.mode = null;
      dragRef.current.moved = false;
      dragRef.current.beforeDrawings = undefined;
      dragRef.current.rectOrigBounds = undefined;
    }, [commitDrawings, draftDrawing, drawings]);

    const handleMouseUp = useCallback(() => {
      if (Date.now() - lastTouchTimeRef.current < 500) return;
      finishPointer();
    }, [finishPointer]);

    const handleTouchStart = useCallback(
      (e: React.TouchEvent<HTMLCanvasElement>) => {
        lastTouchTimeRef.current = Date.now();
        clearLongPress();
        const rect = e.currentTarget.getBoundingClientRect();

        if (e.touches.length >= 2) {
          finishPointer();
          setContextMenu(null);
          const t1 = e.touches[0];
          const t2 = e.touches[1];
          const x1 = t1.clientX - rect.left;
          const y1 = t1.clientY - rect.top;
          const x2 = t2.clientX - rect.left;
          const y2 = t2.clientY - rect.top;
          const dist = Math.max(10, Math.hypot(x2 - x1, y2 - y1));
          const midX = (x1 + x2) / 2;
          pinchRef.current = {
            active: true,
            startDist: dist,
            startMidX: midX,
            startBarSpacing: view.barSpacing,
            startRightOffset: view.rightOffset,
            anchorIndex: xToIndex(midX),
          };
          return;
        }

        if (e.touches.length === 1) {
          pinchRef.current.active = false;
          const t = e.touches[0];
          const x = t.clientX - rect.left;
          const y = t.clientY - rect.top;
          touchStartPosRef.current = { x, y };

          const now = Date.now();
          const prevTap = lastTapRef.current;
          const isDoubleTap =
            now - prevTap.time < 320 && Math.hypot(x - prevTap.x, y - prevTap.y) < 32;

          if (isDoubleTap) {
            lastTapRef.current = { time: 0, x: 0, y: 0 };
            if (x > chartWidth) {
              setView((prev) => ({ ...prev, autoPrice: true }));
              return;
            }
            if (activeTool === 'select' && !replayPickMode && !findDrawingAt(x, y)) {
              handleResetView();
              return;
            }
          } else {
            lastTapRef.current = { time: now, x, y };
          }

          if (activeTool === 'select' && !replayPickMode && y <= timeAxisTop) {
            longPressTimerRef.current = window.setTimeout(() => {
              if (!pinchRef.current.active) {
                dragRef.current.mode = null;
                const menuW = 186;
                const menuH = 88;
                setContextMenu({
                  x: Math.max(8, Math.min(size.width - menuW - 8, x)),
                  y: Math.max(8, Math.min(size.height - menuH - 8, y)),
                });
              }
            }, 550);
          }

          const { min, max } = getPriceBounds();
          setHoverState({
            x,
            y,
            barIndex: Math.round(xToIndex(x)),
            price: yToPrice(y, min, max),
            inside: x >= 0 && x <= chartWidth && y >= 0 && y <= timeAxisTop,
          });
          startPointerAt(x, y, false);
        }
      },
      [
        activeTool,
        chartWidth,
        clearLongPress,
        findDrawingAt,
        finishPointer,
        getPriceBounds,
        handleResetView,
        replayPickMode,
        size.height,
        size.width,
        startPointerAt,
        timeAxisTop,
        view.barSpacing,
        view.rightOffset,
        xToIndex,
        yToPrice,
      ]
    );

    const handleTouchMove = useCallback(
      (e: React.TouchEvent<HTMLCanvasElement>) => {
        lastTouchTimeRef.current = Date.now();
        const rect = e.currentTarget.getBoundingClientRect();

        if (e.touches.length >= 2) {
          clearLongPress();
          const t1 = e.touches[0];
          const t2 = e.touches[1];
          const x1 = t1.clientX - rect.left;
          const y1 = t1.clientY - rect.top;
          const x2 = t2.clientX - rect.left;
          const y2 = t2.clientY - rect.top;
          const dist = Math.max(10, Math.hypot(x2 - x1, y2 - y1));
          const midX = (x1 + x2) / 2;

          if (!pinchRef.current.active) {
            finishPointer();
            pinchRef.current = {
              active: true,
              startDist: dist,
              startMidX: midX,
              startBarSpacing: view.barSpacing,
              startRightOffset: view.rightOffset,
              anchorIndex: xToIndex(midX),
            };
            return;
          }

          const scale = dist / pinchRef.current.startDist;
          const nextSpacing = Math.max(2.5, Math.min(48, pinchRef.current.startBarSpacing * scale));
          const lastIndex = Math.max(0, candles.length - 1);
          const nextRightOffset = Math.max(
            -candles.length + 12,
            Math.min(180, pinchRef.current.anchorIndex - lastIndex + (chartWidth - midX) / nextSpacing)
          );

          setView((prev) => ({
            ...prev,
            barSpacing: nextSpacing,
            rightOffset: nextRightOffset,
          }));
          return;
        }

        if (e.touches.length === 1 && !pinchRef.current.active) {
          const t = e.touches[0];
          const x = t.clientX - rect.left;
          const y = t.clientY - rect.top;
          if (
            Math.hypot(x - touchStartPosRef.current.x, y - touchStartPosRef.current.y) > 10
          ) {
            clearLongPress();
          }
          movePointerAt(x, y);
        }
      },
      [
        candles.length,
        chartWidth,
        clearLongPress,
        finishPointer,
        movePointerAt,
        view.barSpacing,
        view.rightOffset,
        xToIndex,
      ]
    );

    const handleTouchEnd = useCallback(
      (e: React.TouchEvent<HTMLCanvasElement>) => {
        lastTouchTimeRef.current = Date.now();
        clearLongPress();

        if (pinchRef.current.active) {
          if (e.touches.length < 2) {
            pinchRef.current.active = false;
            dragRef.current.mode = null;
          }
          return;
        }

        if (e.touches.length === 0) {
          finishPointer();
          if (!draftDrawing && (!measurement || measurement.locked)) {
            setHoverState((s) => ({ ...s, inside: false }));
          }
        }
      },
      [clearLongPress, draftDrawing, finishPointer, measurement]
    );

    const handleDoubleClick = useCallback(
      (e: React.MouseEvent<HTMLCanvasElement>) => {
        if (Date.now() - lastTouchTimeRef.current < 500) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        if (x > chartWidth) {
          setView((prev) => ({ ...prev, autoPrice: true }));
        }
      },
      [chartWidth]
    );

    const handleConfirmText = (e: React.FormEvent) => {
      e.preventDefault();
      if (pendingTextAnchor && textDraft.trim()) {
        const newDrawing: ChartDrawing = {
          id: `d_${Date.now()}`,
          type: 'text',
          points: [pendingTextAnchor.point],
          text: textDraft.trim(),
          color: '#e2e8f0',
        };
        commitDrawings([...drawings, newDrawing]);
      }
      setPendingTextAnchor(null);
      setTextDraft('');
      setActiveTool('select');
    };

    // Main High-DPI Canvas Render Loop
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(size.width * dpr);
      canvas.height = Math.floor(size.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Background
      ctx.fillStyle = '#0a0b0e';
      ctx.fillRect(0, 0, size.width, size.height);

      const { min: minP, max: maxP } = getPriceBounds();
      const priceSpan = Math.max(0.0000001, maxP - minP);

      // 1. Subtle Grid Lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.lineWidth = 1;

      // Price ticks
      const targetPriceTicks = Math.max(5, Math.floor(chartHeight / 58));
      const rawStep = priceSpan / targetPriceTicks;
      const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
      const norm = rawStep / mag;
      const niceMult = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
      const priceStep = niceMult * mag;
      const firstTick = Math.ceil(minP / priceStep) * priceStep;

      const priceTicks: number[] = [];
      for (let p = firstTick; p <= maxP; p += priceStep) {
        priceTicks.push(p);
        const y = Math.round(priceToY(p, minP, maxP)) + 0.5;
        if (y >= 0 && y <= chartHeight) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(chartWidth, y);
          ctx.stroke();
        }
      }

      // Clip to chart plotting area for candles & overlays
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, chartWidth, chartHeight);
      ctx.clip();

      // 2. SMC Overlays (behind candles for clean legibility)
      if (candles.length > 0) {
        // 2a. Fixed Range Volume Profile (FRVP) anchored cleanly on the right of impulse leg
        if (smcVisibility.volumeProfile && analysis.volumeProfile.length > 0 && analysis.entryZone) {
          const vpAnchorBar = Math.max(candles.length + 22, analysis.vpEndIndex + 22);
          const vpRightX = indexToX(vpAnchorBar);
          const vpLeftX = indexToX(analysis.entryZone.startIndex);
          const maxBarPx = Math.max(48, Math.min(135, (vpRightX - vpLeftX) * 0.42));

          // Subtle FRVP bounding guide frame (like screenshot)
          const topY = priceToY(Math.max(analysis.entryZone.level0, analysis.entryZone.level100), minP, maxP);
          const botY = priceToY(Math.min(analysis.entryZone.level0, analysis.entryZone.level100), minP, maxP);

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
          ctx.lineWidth = 1;
          ctx.strokeRect(vpLeftX, topY, Math.max(10, vpRightX - vpLeftX), Math.max(2, botY - topY));

          // Vertical profile spine on right edge
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
          ctx.beginPath();
          ctx.moveTo(vpRightX, topY);
          ctx.lineTo(vpRightX, botY);
          ctx.stroke();

          for (const bin of analysis.volumeProfile) {
            const yTop = priceToY(bin.priceHigh, minP, maxP);
            const yBot = priceToY(bin.priceLow, minP, maxP);
            const barH = Math.max(1.5, yBot - yTop - 1);
            const barW = Math.max(2, bin.ratio * maxBarPx);

            ctx.fillStyle = bin.isPoc
              ? 'rgba(212, 179, 95, 0.92)'
              : bin.inValueArea
                ? 'rgba(212, 179, 95, 0.34)'
                : 'rgba(148, 163, 184, 0.18)';
            ctx.fillRect(vpRightX - barW, yTop, barW, barH);
          }

          // Bright gold POC accent line (matching Volume Profile screenshot)
          if (analysis.pocPrice !== null) {
            const pocY = Math.round(priceToY(analysis.pocPrice, minP, maxP)) + 0.5;
            ctx.strokeStyle = 'rgba(232, 200, 108, 0.92)';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(vpRightX - maxBarPx - 4, pocY);
            ctx.lineTo(vpRightX, pocY);
            ctx.stroke();
            ctx.lineWidth = 1;
          }
        }

        // 2b. Entry Zone (customizable Fibonacci retracement levels & 0 anchor line)
        if (smcVisibility.entryZone && analysis.entryZone) {
          const ez = analysis.entryZone;
          const xStart = indexToX(ez.startIndex);
          const xEnd = indexToX(Math.max(candles.length + 22, analysis.vpEndIndex + 22));
          const y67 = priceToY(ez.level67, minP, maxP);
          const y75 = priceToY(ez.level75, minP, maxP);
          const y0 = priceToY(ez.level0, minP, maxP);

          // Subtle golden fill between fib1 and fib2
          ctx.fillStyle = 'rgba(212, 179, 95, 0.07)';
          ctx.fillRect(xStart, Math.min(y67, y75), Math.max(0, xEnd - xStart), Math.abs(y67 - y75));

          // Golden entry level lines
          ctx.strokeStyle = 'rgba(212, 179, 95, 0.78)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(xStart, Math.round(y75) + 0.5);
          ctx.lineTo(xEnd, Math.round(y75) + 0.5);
          ctx.moveTo(xStart, Math.round(y67) + 0.5);
          ctx.lineTo(xEnd, Math.round(y67) + 0.5);
          ctx.stroke();

          // 0 anchor line
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
          ctx.beginPath();
          ctx.moveTo(indexToX(analysis.vpStartIndex), Math.round(y0) + 0.5);
          ctx.lineTo(xEnd, Math.round(y0) + 0.5);
          ctx.stroke();

          // Right-side clean framed fib badges (like Screenshot 6) + 0 label
          const drawFibBadge = (label: string, yPos: number) => {
            ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
            const tw = ctx.measureText(label).width;
            const bw = tw + 10;
            const bh = 16;
            const bx = xEnd + 5;
            const by = yPos - bh / 2;
            ctx.fillStyle = 'rgba(212, 179, 95, 0.12)';
            ctx.fillRect(bx, by, bw, bh);
            ctx.strokeStyle = 'rgba(212, 179, 95, 0.5)';
            ctx.lineWidth = 0.8;
            ctx.strokeRect(bx, by, bw, bh);
            ctx.fillStyle = '#e5c87b';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, bx + bw / 2, yPos + 0.5);
          };

          drawFibBadge(String(Number(ez.fib2.toFixed(3))), y75);
          drawFibBadge(String(Number(ez.fib1.toFixed(3))), y67);

          ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#94a3b8';
          ctx.fillText('0', xEnd + 6, y0);
        }

        // 2c. Imbalance / Fair Value Gaps (FVG)
        if (smcVisibility.fvg && analysis.fvgs.length > 0) {
          for (const fvg of analysis.fvgs) {
            const x1 = indexToX(fvg.startIndex);
            const x2 = indexToX(Math.min(candles.length + 2, fvg.endIndex));
            const yTop = priceToY(fvg.top, minP, maxP);
            const yBot = priceToY(fvg.bottom, minP, maxP);
            const w = Math.max(view.barSpacing * 1.4, x2 - x1);
            const h = Math.max(2, yBot - yTop);

            ctx.fillStyle = fvg.mitigated
              ? 'rgba(148, 163, 184, 0.07)'
              : fvg.direction === 'bearish'
                ? 'rgba(148, 163, 184, 0.16)'
                : 'rgba(16, 185, 129, 0.12)';
            ctx.strokeStyle = fvg.mitigated
              ? 'rgba(148, 163, 184, 0.18)'
              : fvg.direction === 'bearish'
                ? 'rgba(148, 163, 184, 0.35)'
                : 'rgba(16, 185, 129, 0.35)';
            ctx.lineWidth = 1;
            ctx.fillRect(x1, yTop, w, h);
            ctx.strokeRect(x1, yTop, w, h);
          }
        }
      }

      // 3. Candlesticks
      const candleBodyW = Math.max(1.5, Math.min(20, view.barSpacing * 0.66));
      const firstBar = Math.max(0, Math.floor(xToIndex(0)) - 2);
      const lastBar = Math.min(candles.length - 1, Math.ceil(xToIndex(chartWidth)) + 2);

      const bullFill = candlePalette === 'gold' ? '#d4b35f' : '#10b981';
      const bullStroke = candlePalette === 'gold' ? '#e6c97a' : '#34d399';
      const bearFill = candlePalette === 'gold' ? '#3a414f' : '#ef4444';
      const bearStroke = candlePalette === 'gold' ? '#647087' : '#f87171';

      for (let i = firstBar; i <= lastBar; i++) {
        const c = candles[i];
        if (!c) continue;
        const x = indexToX(i);
        const yOpen = priceToY(c.open, minP, maxP);
        const yClose = priceToY(c.close, minP, maxP);
        const yHigh = priceToY(c.high, minP, maxP);
        const yLow = priceToY(c.low, minP, maxP);

        const isBull = c.close >= c.open;
        const wickX = Math.round(x) + 0.5;

        // Wick
        ctx.strokeStyle = isBull ? bullStroke : bearStroke;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(wickX, yHigh);
        ctx.lineTo(wickX, yLow);
        ctx.stroke();

        // Body
        const bodyTop = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
        ctx.fillStyle = isBull ? bullFill : bearFill;
        ctx.fillRect(x - candleBodyW / 2, bodyTop, candleBodyW, bodyH);

        if (candleBodyW >= 3) {
          ctx.strokeStyle = isBull ? bullStroke : bearStroke;
          ctx.lineWidth = 0.8;
          ctx.strokeRect(x - candleBodyW / 2, bodyTop, candleBodyW, bodyH);
        }
      }

      // 4. SMC Structure Lines (BOS, LQ) & Swing Markers (on top of candles)
      if (smcVisibility.swings && analysis.swings.length > 0) {
        ctx.fillStyle = 'rgba(186, 196, 214, 0.72)';
        for (const sw of analysis.swings) {
          if (sw.index < firstBar || sw.index > lastBar) continue;
          const x = indexToX(sw.index);
          const y = priceToY(sw.price, minP, maxP);
          ctx.beginPath();
          if (sw.type === 'high') {
            ctx.moveTo(x, y - 4);
            ctx.lineTo(x - 3, y - 9);
            ctx.lineTo(x + 3, y - 9);
          } else {
            ctx.moveTo(x, y + 4);
            ctx.lineTo(x - 3, y + 9);
            ctx.lineTo(x + 3, y + 9);
          }
          ctx.closePath();
          ctx.fill();
        }
      }

      if (smcVisibility.structure) {
        const drawStructureLine = (line: typeof analysis.bos) => {
          if (!line) return;
          const x1 = indexToX(line.startIndex);
          const x2 = indexToX(line.endIndex);
          const y = Math.round(priceToY(line.price, minP, maxP)) + 0.5;

          ctx.strokeStyle = line.type === 'BOS' ? 'rgba(203, 213, 225, 0.72)' : 'rgba(212, 179, 95, 0.82)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();

          ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillStyle = line.type === 'BOS' ? '#cbd5e1' : '#e5c87b';
          const midX = (x1 + x2) / 2;
          const labelY = line.direction === 'bearish' && line.type === 'BOS' ? y + 11 : y - 6;
          ctx.fillText(line.type, midX, labelY);
        };

        drawStructureLine(analysis.bos);
        drawStructureLine(analysis.lq);
      }

      // 4b. Trade Plan Lines (Entry / SL / TP)
      if (smcVisibility.tradePlan && candles.length > 0) {
        const xFrom = indexToX(Math.max(0, candles.length - 18));
        const drawPlanLine = (price: number, label: string, color: string) => {
          const y = Math.round(priceToY(price, minP, maxP)) + 0.5;
          ctx.strokeStyle = color;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(xFrom, y);
          ctx.lineTo(chartWidth, y);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillStyle = color;
          ctx.fillText(`${label} ${formatChartPrice(price)}`, xFrom + 4, y - 5);
        };
        drawPlanLine(analysis.suggestedEntry, 'ENTRY', '#d4b35f');
        drawPlanLine(analysis.suggestedStop, 'STOP', '#ef4444');
        drawPlanLine(analysis.suggestedTarget, 'TARGET', '#10b981');
      }

      // 4c. Subtle Divergence Price-Side Connector Lines (mirrors RSI Divergente below)
      if (smcVisibility.rsiDivergence && analysis.rsiDivergences.length > 0) {
        for (const div of analysis.rsiDivergences) {
          if (div.endIndex < firstBar - 5 || div.startIndex > lastBar + 5) continue;
          const x1 = indexToX(div.startIndex);
          const x2 = indexToX(div.endIndex);
          const y1 = priceToY(div.startPrice, minP, maxP);
          const y2 = priceToY(div.endPrice, minP, maxP);
          const isBull = div.type === 'bullish';

          ctx.strokeStyle = isBull ? 'rgba(16, 185, 129, 0.78)' : 'rgba(239, 68, 68, 0.78)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // 5. User Drawings (+ draft drawing)
      const allDrawings = draftDrawing ? [...drawings, draftDrawing] : drawings;
      for (const d of allDrawings) {
        const isSelected = d.id === selectedDrawingId;
        ctx.strokeStyle = isSelected ? '#60a5fa' : d.color;
        ctx.fillStyle = isSelected ? '#60a5fa' : d.color;
        ctx.lineWidth = isSelected ? 2 : 1.5;

        if (d.type === 'hline' && d.points[0]) {
          const y = Math.round(priceToY(d.points[0].price, minP, maxP)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(chartWidth, y);
          ctx.stroke();

          ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'right';
          ctx.fillText(formatChartPrice(d.points[0].price), chartWidth - 6, y - 5);
        } else if (d.type === 'trendline' && d.points.length >= 2) {
          const x1 = indexToX(d.points[0].index);
          const y1 = priceToY(d.points[0].price, minP, maxP);
          const x2 = indexToX(d.points[1].index);
          const y2 = priceToY(d.points[1].price, minP, maxP);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          // Endpoints
          for (const [px, py] of [
            [x1, y1],
            [x2, y2],
          ]) {
            ctx.beginPath();
            ctx.arc(px, py, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (d.type === 'ray' && d.points.length >= 2) {
          const x1 = indexToX(d.points[0].index);
          const y1 = priceToY(d.points[0].price, minP, maxP);
          const x2 = indexToX(d.points[1].index);
          const y2 = priceToY(d.points[1].price, minP, maxP);
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.hypot(dx, dy);
          if (len > 1) {
            const extX = x1 + (dx / len) * 2400;
            const extY = y1 + (dy / len) * 2400;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(extX, extY);
            ctx.stroke();
          }
        } else if (d.type === 'rect' && d.points.length >= 2) {
          const x1 = indexToX(d.points[0].index);
          const y1 = priceToY(d.points[0].price, minP, maxP);
          const x2 = indexToX(d.points[1].index);
          const y2 = priceToY(d.points[1].price, minP, maxP);
          const rx = Math.min(x1, x2);
          const ry = Math.min(y1, y2);
          const rw = Math.abs(x2 - x1);
          const rh = Math.abs(y2 - y1);
          ctx.fillStyle = isSelected ? 'rgba(96, 165, 250, 0.2)' : 'rgba(61, 139, 255, 0.12)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeRect(rx, ry, rw, rh);

          if (isSelected) {
            const handles: Array<[number, number]> = [
              [rx, ry],
              [rx + rw, ry],
              [rx, ry + rh],
              [rx + rw, ry + rh],
              [rx + rw / 2, ry],
              [rx + rw / 2, ry + rh],
              [rx, ry + rh / 2],
              [rx + rw, ry + rh / 2],
            ];
            for (const [hx, hy] of handles) {
              ctx.fillStyle = '#0a0b0e';
              ctx.strokeStyle = '#60a5fa';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.arc(hx, hy, 3.8, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        } else if (d.type === 'fib' && d.points.length >= 2) {
          const x1 = indexToX(d.points[0].index);
          const x2 = indexToX(d.points[1].index);
          const p1 = d.points[0].price;
          const p2 = d.points[1].price;
          const leftX = Math.min(x1, x2);
          const rightX = Math.max(x1, x2);
          const span = p2 - p1;

          ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'left';

          for (const lvl of FIB_LEVELS) {
            const p = p2 - span * lvl;
            const y = Math.round(priceToY(p, minP, maxP)) + 0.5;
            const isGolden = lvl === 0.67 || lvl === 0.75 || lvl === 0.618;
            ctx.strokeStyle = isGolden ? 'rgba(212, 179, 95, 0.85)' : 'rgba(148, 163, 184, 0.45)';
            ctx.lineWidth = isGolden ? 1.2 : 1;
            ctx.beginPath();
            ctx.moveTo(leftX, y);
            ctx.lineTo(rightX, y);
            ctx.stroke();

            ctx.fillStyle = isGolden ? '#e5c87b' : '#94a3b8';
            ctx.fillText(`${lvl} (${formatChartPrice(p)})`, rightX + 4, y + 3);
          }
        } else if (d.type === 'brush' && d.points.length > 1) {
          ctx.beginPath();
          d.points.forEach((pt, idx) => {
            const px = indexToX(pt.index);
            const py = priceToY(pt.price, minP, maxP);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
        } else if (d.type === 'text' && d.points[0] && d.text) {
          const px = indexToX(d.points[0].index);
          const py = priceToY(d.points[0].price, minP, maxP);
          ctx.font = '600 12px Helvetica Neue, Arial, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const textW = ctx.measureText(d.text).width;
          ctx.fillStyle = 'rgba(18, 20, 26, 0.9)';
          ctx.fillRect(px - 6, py - 11, textW + 12, 22);
          ctx.strokeStyle = isSelected ? '#60a5fa' : 'rgba(255,255,255,0.18)';
          ctx.strokeRect(px - 6, py - 11, textW + 12, 22);
          ctx.fillStyle = '#f1f5f9';
          ctx.fillText(d.text, px, py);
        } else if ((d.type === 'longPos' || d.type === 'shortPos') && d.points.length >= 3) {
          const isLong = d.type === 'longPos';
          const entry = d.points[0].price;
          const target = d.points[1].price;
          const stop = d.points[2].price;
          const x1 = indexToX(d.points[0].index);
          const x2 = indexToX(d.points[1].index);
          const leftX = Math.min(x1, x2);
          const rightX = Math.max(x1, x2);
          const boxW = Math.max(24, rightX - leftX);
          const midX = leftX + boxW / 2;

          const yEntry = priceToY(entry, minP, maxP);
          const yTarget = priceToY(target, minP, maxP);
          const yStop = priceToY(stop, minP, maxP);

          // Profit zone (Entry <-> Target)
          const profitTop = Math.min(yEntry, yTarget);
          const profitH = Math.max(1, Math.abs(yEntry - yTarget));
          ctx.fillStyle = isSelected ? 'rgba(16, 185, 129, 0.24)' : 'rgba(16, 185, 129, 0.17)';
          ctx.fillRect(leftX, profitTop, boxW, profitH);

          // Risk zone (Entry <-> Stop)
          const riskTop = Math.min(yEntry, yStop);
          const riskH = Math.max(1, Math.abs(yEntry - yStop));
          ctx.fillStyle = isSelected ? 'rgba(239, 68, 68, 0.24)' : 'rgba(239, 68, 68, 0.17)';
          ctx.fillRect(leftX, riskTop, boxW, riskH);

          // Target border line
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = isSelected ? 1.8 : 1.3;
          ctx.beginPath();
          ctx.moveTo(leftX, yTarget);
          ctx.lineTo(rightX, yTarget);
          ctx.stroke();

          // Stop border line
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = isSelected ? 1.8 : 1.3;
          ctx.beginPath();
          ctx.moveTo(leftX, yStop);
          ctx.lineTo(rightX, yStop);
          ctx.stroke();

          // Entry horizontal line
          ctx.strokeStyle = isSelected ? '#60a5fa' : '#94a3b8';
          ctx.lineWidth = isSelected ? 1.6 : 1.2;
          ctx.beginPath();
          ctx.moveTo(leftX, yEntry);
          ctx.lineTo(rightX, yEntry);
          ctx.stroke();

          // Subtle vertical side edges when selected
          if (isSelected) {
            const boxTop = Math.min(yTarget, yStop, yEntry);
            const boxBot = Math.max(yTarget, yStop, yEntry);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(leftX, boxTop);
            ctx.lineTo(leftX, boxBot);
            ctx.moveTo(rightX, boxTop);
            ctx.lineTo(rightX, boxBot);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          // Calculate Risk/Reward metrics
          const targetDiff = Math.abs(target - entry);
          const stopDiff = Math.abs(entry - stop);
          const targetPct = entry > 0 ? (targetDiff / entry) * 100 : 0;
          const stopPct = entry > 0 ? (stopDiff / entry) * 100 : 0;
          const rr = stopDiff > 0 ? targetDiff / stopDiff : 0;

          const drawPosBadge = (
            text: string,
            anchorY: number,
            bg: string,
            border: string,
            textColor: string
          ) => {
            ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
            const tw = ctx.measureText(text).width;
            const bw = tw + 12;
            const bh = 18;
            const bx = Math.max(4, Math.min(chartWidth - bw - 4, midX - bw / 2));
            const by = Math.max(4, Math.min(chartHeight - bh - 4, anchorY - bh / 2));
            ctx.fillStyle = bg;
            ctx.strokeStyle = border;
            ctx.lineWidth = 1;
            ctx.fillRect(bx, by, bw, bh);
            ctx.strokeRect(bx, by, bw, bh);
            ctx.fillStyle = textColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, bx + bw / 2, by + bh / 2 + 0.5);
          };

          const targetLabel = `Alvo: +${targetPct.toFixed(2)}% (${formatChartPrice(target)})`;
          const stopLabel = `Stop: -${stopPct.toFixed(2)}% (${formatChartPrice(stop)})`;
          const entryLabel = `${isLong ? 'LONG' : 'SHORT'} · R:R ${rr.toFixed(2)} · ${formatChartPrice(entry)}`;

          // Position Target & Stop pills outside their outer borders (like TradingView)
          const targetBadgeY = isLong ? yTarget - 13 : yTarget + 13;
          const stopBadgeY = isLong ? yStop + 13 : yStop - 13;

          drawPosBadge(targetLabel, targetBadgeY, '#0c271f', '#10b981', '#34d399');
          drawPosBadge(stopLabel, stopBadgeY, '#2a1216', '#ef4444', '#f87171');
          drawPosBadge(
            entryLabel,
            yEntry,
            '#151922',
            isSelected ? '#60a5fa' : '#475569',
            '#f8fafc'
          );

          // Interactive handle circles when selected
          if (isSelected) {
            const drawHandle = (hx: number, hy: number, stroke: string) => {
              ctx.fillStyle = '#0a0b0e';
              ctx.strokeStyle = stroke;
              ctx.lineWidth = 1.8;
              ctx.beginPath();
              ctx.arc(hx, hy, 4.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            };
            drawHandle(leftX, yTarget, '#10b981');
            drawHandle(leftX, yStop, '#ef4444');
            drawHandle(leftX, yEntry, '#60a5fa');
            drawHandle(rightX, yEntry, '#60a5fa');
          }
        }
      }

      // 5b. Ruler / Measurement Tool Overlay (% change, price diff, bars & duration)
      if (measurement) {
        const x1 = indexToX(measurement.start.index);
        const y1 = priceToY(measurement.start.price, minP, maxP);
        const x2 = indexToX(measurement.end.index);
        const y2 = priceToY(measurement.end.price, minP, maxP);

        const priceDiff = measurement.end.price - measurement.start.price;
        const pctDiff =
          measurement.start.price > 0 ? (priceDiff / measurement.start.price) * 100 : 0;
        const isUp = priceDiff >= 0;
        const barsCount = Math.abs(Math.round(measurement.end.index - measurement.start.index));
        const durationText = formatMeasureDuration(barsCount * getIntervalSeconds(interval));

        const rectX = Math.min(x1, x2);
        const rectY = Math.min(y1, y2);
        const rectW = Math.max(1, Math.abs(x2 - x1));
        const rectH = Math.max(1, Math.abs(y2 - y1));

        const boxFill = isUp ? 'rgba(16, 185, 129, 0.16)' : 'rgba(239, 68, 68, 0.16)';
        const boxStroke = isUp ? '#10b981' : '#ef4444';

        // Shaded rectangle
        ctx.fillStyle = boxFill;
        ctx.strokeStyle = boxStroke;
        ctx.lineWidth = 1.2;
        ctx.fillRect(rectX, rectY, rectW, rectH);
        ctx.strokeRect(rectX, rectY, rectW, rectH);

        // Center directional cross lines inside measurement box
        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2;
        ctx.strokeStyle = isUp ? 'rgba(16, 185, 129, 0.65)' : 'rgba(239, 68, 68, 0.65)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(midX, y1);
        ctx.lineTo(midX, y2);
        ctx.moveTo(x1, midY);
        ctx.lineTo(x2, midY);
        ctx.stroke();

        // Vertical arrow head pointing to end price
        const arrowDirY = y2 <= y1 ? -1 : 1;
        ctx.fillStyle = boxStroke;
        ctx.beginPath();
        ctx.moveTo(midX, y2);
        ctx.lineTo(midX - 4, y2 - arrowDirY * 6);
        ctx.lineTo(midX + 4, y2 - arrowDirY * 6);
        ctx.closePath();
        ctx.fill();

        // Info tooltip box
        const sign = priceDiff >= 0 ? '+' : '-';
        const line1 = `${sign}${Math.abs(pctDiff).toFixed(2)}%  (${sign}${formatChartPrice(Math.abs(priceDiff))})`;
        const line2 = `${barsCount} ${barsCount === 1 ? 'vela' : 'velas'} · ${durationText}`;

        ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        const w1 = ctx.measureText(line1).width;
        ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const w2 = ctx.measureText(line2).width;

        const cardW = Math.max(w1, w2) + 20;
        const cardH = 38;
        const cardX = Math.max(6, Math.min(chartWidth - cardW - 6, midX - cardW / 2));
        const cardY = isUp
          ? Math.max(6, rectY - cardH - 8)
          : Math.min(chartHeight - cardH - 6, rectY + rectH + 8);

        ctx.fillStyle = isUp ? '#0d261e' : '#2a1215';
        ctx.strokeStyle = boxStroke;
        ctx.lineWidth = 1;
        ctx.fillRect(cardX, cardY, cardW, cardH);
        ctx.strokeRect(cardX, cardY, cardW, cardH);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = isUp ? '#34d399' : '#f87171';
        ctx.fillText(line1, cardX + cardW / 2, cardY + 13);

        ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(line2, cardX + cardW / 2, cardY + 27);
      }

      // 6. Live Last Price Dashed Line
      if (candles.length > 0) {
        const lastC = candles[candles.length - 1];
        const yLive = Math.round(priceToY(lastC.close, minP, maxP)) + 0.5;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, yLive);
        ctx.lineTo(chartWidth, yLive);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 7. Replay Pick Cursor Guide OR Normal Crosshair
      if (hoverState.inside) {
        if (replayPickMode) {
          const snapX = Math.round(indexToX(Math.max(0, Math.min(candles.length - 1, hoverState.barIndex)))) + 0.5;
          ctx.fillStyle = 'rgba(212, 179, 95, 0.08)';
          ctx.fillRect(snapX, 0, chartWidth - snapX, chartHeight);
          ctx.strokeStyle = '#d4b35f';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(snapX, 0);
          ctx.lineTo(snapX, chartHeight);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(hoverState.x) + 0.5, 0);
          ctx.lineTo(Math.round(hoverState.x) + 0.5, chartHeight);
          if (hoverState.y <= chartHeight) {
            ctx.moveTo(0, Math.round(hoverState.y) + 0.5);
            ctx.lineTo(chartWidth, Math.round(hoverState.y) + 0.5);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      ctx.restore(); // End main chart clip

      // ======================================================
      // 7b. BOTTOM SUB-PANE: RSI (14) DIVERGENTE
      // ======================================================
      const rsiToY = (val: number) =>
        rsiTop + 16 + ((100 - Math.max(0, Math.min(100, val))) / 100) * Math.max(20, rsiPaneHeight - 28);

      if (smcVisibility.rsiDivergence && rsiPaneHeight > 0) {
        // Sub-pane background & top divider
        ctx.fillStyle = '#090a0d';
        ctx.fillRect(0, rsiTop, size.width, rsiPaneHeight);

        ctx.strokeStyle = '#242731';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, rsiTop + 0.5);
        ctx.lineTo(size.width, rsiTop + 0.5);
        ctx.stroke();

        ctx.save();
        ctx.beginPath();
        ctx.rect(0, rsiTop + 1, chartWidth, rsiPaneHeight - 1);
        ctx.clip();

        const y70 = Math.round(rsiToY(70)) + 0.5;
        const y50 = Math.round(rsiToY(50)) + 0.5;
        const y30 = Math.round(rsiToY(30)) + 0.5;

        // 30-70 neutral RSI band
        ctx.fillStyle = 'rgba(139, 92, 246, 0.055)';
        ctx.fillRect(0, y70, chartWidth, y30 - y70);

        // 70 / 50 / 30 reference lines
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.28)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y70);
        ctx.lineTo(chartWidth, y70);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
        ctx.beginPath();
        ctx.moveTo(0, y50);
        ctx.lineTo(chartWidth, y50);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(16, 185, 129, 0.28)';
        ctx.beginPath();
        ctx.moveTo(0, y30);
        ctx.lineTo(chartWidth, y30);
        ctx.stroke();
        ctx.setLineDash([]);

        // RSI(14) curve
        const rsiArr = analysis.rsiSeries || [];
        if (rsiArr.length > 0) {
          ctx.strokeStyle = '#a78bfa';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          let started = false;
          for (let i = Math.max(0, firstBar - 2); i <= Math.min(rsiArr.length - 1, lastBar + 2); i++) {
            const rv = rsiArr[i];
            if (rv === null || rv === undefined) continue;
            const px = indexToX(i);
            const py = rsiToY(rv);
            if (!started) {
              ctx.moveTo(px, py);
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
          }
          ctx.stroke();
        }

        // RSI Divergence Lines + Pivot Dots + Bull/Bear Badges
        if (analysis.rsiDivergences && analysis.rsiDivergences.length > 0) {
          for (const div of analysis.rsiDivergences) {
            if (div.endIndex < firstBar - 5 || div.startIndex > lastBar + 5) continue;
            const x1 = indexToX(div.startIndex);
            const y1 = rsiToY(div.startRsi);
            const x2 = indexToX(div.endIndex);
            const y2 = rsiToY(div.endRsi);

            const isBull = div.type === 'bullish';
            const strokeColor = isBull ? '#10b981' : '#ef4444';

            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();

            // Anchor dots
            ctx.fillStyle = strokeColor;
            for (const [dx, dy] of [
              [x1, y1],
              [x2, y2],
            ]) {
              ctx.beginPath();
              ctx.arc(dx, dy, 2.8, 0, Math.PI * 2);
              ctx.fill();
            }

            // Pill badge at second pivot
            ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';
            const tw = ctx.measureText(div.label).width;
            const bw = tw + 8;
            const bh = 14;
            const bx = x2 - bw / 2;
            const by = isBull
              ? Math.min(rsiTop + rsiPaneHeight - bh - 2, y2 + 5)
              : Math.max(rsiTop + 3, y2 - bh - 5);

            ctx.fillStyle = isBull ? 'rgba(16, 185, 129, 0.22)' : 'rgba(239, 68, 68, 0.22)';
            ctx.fillRect(bx, by, bw, bh);
            ctx.strokeStyle = isBull ? 'rgba(16, 185, 129, 0.7)' : 'rgba(239, 68, 68, 0.7)';
            ctx.lineWidth = 0.8;
            ctx.strokeRect(bx, by, bw, bh);

            ctx.fillStyle = isBull ? '#34d399' : '#f87171';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(div.label, bx + bw / 2, by + bh / 2 + 0.5);
          }
        }

        // Synced Crosshair inside RSI Pane
        if (hoverState.inside && !replayPickMode) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(hoverState.x) + 0.5, rsiTop);
          ctx.lineTo(Math.round(hoverState.x) + 0.5, timeAxisTop);
          if (hoverState.y > rsiTop && hoverState.y <= timeAxisTop) {
            ctx.moveTo(0, Math.round(hoverState.y) + 0.5);
            ctx.lineTo(chartWidth, Math.round(hoverState.y) + 0.5);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }

        ctx.restore(); // End RSI pane clip

        // RSI Pane Right Axis Labels (70, 50, 30)
        ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = '#737988';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('70.00', chartWidth + 8, y70);
        ctx.fillText('50.00', chartWidth + 8, y50);
        ctx.fillText('30.00', chartWidth + 8, y30);

        // Live RSI Pill on Right Axis
        const lastRsiVal =
          rsiArr.length > 0 ? rsiArr[rsiArr.length - 1] : null;
        if (lastRsiVal !== null && lastRsiVal !== undefined) {
          const yLastRsi = rsiToY(lastRsiVal);
          const pillBg =
            lastRsiVal >= 70 ? '#7f1d1d' : lastRsiVal <= 30 ? '#064e3b' : '#2e2747';
          const pillTxt =
            lastRsiVal >= 70 ? '#fca5a5' : lastRsiVal <= 30 ? '#6ee7b7' : '#ddd6fe';
          ctx.fillStyle = pillBg;
          ctx.fillRect(chartWidth + 1, yLastRsi - 9, PRICE_AXIS_WIDTH - 2, 18);
          ctx.fillStyle = pillTxt;
          ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillText(lastRsiVal.toFixed(2), chartWidth + 8, yLastRsi);
        }

        // Crosshair RSI value badge when hovering inside RSI pane
        if (hoverState.inside && !replayPickMode && hoverState.y > rsiTop && hoverState.y <= timeAxisTop) {
          const normRsi =
            100 - ((hoverState.y - (rsiTop + 16)) / Math.max(20, rsiPaneHeight - 28)) * 100;
          const clampedRsi = Math.max(0, Math.min(100, normRsi));
          ctx.fillStyle = '#3d8bff';
          ctx.fillRect(chartWidth + 1, hoverState.y - 9, PRICE_AXIS_WIDTH - 2, 18);
          ctx.fillStyle = '#ffffff';
          ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillText(clampedRsi.toFixed(2), chartWidth + 8, hoverState.y);
        }

        // Top-left RSI Pane Legend Overlay
        const hoveredRsi =
          hoverState.inside &&
          hoverState.barIndex >= 0 &&
          hoverState.barIndex < rsiArr.length &&
          rsiArr[hoverState.barIndex] !== null
            ? rsiArr[hoverState.barIndex]
            : lastRsiVal;
        const latestDiv =
          analysis.rsiDivergences.length > 0
            ? analysis.rsiDivergences[analysis.rsiDivergences.length - 1]
            : null;

        ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText('RSI (14) · Divergente', 10, rsiTop + 6);
        if (hoveredRsi !== null && hoveredRsi !== undefined) {
          ctx.fillStyle =
            hoveredRsi >= 70 ? '#f87171' : hoveredRsi <= 30 ? '#34d399' : '#c4b5fd';
          ctx.fillText(hoveredRsi.toFixed(2), 146, rsiTop + 6);
        }
        if (latestDiv) {
          const isBull = latestDiv.type === 'bullish';
          ctx.fillStyle = isBull ? '#34d399' : '#f87171';
          ctx.fillText(`Última: ${latestDiv.label}`, 196, rsiTop + 6);
        }
      }

      // 8. Axis Borders
      ctx.strokeStyle = '#1e2028';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(chartWidth + 0.5, 0);
      ctx.lineTo(chartWidth + 0.5, size.height);
      ctx.moveTo(0, timeAxisTop + 0.5);
      ctx.lineTo(size.width, timeAxisTop + 0.5);
      ctx.stroke();

      // 9. Right Price Axis Labels
      ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#737988';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const p of priceTicks) {
        const y = priceToY(p, minP, maxP);
        if (y > 10 && y < chartHeight - 10) {
          ctx.fillText(formatChartPrice(p), chartWidth + 8, y);
        }
      }

      // Live Price Pill on Right Axis
      if (candles.length > 0) {
        const lastC = candles[candles.length - 1];
        const yLive = priceToY(lastC.close, minP, maxP);
        if (yLive >= 8 && yLive <= chartHeight - 8) {
          ctx.fillStyle = '#2b303b';
          ctx.fillRect(chartWidth + 1, yLive - 10, PRICE_AXIS_WIDTH - 2, 20);
          ctx.fillStyle = '#f8fafc';
          ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillText(formatChartPrice(lastC.close), chartWidth + 8, yLive);
        }
      }

      // Selected Long / Short Position Price Pills on Right Axis
      if (selectedDrawingId) {
        const selPos = drawings.find(
          (d) =>
            d.id === selectedDrawingId &&
            (d.type === 'longPos' || d.type === 'shortPos') &&
            d.points.length >= 3
        );
        if (selPos) {
          const drawAxisTag = (p: number, bg: string, txt: string) => {
            const yTag = priceToY(p, minP, maxP);
            if (yTag < 8 || yTag > chartHeight - 8) return;
            ctx.fillStyle = bg;
            ctx.fillRect(chartWidth + 1, yTag - 9, PRICE_AXIS_WIDTH - 2, 18);
            ctx.fillStyle = txt;
            ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(formatChartPrice(p), chartWidth + 8, yTag);
          };
          drawAxisTag(selPos.points[1].price, '#065f46', '#d1fae5');
          drawAxisTag(selPos.points[2].price, '#7f1d1d', '#fee2e2');
          drawAxisTag(selPos.points[0].price, '#334155', '#f8fafc');
        }
      }

      // Crosshair Price Badge (only when hovering in main candlestick pane)
      if (hoverState.inside && !replayPickMode && hoverState.y <= chartHeight) {
        const yH = hoverState.y;
        ctx.fillStyle = '#3d8bff';
        ctx.fillRect(chartWidth + 1, yH - 10, PRICE_AXIS_WIDTH - 2, 20);
        ctx.fillStyle = '#ffffff';
        ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(formatChartPrice(hoverState.price), chartWidth + 8, yH);
      }

      // 10. Bottom Time Axis Labels
      if (candles.length > 0) {
        const minLabelGapPx = 74;
        const barStep = Math.max(1, Math.ceil(minLabelGapPx / view.barSpacing));
        const startIdx = Math.max(0, Math.floor(xToIndex(0) / barStep) * barStep);
        const endIdx = Math.ceil(xToIndex(chartWidth));
        const intervalSec = getIntervalSeconds(interval);
        const lastCandle = candles[candles.length - 1];

        ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = '#737988';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let idx = startIdx; idx <= endIdx; idx += barStep) {
          const x = indexToX(idx);
          if (x < 28 || x > chartWidth - 28) continue;
          const ts =
            idx >= 0 && idx < candles.length
              ? candles[idx].time
              : lastCandle.time + (idx - (candles.length - 1)) * intervalSec;
          ctx.fillText(formatAxisTime(ts, interval), x, timeAxisTop + TIME_AXIS_HEIGHT / 2);
        }

        // Crosshair Time Badge
        if (hoverState.inside) {
          const clampedIdx = hoverState.barIndex;
          const ts =
            clampedIdx >= 0 && clampedIdx < candles.length
              ? candles[clampedIdx].time
              : lastCandle.time + (clampedIdx - (candles.length - 1)) * intervalSec;
          const label = formatCrosshairTime(ts);
          const boxW = 92;
          const boxX = Math.max(2, Math.min(chartWidth - boxW - 2, hoverState.x - boxW / 2));
          ctx.fillStyle = '#2b303b';
          ctx.fillRect(boxX, timeAxisTop + 3, boxW, TIME_AXIS_HEIGHT - 6);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(label, boxX + boxW / 2, timeAxisTop + TIME_AXIS_HEIGHT / 2);
        }
      }

      // UTC-3 label bottom-right
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#737988';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('UTC-3', chartWidth + PRICE_AXIS_WIDTH / 2, timeAxisTop + TIME_AXIS_HEIGHT / 2);
    }, [
      analysis,
      candlePalette,
      candles,
      chartHeight,
      chartWidth,
      draftDrawing,
      drawings,
      getPriceBounds,
      hoverState,
      indexToX,
      interval,
      measurement,
      priceToY,
      replayPickMode,
      rsiPaneHeight,
      rsiTop,
      selectedDrawingId,
      size.height,
      size.width,
      smcVisibility,
      timeAxisTop,
      view.barSpacing,
      xToIndex,
    ]);

    const hoveredCandle =
      hoverState.inside && hoverState.barIndex >= 0 && hoverState.barIndex < candles.length
        ? candles[hoverState.barIndex]
        : candles[candles.length - 1];

    const LongPositionIcon = (
      <svg className="w-4 h-4" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4">
        <circle cx="3.2" cy="3.5" r="1.5" />
        <line x1="4.8" y1="3.5" x2="15.5" y2="3.5" />
        <path d="M8.1 6.2V10.1H11.1" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.35" />
        <line x1="3.2" y1="12" x2="15.5" y2="12" />
        <circle cx="3.2" cy="15" r="1.5" />
        <line x1="4.8" y1="15" x2="15.5" y2="15" />
      </svg>
    );

    const ShortPositionIcon = (
      <svg className="w-4 h-4" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4">
        <circle cx="3.2" cy="3" r="1.5" />
        <line x1="4.8" y1="3" x2="15.5" y2="3" />
        <line x1="3.2" y1="6" x2="15.5" y2="6" />
        <path
          d="M11 8.4C10.5 7.9 9.7 7.8 9 8C8.3 8.2 8.1 8.8 8.6 9.3C9.1 9.7 10.5 9.8 10.9 10.3C11.4 10.9 11 11.7 10 11.8C9.2 11.9 8.5 11.6 8.1 11.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.3"
        />
        <circle cx="3.2" cy="14.5" r="1.5" />
        <line x1="4.8" y1="14.5" x2="15.5" y2="14.5" />
      </svg>
    );

    const tools: Array<{ id: DrawingTool; label: string; icon: React.ReactNode }> = [
      { id: 'select', label: 'Cursor / Mover', icon: <MousePointer2 className="w-3.5 h-3.5" /> },
      { id: 'measure', label: 'Régua (Medir % e Velas · Shift+Clique)', icon: <Ruler className="w-3.5 h-3.5" /> },
      { id: 'longPos', label: 'Long Position (Simular Compra / R:R)', icon: LongPositionIcon },
      { id: 'shortPos', label: 'Short Position (Simular Venda / R:R)', icon: ShortPositionIcon },
      { id: 'trendline', label: 'Linha de Tendência', icon: <TrendingUp className="w-3.5 h-3.5" /> },
      { id: 'hline', label: 'Linha Horizontal', icon: <Minus className="w-3.5 h-3.5" /> },
      { id: 'ray', label: 'Raio', icon: <MoveUpRight className="w-3.5 h-3.5" /> },
      { id: 'rect', label: 'Retângulo / Zona', icon: <Square className="w-3.5 h-3.5" /> },
      { id: 'fib', label: 'Fibonacci (0.67-0.75)', icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
      { id: 'brush', label: 'Pincel Livre', icon: <Pencil className="w-3.5 h-3.5" /> },
      { id: 'text', label: 'Texto', icon: <Type className="w-3.5 h-3.5" /> },
    ];

    return (
      <div className="relative flex-1 w-full min-h-[480px] lg:min-h-0 bg-[#0a0b0e] rounded-xl border border-border overflow-hidden select-none flex flex-row">
        {/* Left Vertical Drawing Toolbar Rail */}
        <aside className="w-11 shrink-0 h-full bg-surface/95 border-r border-border flex flex-col items-center py-2 px-1 gap-1 z-20 overflow-y-auto">
          <div className="flex flex-col items-center gap-0.5 w-full">
            {tools.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTool(t.id);
                  setDraftDrawing(null);
                  if (t.id !== 'measure') {
                    setMeasurement(null);
                  }
                }}
                title={t.label}
                className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                  activeTool === t.id
                    ? 'bg-white text-[#0a0b0e]'
                    : 'text-text-dim hover:text-white hover:bg-surface-light'
                }`}
              >
                {t.icon}
              </button>
            ))}
          </div>

          <div className="w-5 h-px bg-border my-1 shrink-0" />

          <div className="flex flex-col items-center gap-0.5 w-full">
            <button
              type="button"
              onClick={() => setMagnetOn((m) => !m)}
              title="Ímã (ajustar aos pontos OHLC)"
              className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                magnetOn
                  ? 'bg-[#d4b35f]/20 text-[#d4b35f]'
                  : 'text-text-dim hover:text-white hover:bg-surface-light'
              }`}
            >
              <Magnet className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Desfazer (Ctrl+Z)"
              className="w-8 h-8 flex items-center justify-center rounded-md text-text-dim hover:text-white hover:bg-surface-light disabled:opacity-30 transition-colors cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Refazer"
              className="w-8 h-8 flex items-center justify-center rounded-md text-text-dim hover:text-white hover:bg-surface-light disabled:opacity-30 transition-colors cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleClearDrawings}
              disabled={drawings.length === 0}
              title="Apagar todos os desenhos"
              className="w-8 h-8 flex items-center justify-center rounded-md text-text-dim hover:text-[#ef4444] hover:bg-surface-light disabled:opacity-30 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="mt-auto pt-2 flex flex-col items-center w-full">
            <button
              type="button"
              onClick={handleResetView}
              title="Auto-ajustar escala (AR)"
              className={`w-8 h-7 flex items-center justify-center rounded-md border text-[10px] font-mono font-bold transition-colors cursor-pointer ${
                view.autoPrice
                  ? 'bg-bg border-border text-text-main hover:border-accent/60'
                  : 'bg-accent/20 border-accent text-accent'
              }`}
            >
              AR
            </button>
          </div>
        </aside>

        {/* Chart Area (OHLCV Header + Canvas + Overlays) */}
        <div className="relative flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Top-left subtle OHLCV bar */}
          {hoveredCandle && (
            <div className="absolute top-3 left-3.5 z-10 pointer-events-none flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums bg-[#0a0b0e]/80 backdrop-blur-xs px-2.5 py-1 rounded border border-border/60">
              <span className="font-bold text-white">{symbol}</span>
              <span className="text-text-dim">
                O <span className="text-text-main">{formatChartPrice(hoveredCandle.open)}</span>
              </span>
              <span className="text-text-dim">
                H <span className="text-text-main">{formatChartPrice(hoveredCandle.high)}</span>
              </span>
              <span className="text-text-dim">
                L <span className="text-text-main">{formatChartPrice(hoveredCandle.low)}</span>
              </span>
              <span className="text-text-dim">
                C{' '}
                <span
                  className={
                    hoveredCandle.close >= hoveredCandle.open ? 'text-[#d4b35f]' : 'text-[#94a3b8]'
                  }
                >
                  {formatChartPrice(hoveredCandle.close)}
                </span>
              </span>
            </div>
          )}

          {/* Replay Pick Mode Banner */}
          {replayPickMode && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 bg-[#d4b35f] text-[#0a0b0e] text-xs font-bold px-3.5 py-1.5 rounded-md shadow-lg">
              Clique em qualquer candle no gráfico para iniciar o Replay
            </div>
          )}

          {/* Loading Overlay */}
          {loading && candles.length === 0 && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0a0b0e]/80 text-xs text-text-dim font-mono">
              Carregando velas de {symbol} ({interval})...
            </div>
          )}

          {/* Main Canvas Container */}
          <div ref={containerRef} className="flex-1 w-full min-h-0 relative overflow-hidden">
            <canvas
              ref={canvasRef}
              onWheel={handleWheel}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={handleTouchEnd}
              onContextMenu={handleContextMenu}
              onMouseLeave={() => {
                handleMouseUp();
                setHoverState((s) => ({ ...s, inside: false }));
              }}
              onDoubleClick={handleDoubleClick}
              className={`absolute inset-0 block w-full h-full touch-none ${
                replayPickMode
                  ? 'cursor-col-resize'
                  : activeTool !== 'select' || (measurement && !measurement.locked)
                    ? 'cursor-crosshair'
                    : posHoverCursor === 'ns-resize'
                      ? 'cursor-ns-resize'
                      : posHoverCursor === 'ew-resize'
                        ? 'cursor-ew-resize'
                        : posHoverCursor === 'nwse-resize'
                          ? 'cursor-nwse-resize'
                          : posHoverCursor === 'nesw-resize'
                            ? 'cursor-nesw-resize'
                            : posHoverCursor === 'move'
                              ? 'cursor-move'
                              : 'cursor-grab active:cursor-grabbing'
              }`}
            />

            {/* Custom Right-Click Chart Context Menu */}
            {contextMenu && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setContextMenu(null)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu(null);
                  }}
                />
                <div
                  style={{ left: contextMenu.x, top: contextMenu.y }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="absolute z-40 w-[184px] bg-surface border border-border rounded-lg shadow-2xl py-1 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      handleResetView();
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2.5 text-text-main hover:bg-surface-light hover:text-white transition-colors text-left cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-accent shrink-0" />
                    <span>Ajustar Gráfico</span>
                  </button>
                  <div className="h-px bg-border/70 my-0.5" />
                  <button
                    type="button"
                    onClick={() => {
                      handleClearDrawings();
                      setContextMenu(null);
                    }}
                    disabled={drawings.length === 0 && !measurement}
                    className="w-full px-3 py-2 flex items-center gap-2.5 text-text-main hover:bg-[#ef4444]/15 hover:text-[#f87171] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-text-main transition-colors text-left cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-[#ef4444] shrink-0" />
                    <span>Limpar Desenhos</span>
                  </button>
                </div>
              </>
            )}

            {/* Inline Text Tool Input */}
            {pendingTextAnchor && (
              <form
                onSubmit={handleConfirmText}
                style={{
                  left: Math.min(chartWidth - 220, Math.max(12, pendingTextAnchor.screenX)),
                  top: Math.min(chartHeight - 50, Math.max(12, pendingTextAnchor.screenY - 18)),
                }}
                className="absolute z-30 flex items-center gap-1.5 bg-surface border border-accent rounded-md p-1.5 shadow-xl"
              >
                <input
                  type="text"
                  autoFocus
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  placeholder="Digite o texto..."
                  className="bg-bg text-xs text-white px-2 py-1 rounded border border-border outline-none w-36"
                />
                <button
                  type="submit"
                  className="px-2 py-1 text-[11px] font-semibold bg-accent text-white rounded hover:opacity-90 cursor-pointer"
                >
                  OK
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }
);

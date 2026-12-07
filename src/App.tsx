import React, { useState, useEffect } from 'react';
import { Dashboard } from './components/Dashboard';
import { IrpfForm } from './components/IrpfForm';
import Evolution from './components/Evolution';
import RiskCalculator from './components/RiskCalculator';
import TradeJournal from './components/TradeJournal';
import Strategy from './components/Strategy';
import { ChartsWorkspace } from './components/ChartsWorkspace';
import {
  checkAndAutoCloseOpenTrades,
  type AutoClosedTradeEvent,
} from './utils/autoTradeMonitor';

type AppTab =
  | 'charts'
  | 'dashboard'
  | 'irpf'
  | 'evolution'
  | 'risk'
  | 'journal'
  | 'strategy';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('charts');
  const [closedToast, setClosedToast] = useState<AutoClosedTradeEvent | null>(null);

  // Global background TP/SL monitor for Open journal trades (direct Binance fetch, 0 Render load)
  useEffect(() => {
    let toastTimer: number | null = null;
    const runCheck = async () => {
      const closed = await checkAndAutoCloseOpenTrades();
      if (closed.length > 0) {
        setClosedToast(closed[0]);
        if (toastTimer !== null) window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => setClosedToast(null), 7000);
      }
    };

    runCheck();
    const intervalId = window.setInterval(() => {
      if (!document.hidden) runCheck();
    }, 15000);

    const onFocusOrVisible = () => {
      if (!document.hidden) runCheck();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      window.clearInterval(intervalId);
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, []);

  const tabClass = (tab: AppTab) =>
    `text-sm tracking-wider font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
      activeTab === tab
        ? 'text-white border-b-2 border-accent pb-2 -mb-[9px]'
        : 'text-text-dim hover:text-white pb-2 -mb-[9px]'
    }`;

  return (
    <div
      className={`bg-bg text-text-main font-sans flex flex-col ${
        activeTab === 'charts' ? 'min-h-screen lg:h-screen lg:overflow-hidden' : 'min-h-screen'
      }`}
    >
      <div className="shrink-0 flex gap-6 px-6 pt-6 pb-2 border-b border-border/50 overflow-x-auto">
        <button onClick={() => setActiveTab('charts')} className={tabClass('charts')}>
          CHARTS
        </button>
        <button onClick={() => setActiveTab('journal')} className={tabClass('journal')}>
          DIÁRIO DE TRADE
        </button>
        <button onClick={() => setActiveTab('dashboard')} className={tabClass('dashboard')}>
          DASHBOARD
        </button>
        <button onClick={() => setActiveTab('irpf')} className={tabClass('irpf')}>
          IRPF
        </button>
        <button onClick={() => setActiveTab('evolution')} className={tabClass('evolution')}>
          EVOLUÇÃO
        </button>
        <button onClick={() => setActiveTab('risk')} className={tabClass('risk')}>
          CALCULADORA DE RISCO
        </button>
        <button onClick={() => setActiveTab('strategy')} className={tabClass('strategy')}>
          ESTRATÉGIA
        </button>
      </div>

      {activeTab === 'charts' ? (
        <ChartsWorkspace onNavigateToJournal={() => setActiveTab('journal')} />
      ) : activeTab === 'dashboard' ? (
        <Dashboard />
      ) : activeTab === 'evolution' ? (
        <Evolution />
      ) : activeTab === 'risk' ? (
        <RiskCalculator />
      ) : activeTab === 'journal' ? (
        <TradeJournal />
      ) : activeTab === 'strategy' ? (
        <Strategy />
      ) : (
        <IrpfForm />
      )}

      {closedToast && (
        <div
          className={`fixed bottom-5 left-5 z-50 bg-surface border ${
            closedToast.result === 'Win' ? 'border-[#10b981]/70' : 'border-[#ef4444]/70'
          } text-white px-3.5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2.5 text-xs`}
        >
          <span>{closedToast.result === 'Win' ? '✅' : '🛑'}</span>
          <div className="flex items-center gap-1.5 font-mono">
            <strong className="text-white">{closedToast.pair.replace('USDT', '')}</strong>
            <span
              className={
                closedToast.result === 'Win' ? 'text-[#10b981] font-bold' : 'text-[#ef4444] font-bold'
              }
            >
              {closedToast.result === 'Win' ? 'ALVO' : 'STOP'} (
              {closedToast.pnl >= 0 ? '+' : ''}
              {closedToast.pnl.toFixed(2)} USDT)
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setClosedToast(null);
              setActiveTab('journal');
            }}
            className="text-[#d4b35f] font-semibold hover:underline cursor-pointer ml-1"
          >
            Ver Diário
          </button>
          <button
            type="button"
            onClick={() => setClosedToast(null)}
            className="text-text-dim hover:text-white cursor-pointer ml-0.5"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

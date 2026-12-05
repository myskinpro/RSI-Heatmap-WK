import React, { useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { IrpfForm } from './components/IrpfForm';
import Evolution from './components/Evolution';
import RiskCalculator from './components/RiskCalculator';
import TradeJournal from './components/TradeJournal';
import Strategy from './components/Strategy';
import { ChartsWorkspace } from './components/ChartsWorkspace';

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
        <button onClick={() => setActiveTab('journal')} className={tabClass('journal')}>
          DIÁRIO DE TRADE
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
    </div>
  );
}

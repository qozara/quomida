import React from 'react';
import { AgentPasteButton } from '@qozara/pwa-kit/agent-bridge';
import { useApp } from '../context/AppContext.js';
import { HeaderSyncTrigger } from './sync/index.js';
import { DateSelector } from './DateSelector.js';
import { HeaderAvatarButton } from './HeaderAvatarButton.js';

export const DashboardDateBar: React.FC = () => {
  const { t, locale } = useApp();
  const shortPasteLabel = (t as any).agentBridge?.pasteShort || (locale === 'es' ? 'IA' : 'AI');

  return (
    <div
      data-testid="dashboard-date-bar"
      className="sticky top-0 z-30 w-full bg-white/90 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/40 pt-[env(safe-area-inset-top)]"
    >
      <div className="max-w-md mx-auto px-3 py-1.5 flex items-center justify-between gap-1.5">
        {/* Left: Quomida Favicon / Cloud Avatar Action */}
        <div className="w-10 flex items-center justify-start shrink-0">
          <HeaderAvatarButton />
        </div>

        {/* Center: Reusable Thumb-friendly Date Selector */}
        <DateSelector />

        {/* Right: Agent Paste & Sync Status Badge */}
        <div className="flex items-center justify-end gap-1 shrink-0">
          <AgentPasteButton
            label={shortPasteLabel}
            classNames={{
              button:
                'min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300',
            }}
          />
          <HeaderSyncTrigger />
        </div>
      </div>
    </div>
  );
};

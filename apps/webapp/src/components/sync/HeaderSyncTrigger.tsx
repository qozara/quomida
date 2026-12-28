import React from 'react';
import { PWA_SHELL_LOCALES } from '@qozara/pwa-kit/shell';
import { SyncStatusBadge, type PwaUxSyncState } from '@qozara/pwa-kit/sync';
import { useApp } from '../../context/AppContext.js';

export const HeaderSyncTrigger: React.FC = () => {
  const {
    uxSyncState,
    isOnline,
    activeProvider,
    lastSyncedAtMs,
    forceSync,
    reconnectProvider,
    setIsStorageSettingsOpen,
    locale,
    t,
  } = useApp();

  const shellLocale = locale === 'es' ? PWA_SHELL_LOCALES.es.sync : PWA_SHELL_LOCALES.en.sync;
  const badgeState = uxSyncState as PwaUxSyncState;
  const offlineFallback = locale === 'es' ? 'Sin conexión' : 'Offline';
  const statusLabel =
    uxSyncState === 'offline'
      ? t.sync?.diagnostics?.offline || offlineFallback
      : t.sync?.header?.[uxSyncState] || shellLocale.states[badgeState];

  const hasActiveAdapter = Boolean(
    activeProvider &&
      activeProvider.isInitialized() &&
      activeProvider.getStatus() !== 'disconnected',
  );
  const providerName = hasActiveAdapter ? activeProvider!.name : shellLocale.providerRowLabel;
  const accountEmail = hasActiveAdapter
    ? activeProvider?.getConnectedAccount?.() ?? undefined
    : undefined;

  return (
    <div id="sync-status-badge" className="relative">
      <span className="sr-only">{statusLabel}</span>
      <SyncStatusBadge
        testId="sync-status-badge"
        state={badgeState}
        isOnline={isOnline}
        locale={locale}
        providerName={providerName}
        accountEmail={accountEmail}
        lastSyncedAt={lastSyncedAtMs ?? null}
        onForceSync={() => void forceSync()}
        onReconnect={() => void reconnectProvider()}
        onOpenStorageSettings={() => setIsStorageSettingsOpen(true)}
        classNames={{
          trigger: 'min-h-[44px] min-w-[44px]',
        }}
        labels={{
          ...shellLocale,
          states: {
            ...shellLocale.states,
            local: t.sync?.header?.local || shellLocale.states.local,
            idle: t.sync?.header?.idle || shellLocale.states.idle,
            syncing: t.sync?.header?.syncing || shellLocale.states.syncing,
            waiting: t.sync?.header?.waiting || shellLocale.states.waiting,
            error: t.sync?.header?.error || shellLocale.states.error,
            offline: t.sync?.diagnostics?.offline || offlineFallback,
          },
        }}
      />
    </div>
  );
};

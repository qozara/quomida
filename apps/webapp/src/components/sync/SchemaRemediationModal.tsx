import React, { useState, useEffect } from 'react';
import { PWA_SHELL_LOCALES } from '@qozara/pwa-kit/shell';
import {
  SchemaRemediationModal as SharedSchemaRemediationModal,
  type PwaSchemaErrorStatus,
} from '@qozara/pwa-kit/sync';
import { useApp } from '../../context/AppContext.js';

export const SchemaRemediationModal: React.FC = () => {
  const { syncStatus, locale, t, repairSync, migrateSync } = useApp();
  const [isDismissed, setIsDismissed] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isModalStatus =
    syncStatus === 'corrupted' ||
    syncStatus === 'upgrade_required' ||
    syncStatus === 'unmanaged' ||
    syncStatus === 'foreign_app';

  useEffect(() => {
    if (!isModalStatus) {
      setIsDismissed(false);
      setActionError(null);
    }
  }, [isModalStatus]);

  const activeStatus: PwaSchemaErrorStatus | null =
    !isDismissed && isModalStatus ? syncStatus : null;

  const fallbackError =
    locale === 'es'
      ? 'No se pudo completar la operación. Intenta nuevamente.'
      : 'Unable to complete the operation. Please try again.';

  const handleRepair = async () => {
    setIsLoading(true);
    setActionError(null);
    try {
      await repairSync();
      setIsDismissed(true);
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : fallbackError);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpgrade = async () => {
    setIsLoading(true);
    setActionError(null);
    try {
      await migrateSync();
      setIsDismissed(true);
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : fallbackError);
    } finally {
      setIsLoading(false);
    }
  };

  const baseLabels =
    locale === 'es'
      ? PWA_SHELL_LOCALES.es.schemaRemediation
      : PWA_SHELL_LOCALES.en.schemaRemediation;

  return (
    <>
      <SharedSchemaRemediationModal
        status={activeStatus}
        isBusy={isLoading}
        onRepair={() => void handleRepair()}
        onUpgrade={() => void handleUpgrade()}
        onDismiss={() => {
          setActionError(null);
          setIsDismissed(true);
        }}
        labels={{
          ...baseLabels,
          corruptedTitle: t.sync.remediation?.corruptedTitle || baseLabels.corruptedTitle,
          corruptedDescription: t.sync.remediation?.corruptedDesc || baseLabels.corruptedDescription,
          upgradeTitle: t.sync.remediation?.upgradeTitle || baseLabels.upgradeTitle,
          upgradeDescription: t.sync.remediation?.upgradeDesc || baseLabels.upgradeDescription,
          unmanagedTitle: t.sync.remediation?.unmanagedTitle || baseLabels.unmanagedTitle,
          unmanagedDescription: t.sync.remediation?.unmanagedDesc || baseLabels.unmanagedDescription,
          foreignAppTitle: t.sync.remediation?.foreignAppTitle || baseLabels.foreignAppTitle,
          foreignAppDescription: t.sync.remediation?.foreignAppDesc || baseLabels.foreignAppDescription,
          repairButton: t.sync.remediation?.repairButton || baseLabels.repairButton,
          upgradeButton: t.sync.remediation?.upgradeButton || baseLabels.upgradeButton,
          dismissButton: t.sync.remediation?.dismiss || baseLabels.dismissButton,
        }}
      />
      {activeStatus && actionError && (
        <div
          role="alert"
          data-testid="schema-remediation-error"
          className="fixed bottom-6 left-1/2 z-[110] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-rose-500/40 bg-rose-950/95 px-4 py-3 text-xs font-medium text-rose-100 shadow-xl"
        >
          {actionError}
        </div>
      )}
    </>
  );
};

import React, { useMemo } from 'react';
import { DatabaseRecoveryScreen as SharedDatabaseRecoveryScreen } from '@qozara/pwa-kit/sync';
import type { QuomidaDBError } from '../db/rxdb.js';
import { useApp } from '../context/AppContext.js';

interface Props {
  error: QuomidaDBError;
  dbVersion: number;
}

export const DatabaseRecoveryScreen: React.FC<Props> = ({ error, dbVersion }) => {
  const { clearLocalDatabase } = useApp();

  let title = 'Local Database Initialization Failed';
  let description = error.message;

  if (error.type === 'SCHEMA_MISMATCH') {
    title = 'Local Database Schema Conflict';
    description =
      'Your local IndexedDB was created with a different schema hash. This typically occurs during development when schemas change without a version bump.';
  } else if (error.type === 'MIGRATION_FAILED') {
    title = 'Database Upgrade Failed';
    description =
      'Your local database needs to be upgraded to match the latest app version, but the upgrade failed. To prevent data loss, your previous data has been preserved in a backup.';
  } else if (error.type === 'CORRUPTION') {
    title = 'Local Data Corruption Detected';
    description =
      'We detected an issue reading your local data. You can try recovering it or reset the local storage entirely.';
  }

  const parsedBackup = useMemo<unknown>(() => {
    if (!error.backupData) return undefined;
    try {
      const parsed: unknown = JSON.parse(error.backupData);
      if (parsed !== null && typeof parsed === 'object') {
        return parsed;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }, [error.backupData]);

  return (
    <SharedDatabaseRecoveryScreen
      errorMessage={error.message}
      backupData={parsedBackup}
      backupFilename={`quomida_backup_v${dbVersion}_${Date.now()}.json`}
      onResetDatabase={clearLocalDatabase}
      labels={{
        title,
        description,
        downloadBackup: 'Download Data Backup',
        resetDatabase: `Reset Local Storage (Revert to v${dbVersion})`,
      }}
    />
  );
};

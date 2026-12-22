/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AgentBridgeProvider,
  AgentCommandDispatcher,
  AgentIngressBanner,
  AgentSetupWizard,
  encodeAgentUrlHash,
  validateActionPayload,
  type AgentExecutionHelpers,
  type QozaraAgentEnvelope,
} from '@qozara/pwa-kit/agent-bridge';
import { en, es } from '@quomida/i18n-locales';
import {
  buildQuomidaAgentActions,
  isValidIsoDate,
  persistAgentMeal,
  QUOMIDA_PROMPT_OPTIONS,
  type AgentLogMealPayload,
  type AgentLogWeightPayload,
} from '../src/agent/quomidaAgentActions.js';
import { AgentMealReviewModal } from '../src/components/AgentMealReviewModal.js';
import { AgentWeightConfirmModal } from '../src/components/AgentWeightConfirmModal.js';
import { SchemaRemediationModal } from '../src/components/sync/SchemaRemediationModal.js';
import { DatabaseRecoveryScreen } from '../src/components/DatabaseRecoveryScreen.js';
import { HeaderSyncTrigger } from '../src/components/sync/HeaderSyncTrigger.js';
import type { QuomidaDBError } from '../src/db/rxdb.js';

const mockUseApp = vi.fn();

vi.mock('../src/context/AppContext.js', () => ({
  useApp: () => mockUseApp(),
}));

describe('Quomida External Agent Bridge & Unified Shell Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  const makeHelpers = (action: string, payload: unknown): AgentExecutionHelpers => ({
    source: 'self_test',
    cmdId: 'test-cmd-1',
    envelope: { v: 1, appId: 'quomida', cmdId: 'test-cmd-1', action, payload } as QozaraAgentEnvelope,
    defer: vi.fn(),
  });

  describe('buildQuomidaAgentActions & RxDB schema alignment', () => {
    it('defines log_meal and log_weight actions and applies defaultDate when omitted or invalid', () => {
      const onOpenMealReview = vi.fn();
      const onOpenWeightConfirm = vi.fn();

      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-21',
        onOpenMealReview,
        onOpenWeightConfirm,
      });

      expect(actions.map((a) => a.name)).toEqual(['log_meal', 'log_weight']);
      expect(QUOMIDA_PROMPT_OPTIONS.domainRules?.length).toBeGreaterThan(0);

      const logMeal = actions.find((a) => a.name === 'log_meal')!;
      const mealPayload = {
        mealType: 'meal_lunch',
        date: 'not-a-date',
        items: [{ name: 'Tuna salad', calories: 320, protein_g: 30, carbs_g: 8, fat_g: 18 }],
      };
      logMeal.execute(mealPayload, makeHelpers('log_meal', mealPayload));

      expect(onOpenMealReview).toHaveBeenCalledWith({
        mealType: 'meal_lunch',
        date: '2026-12-21',
        items: [{ name: 'Tuna salad', calories: 320, protein_g: 30, carbs_g: 8, fat_g: 18 }],
      });

      const logWeight = actions.find((a) => a.name === 'log_weight')!;
      const weightPayload = { weightKg: 73.5, note: 'After workout' };
      logWeight.execute(weightPayload, makeHelpers('log_weight', weightPayload));

      expect(onOpenWeightConfirm).toHaveBeenCalledWith({
        weightKg: 73.5,
        date: '2026-12-21',
        note: 'After workout',
      });
    });

    it('preserves valid explicit date and rejects out-of-range weight/note/date per RxDB schema', () => {
      expect(isValidIsoDate('2026-02-28')).toBe(true);
      expect(isValidIsoDate('2026-02-31')).toBe(false);
      expect(isValidIsoDate('')).toBe(false);

      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-21',
        onOpenMealReview: vi.fn(),
        onOpenWeightConfirm: vi.fn(),
      });

      const logWeight = actions.find((a) => a.name === 'log_weight')!;
      expect(validateActionPayload(logWeight.inputSchema, { weightKg: 19.9 }).valid).toBe(false);
      expect(validateActionPayload(logWeight.inputSchema, { weightKg: 20 }).valid).toBe(true);
      expect(
        validateActionPayload(logWeight.inputSchema, { weightKg: 70, note: 'a'.repeat(251) }).valid,
      ).toBe(false);
      expect(
        validateActionPayload(logWeight.inputSchema, { weightKg: 70, date: '2026-12-21T00:00:00Z' })
          .valid,
      ).toBe(false);
    });
  });

  describe('persistAgentMeal', () => {
    it('logs directly via logFood with deterministic IDs, clamps NaN, calibrates and syncs once', async () => {
      const logFood = vi.fn().mockResolvedValue('id');
      const runAdaptiveCalibrationIfNeeded = vi.fn().mockResolvedValue(null);
      const forceSync = vi.fn().mockResolvedValue(undefined);

      await persistAgentMeal(
        {
          mealType: 'meal_lunch',
          date: '2026-12-21',
          items: [
            { name: 'Chicken breast', quantity: 150, unit: 'g', calories: 248, protein_g: 46, carbs_g: Number.NaN, fat_g: 5.26 },
            { name: 'Jasmine rice', quantity: 0, unit: 'cup', calories: -10, protein_g: 4, carbs_g: 45, fat_g: 0.4 },
          ],
        },
        'sess_abc123',
        { logFood, runAdaptiveCalibrationIfNeeded, forceSync },
      );

      expect(logFood).toHaveBeenCalledTimes(2);
      expect(logFood).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          id: 'agent_sess_abc123_0',
          date: '2026-12-21',
          meal_type: 'meal_lunch',
          food_reference_id: 'ai_agent_2026-12-21_chicken_breast',
          quantity: 150,
          portion_name: '150 g',
          macros: { calories: 248, protein: 46, carbs: 0, fats: 5.3 },
        }),
      );
      expect(logFood).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          id: 'agent_sess_abc123_1',
          quantity: 0.01,
          macros: { calories: 0, protein: 4, carbs: 45, fats: 0.4 },
        }),
      );
      expect(runAdaptiveCalibrationIfNeeded).toHaveBeenCalledTimes(1);
      expect(runAdaptiveCalibrationIfNeeded).toHaveBeenCalledWith('2026-12-21', true);
      expect(forceSync).toHaveBeenCalledTimes(1);
    });

    it('reuses identical IDs when retried after a partial failure', async () => {
      const seenIds: string[] = [];
      let callCount = 0;
      const logFood = vi.fn().mockImplementation(async (entry) => {
        callCount += 1;
        seenIds.push(entry.id);
        if (callCount === 2) throw new Error('Transient error');
        return entry.id;
      });
      const deps = {
        logFood,
        runAdaptiveCalibrationIfNeeded: vi.fn().mockResolvedValue(null),
        forceSync: vi.fn().mockResolvedValue(undefined),
      };
      const payload: AgentLogMealPayload = {
        mealType: 'meal_dinner',
        date: '2026-12-21',
        items: [
          { name: 'Item A', calories: 100 },
          { name: 'Item B', calories: 200 },
        ],
      };

      await expect(persistAgentMeal(payload, 'retry_1', deps)).rejects.toThrow('Transient error');
      await persistAgentMeal(payload, 'retry_1', deps);

      expect(seenIds).toEqual([
        'agent_retry_1_0',
        'agent_retry_1_1',
        'agent_retry_1_0',
        'agent_retry_1_1',
      ]);
    });
  });

  describe('AgentMealReviewModal', () => {
    const sampleMeal: AgentLogMealPayload = {
      mealType: 'meal_lunch',
      date: '2026-12-21',
      items: [
        { name: 'Grilled chicken', quantity: 150, unit: 'g', calories: 248, protein_g: 46, carbs_g: 0, fat_g: 5 },
        { name: 'Rice', quantity: 1, unit: 'cup', calories: 205, protein_g: 4, carbs_g: 45, fat_g: 0.4 },
      ],
    };

    it('renders nothing when payload is null', () => {
      const { container } = render(
        <AgentMealReviewModal payload={null} onClose={vi.fn()} onConfirm={vi.fn()} />,
      );
      expect(container.firstChild).toBeNull();
    });

    it('allows changing meal type, removing an item, and confirming remaining items with sessionId', async () => {
      const onClose = vi.fn();
      const onConfirm = vi.fn().mockResolvedValue(undefined);

      render(
        <AgentMealReviewModal payload={sampleMeal} onClose={onClose} onConfirm={onConfirm} />,
      );

      expect(screen.getByText('Total: 453 kcal')).toBeDefined();
      expect(screen.getByText(/F 0g/)).toBeDefined();

      fireEvent.change(screen.getByTestId('agent-meal-type-select'), {
        target: { value: 'meal_dinner' },
      });
      const removeBtn = screen.getByRole('button', { name: 'Remove Rice' });
      expect(removeBtn.className).toContain('min-h-[44px]');
      expect(removeBtn.className).toContain('min-w-[44px]');
      fireEvent.click(removeBtn);

      expect(screen.getByText('Total: 248 kcal')).toBeDefined();

      fireEvent.click(screen.getByTestId('agent-meal-confirm-btn'));

      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith(
          {
            mealType: 'meal_dinner',
            date: '2026-12-21',
            items: [sampleMeal.items[0]],
          },
          expect.any(String),
        );
        expect(onClose).toHaveBeenCalled();
      });
    });

    it('disables all controls while saving and prevents mid-save payload overwrite', async () => {
      let resolveSave!: () => void;
      const savePromise = new Promise<void>((resolve) => {
        resolveSave = resolve;
      });
      const onClose = vi.fn();
      const onConfirm = vi.fn().mockReturnValue(savePromise);

      const { rerender } = render(
        <AgentMealReviewModal payload={sampleMeal} onClose={onClose} onConfirm={onConfirm} />,
      );

      fireEvent.click(screen.getByTestId('agent-meal-confirm-btn'));

      await waitFor(() => {
        expect((screen.getByTestId('agent-meal-type-select') as HTMLSelectElement).disabled).toBe(true);
        expect((screen.getByTestId('agent-meal-date-input') as HTMLInputElement).disabled).toBe(true);
        expect((screen.getByRole('button', { name: 'Remove Rice' }) as HTMLButtonElement).disabled).toBe(true);
      });

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).not.toHaveBeenCalled();

      const incomingMeal: AgentLogMealPayload = {
        mealType: 'meal_snack',
        date: '2026-12-22',
        items: [{ name: 'Apple', calories: 95 }],
      };
      rerender(
        <AgentMealReviewModal payload={incomingMeal} onClose={onClose} onConfirm={onConfirm} />,
      );

      expect(screen.queryByText('Apple')).toBeNull();
      expect(screen.getByText('Grilled chicken')).toBeDefined();

      await act(async () => {
        resolveSave();
        await savePromise;
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('renders localized Spanish labels and disables confirm on invalid date', () => {
      render(
        <AgentMealReviewModal
          payload={sampleMeal}
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          labels={es.agentBridge}
        />,
      );

      expect(screen.getByText(es.agentBridge.reviewMealTitle)).toBeDefined();
      fireEvent.change(screen.getByTestId('agent-meal-date-input'), {
        target: { value: '' },
      });
      expect((screen.getByTestId('agent-meal-confirm-btn') as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByRole('alert').textContent).toContain(es.agentBridge.invalidDateError);
    });

    it('displays inline error and stays open when onConfirm rejects', async () => {
      const onClose = vi.fn();
      const onConfirm = vi.fn().mockRejectedValue(new Error('Storage full'));

      render(
        <AgentMealReviewModal payload={sampleMeal} onClose={onClose} onConfirm={onConfirm} />,
      );

      fireEvent.click(screen.getByTestId('agent-meal-confirm-btn'));

      await waitFor(() => {
        expect(screen.getByRole('alert').textContent).toContain('Storage full');
      });
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('AgentWeightConfirmModal', () => {
    const sampleWeight: AgentLogWeightPayload = {
      weightKg: 74.2,
      date: '2026-12-21',
      note: 'Morning weigh-in',
    };

    it('disables confirm for weights < 20, > 500, or invalid date, and enforces note maxLength 250', async () => {
      const onClose = vi.fn();
      const onConfirm = vi.fn().mockResolvedValue(undefined);

      render(
        <AgentWeightConfirmModal payload={sampleWeight} onClose={onClose} onConfirm={onConfirm} />,
      );

      const input = screen.getByTestId('agent-weight-input') as HTMLInputElement;
      const dateInput = screen.getByTestId('agent-weight-date-input') as HTMLInputElement;
      const noteInput = screen.getByTestId('agent-weight-note-input') as HTMLInputElement;
      const confirmBtn = screen.getByTestId('agent-weight-confirm-btn') as HTMLButtonElement;

      expect(noteInput.maxLength).toBe(250);

      fireEvent.change(input, { target: { value: '19.9' } });
      expect(confirmBtn.disabled).toBe(true);

      fireEvent.change(input, { target: { value: '600' } });
      expect(confirmBtn.disabled).toBe(true);

      fireEvent.change(input, { target: { value: '20' } });
      expect(confirmBtn.disabled).toBe(false);

      fireEvent.change(dateInput, { target: { value: '' } });
      expect(confirmBtn.disabled).toBe(true);

      fireEvent.change(dateInput, { target: { value: '2026-12-21' } });
      fireEvent.change(input, { target: { value: '73.8' } });
      expect(confirmBtn.disabled).toBe(false);

      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith({
          weightKg: 73.8,
          date: '2026-12-21',
          note: 'Morning weigh-in',
        });
        expect(onClose).toHaveBeenCalled();
      });
    });

    it('closes on Escape key without confirming', () => {
      const onClose = vi.fn();
      const onConfirm = vi.fn();

      render(
        <AgentWeightConfirmModal payload={sampleWeight} onClose={onClose} onConfirm={onConfirm} />,
      );

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onConfirm).not.toHaveBeenCalled();
    });
  });

  describe('SchemaRemediationModal error handling', () => {
    it('catches repairSync rejections and displays role="alert" instead of unhandled rejection', async () => {
      const repairSync = vi.fn().mockRejectedValue(new Error('Google API 503'));
      mockUseApp.mockReturnValue({
        syncStatus: 'corrupted',
        locale: 'en',
        t: en,
        repairSync,
        migrateSync: vi.fn(),
      });

      render(<SchemaRemediationModal />);

      const repairBtn = screen.getByRole('button', { name: en.sync.remediation.repairButton });
      fireEvent.click(repairBtn);

      await waitFor(() => {
        expect(screen.getByTestId('schema-remediation-error').textContent).toContain('Google API 503');
      });
    });

    it('catches migrateSync rejections and displays role="alert"', async () => {
      const migrateSync = vi.fn().mockRejectedValue(new Error('Migration timed out'));
      mockUseApp.mockReturnValue({
        syncStatus: 'upgrade_required',
        locale: 'en',
        t: en,
        repairSync: vi.fn(),
        migrateSync,
      });

      render(<SchemaRemediationModal />);

      const upgradeBtn = screen.getByRole('button', { name: en.sync.remediation.upgradeButton });
      fireEvent.click(upgradeBtn);

      await waitFor(() => {
        expect(screen.getByTestId('schema-remediation-error').textContent).toContain(
          'Migration timed out',
        );
      });
    });
  });

  describe('DatabaseRecoveryScreen backup safety', () => {
    beforeEach(() => {
      mockUseApp.mockReturnValue({
        clearLocalDatabase: vi.fn(),
      });
    });

    it('does not offer a backup download for malformed JSON or literal "null"', () => {
      const malformedError = Object.assign(new Error('Corrupt'), {
        type: 'CORRUPTION' as const,
        backupData: '{broken json',
      }) as QuomidaDBError;

      const { rerender } = render(<DatabaseRecoveryScreen error={malformedError} dbVersion={2} />);
      expect(screen.queryByRole('button', { name: /Download Data Backup/i })).toBeNull();

      const nullError = Object.assign(new Error('Null'), {
        type: 'CORRUPTION' as const,
        backupData: 'null',
      }) as QuomidaDBError;

      rerender(<DatabaseRecoveryScreen error={nullError} dbVersion={2} />);
      expect(screen.queryByRole('button', { name: /Download Data Backup/i })).toBeNull();
    });

    it('offers a backup download for valid JSON objects', () => {
      const validError = Object.assign(new Error('Schema conflict'), {
        type: 'SCHEMA_MISMATCH' as const,
        backupData: JSON.stringify({ daily_logs: [] }),
      }) as QuomidaDBError;

      render(<DatabaseRecoveryScreen error={validError} dbVersion={2} />);
      expect(screen.getByRole('button', { name: /Download Data Backup/i })).toBeDefined();
    });
  });

  describe('HeaderSyncTrigger timestamp, adapter guard & locale fallback', () => {
    it('renders relative sync time from lastSyncedAtMs and hides accountEmail when adapter disconnected', () => {
      const fiveMinutesAgo = Date.now() - 5 * 60_000;
      mockUseApp.mockReturnValue({
        uxSyncState: 'synced',
        isOnline: true,
        activeProvider: {
          id: 'google-drive',
          name: 'Google Drive',
          isInitialized: () => false,
          getStatus: () => 'disconnected',
          getConnectedAccount: () => 'leaked@example.com',
        },
        lastSyncedAtMs: fiveMinutesAgo,
        forceSync: vi.fn(),
        reconnectProvider: vi.fn(),
        setIsStorageSettingsOpen: vi.fn(),
        locale: 'en',
        t: en,
      });

      render(<HeaderSyncTrigger />);

      const trigger = screen.getByTestId('sync-status-badge');
      expect(trigger.className).toContain('min-h-[44px]');
      expect(trigger.className).toContain('min-w-[44px]');
      fireEvent.click(trigger);

      expect(screen.queryByText('leaked@example.com')).toBeNull();
      expect(screen.queryByText(/Never synced/i)).toBeNull();
    });

    it('uses English Offline fallback when locale is en and translation is missing', () => {
      mockUseApp.mockReturnValue({
        uxSyncState: 'offline',
        isOnline: false,
        activeProvider: null,
        lastSyncedAtMs: null,
        forceSync: vi.fn(),
        reconnectProvider: vi.fn(),
        setIsStorageSettingsOpen: vi.fn(),
        locale: 'en',
        t: { sync: { header: {}, diagnostics: {} } },
      });

      render(<HeaderSyncTrigger />);
      expect(screen.getByText('Offline')).toBeDefined();
      expect(screen.queryByText('Sin conexión')).toBeNull();
    });
  });

  describe('AgentBridgeProvider + AgentIngressBanner + AgentSetupWizard', () => {
    it('shows error banner when incoming command targets a different app (quozen)', async () => {
      const onOpenMealReview = vi.fn();
      const onOpenWeightConfirm = vi.fn();
      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-21',
        onOpenMealReview,
        onOpenWeightConfirm,
      });

      const hash = encodeAgentUrlHash({
        v: 1,
        appId: 'quozen',
        cmdId: 'wrong-app-1',
        action: 'add_expense',
        payload: { description: 'Dinner', amount: 40 },
      });
      window.history.replaceState(null, '', `/${hash}`);

      render(
        <AgentBridgeProvider
          appId="quomida"
          appName="Quomida"
          appUrl="https://app.quomida.qozara.org"
          actions={actions}
          promptOptions={QUOMIDA_PROMPT_OPTIONS}
        >
          <AgentIngressBanner />
          <AgentSetupWizard showDiagnostics={false} />
        </AgentBridgeProvider>,
      );

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeDefined();
      });
      expect(onOpenMealReview).not.toHaveBeenCalled();
      expect(onOpenWeightConfirm).not.toHaveBeenCalled();
    });

    it('accepts the real UAT flattened logmeal payload with stripped underscores and omitted mealType', async () => {
      const onOpenMealReview = vi.fn();
      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-22',
        onOpenMealReview,
        onOpenWeightConfirm: vi.fn(),
      });

      const dispatcher = new AgentCommandDispatcher({
        appId: 'quomida',
        actions,
      });

      const uatPayload =
        'qozara-cmd:v1:{"v":1,"appId":"quomida","cmdId":"a6f84b8e-7d5c-4f29-9b2a-3f7f9c3d2a98","action":"logmeal","date":"2026-12-22","items":[{"name":"Milanesas","quantity":1000,"unit":"g","calories":500,"proteing":30,"carbsg":20,"fatg":25},{"name":"Puré","quantity":500,"unit":"g","calories":350,"proteing":5,"carbsg":70,"fatg":2},{"name":"Papas fritas","quantity":500,"unit":"g","calories":400,"proteing":3,"carbsg":80,"fatg":35}]}';

      const result = await dispatcher.dispatchRawInput(uatPayload, 'clipboard');
      expect(result.status).toBe('executed');
      expect(onOpenMealReview).toHaveBeenCalledTimes(1);
      expect(onOpenMealReview).toHaveBeenCalledWith({
        mealType: expect.stringMatching(/^meal_(breakfast|lunch|dinner|snack)$/),
        date: '2026-12-22',
        items: [
          { name: 'Milanesas', quantity: 1000, unit: 'g', calories: 500, protein_g: 30, carbs_g: 20, fat_g: 25 },
          { name: 'Puré', quantity: 500, unit: 'g', calories: 350, protein_g: 5, carbs_g: 70, fat_g: 2 },
          { name: 'Papas fritas', quantity: 500, unit: 'g', calories: 400, protein_g: 3, carbs_g: 80, fat_g: 35 },
        ],
      });
    });
  });
});

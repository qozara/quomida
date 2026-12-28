/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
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
import { BatchMealResolver, type BaseIngredient, type ICatalogProvider } from '@quomida/domain-core';
import { en } from '@quomida/i18n-locales';
import {
  buildQuomidaAgentActions,
  isValidIsoDate,
  QUOMIDA_PROMPT_OPTIONS,
  resolveAgentMealBatch,
  type AgentLogWeightPayload,
} from '../src/agent/quomidaAgentActions.js';
import { AgentWeightConfirmModal } from '../src/components/AgentWeightConfirmModal.js';
import { BatchAiMealReviewModal } from '../src/components/BatchAiMealReviewModal.js';
import { SchemaRemediationModal } from '../src/components/sync/SchemaRemediationModal.js';
import { DatabaseRecoveryScreen } from '../src/components/DatabaseRecoveryScreen.js';
import { HeaderSyncTrigger } from '../src/components/sync/HeaderSyncTrigger.js';
import type { QuomidaDBError } from '../src/db/rxdb.js';

const mockUseApp = vi.fn();

vi.mock('../src/context/AppContext.js', () => ({
  useApp: () => mockUseApp(),
}));

const CATALOG_FIXTURE: BaseIngredient[] = [
  {
    id: 'cat_chicken_breast',
    name: 'Chicken breast, raw',
    source: 'system',
    lang: 'en',
    calories_100g: 120,
    protein_100g: 22.5,
    carbs_100g: 0,
    fats_100g: 2.6,
  },
  {
    id: 'cat_milanesa',
    name: 'Milanesa de carne',
    source: 'system',
    lang: 'es',
    calories_100g: 240,
    protein_100g: 20,
    carbs_100g: 15,
    fats_100g: 11,
  },
];

const mockCatalogProvider: ICatalogProvider = {
  searchIngredients: vi.fn(async (query: string) => {
    const q = query.trim().toLowerCase();
    return CATALOG_FIXTURE.filter((item) => item.name.toLowerCase().includes(q));
  }),
  getPortionsForIngredient: vi.fn(async () => []),
};

describe('Quomida Catalog-Grounded External Agent Bridge & Unified Shell Integration', () => {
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
    it('defines log_meal, create_custom_food, and log_weight actions with zero macro fields in log_meal', async () => {
      const onOpenMealReview = vi.fn();
      const onOpenCreateCustomFood = vi.fn();
      const onOpenWeightConfirm = vi.fn();

      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-22',
        onOpenMealReview,
        onOpenCreateCustomFood,
        onOpenWeightConfirm,
      });

      expect(actions.map((a) => a.name)).toEqual([
        'log_meal',
        'create_custom_food',
        'log_weight',
      ]);
      expect(QUOMIDA_PROMPT_OPTIONS.domainRules?.length).toBeGreaterThan(0);

      const logMeal = actions.find((a) => a.name === 'log_meal')!;
      // Rejects raw confabulated calories/macros on log_meal
      expect(
        validateActionPayload(logMeal.inputSchema, {
          items: [{ foodQuery: 'milanesa', calories: 500 }],
        }).valid,
      ).toBe(false);

      const mealPayload = {
        mealType: 'meal_lunch',
        date: 'not-a-date',
        items: [{ foodQuery: 'milanesa de carne', quantity: 200, unit: 'g' }],
      };
      await logMeal.execute(mealPayload, makeHelpers('log_meal', mealPayload));

      expect(onOpenMealReview).toHaveBeenCalledWith({
        mealType: 'meal_lunch',
        date: '2026-12-22',
        compositeDishName: undefined,
        items: [{ foodQuery: 'milanesa de carne', searchAlias: undefined, quantity: 200, unit: 'g' }],
      });

      const logWeight = actions.find((a) => a.name === 'log_weight')!;
      const weightPayload = { weightKg: 73.5, note: 'After workout' };
      await logWeight.execute(weightPayload, makeHelpers('log_weight', weightPayload));

      expect(onOpenWeightConfirm).toHaveBeenCalledWith({
        weightKg: 73.5,
        date: '2026-12-22',
        note: 'After workout',
      });
    });

    it('validates create_custom_food per-100g bounds and passes sanitized draft to onOpenCreateCustomFood', async () => {
      const onOpenCreateCustomFood = vi.fn();
      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-22',
        onOpenMealReview: vi.fn(),
        onOpenCreateCustomFood,
        onOpenWeightConfirm: vi.fn(),
      });

      const createFood = actions.find((a) => a.name === 'create_custom_food')!;
      expect(
        validateActionPayload(createFood.inputSchema, {
          name: 'Impossible Oil',
          calories_100g: 950,
          protein_100g: 0,
          carbs_100g: 0,
          fats_100g: 100,
        }).valid,
      ).toBe(false);
      expect(
        validateActionPayload(createFood.inputSchema, {
          name: 'Impossible Protein',
          calories_100g: 400,
          protein_100g: 120,
          carbs_100g: 0,
          fats_100g: 0,
        }).valid,
      ).toBe(false);

      const validPayload = {
        name: '  Yogur Griego  ',
        calories_100g: 97,
        protein_100g: 9,
        carbs_100g: 3.6,
        fats_100g: 5,
        portions: [{ name: '1 pot', equivalent_weight_g: 170 }],
      };
      expect(validateActionPayload(createFood.inputSchema, validPayload).valid).toBe(true);
      await createFood.execute(validPayload, makeHelpers('create_custom_food', validPayload));

      expect(onOpenCreateCustomFood).toHaveBeenCalledWith({
        name: 'Yogur Griego',
        calories_100g: 97,
        protein_100g: 9,
        carbs_100g: 3.6,
        fats_100g: 5,
        portions: [{ name: '1 pot', equivalent_weight_g: 170 }],
      });
    });

    it('preserves valid explicit date and rejects out-of-range weight/note/date per RxDB schema', () => {
      expect(isValidIsoDate('2026-02-28')).toBe(true);
      expect(isValidIsoDate('2026-02-31')).toBe(false);
      expect(isValidIsoDate('')).toBe(false);

      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-22',
        onOpenMealReview: vi.fn(),
        onOpenCreateCustomFood: vi.fn(),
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

  describe('resolveAgentMealBatch (catalog-grounded resolution)', () => {
    it('resolves cataloged items deterministically, retries searchAlias, marks unknown items unmatched, and defaults to batch mode', async () => {
      const resolved = await resolveAgentMealBatch(
        {
          mealType: 'meal_lunch',
          date: '2026-12-22',
          compositeDishName: 'Milanesa con pollo y fruta rara',
          items: [
            { foodQuery: 'milanesa de carne', quantity: 200, unit: 'g' },
            {
              foodQuery: 'pechuga desconocida',
              searchAlias: 'chicken breast',
              quantity: 100,
              unit: 'g',
            },
            { foodQuery: 'fruta galactica inexistente', quantity: 1, unit: 'unit' },
          ],
        },
        {
          customIngredients: [],
          customRecipes: [],
          customPortions: [],
          existingRecipes: [],
          catalogProvider: mockCatalogProvider,
          locale: 'es',
        },
      );

      expect(resolved.defaultLoggingMode).toBe('batch');
      expect(resolved.detectedMealType).toBe('meal_lunch');
      expect(resolved.items).toHaveLength(3);

      // Item 0: exact catalog match (200g * 240kcal/100g = 480 kcal)
      expect(resolved.items[0].unmatched).toBe(false);
      expect(resolved.items[0].food?.id).toBe('cat_milanesa');
      expect(resolved.items[0].macros.calories).toBe(480);

      // Item 1: fell back to searchAlias ("chicken breast"), kept original rawQuery
      expect(resolved.items[1].unmatched).toBe(false);
      expect(resolved.items[1].food?.id).toBe('cat_chicken_breast');
      expect(resolved.items[1].rawQuery).toBe('pechuga desconocida');
      expect(resolved.items[1].macros.calories).toBe(120);

      // Item 2: truly missing from catalog -> explicitly unmatched, 0 kcal (zero confabulation)
      expect(resolved.items[2].unmatched).toBe(true);
      expect(resolved.items[2].food).toBeNull();
      expect(resolved.items[2].macros.calories).toBe(0);

      // Totals include only verified catalog matches
      expect(resolved.totalMacros.calories).toBe(600);
    });

    it('handles empty items, duplicate searchAlias without retry, unmatched alias, quantity clamping, and omitted mealType/unit', async () => {
      const resolveBatchSpy = vi.spyOn(BatchMealResolver.prototype, 'resolveBatch');
      resolveBatchSpy.mockClear();

      const empty = await resolveAgentMealBatch(
        { items: [] },
        {
          customIngredients: [],
          customRecipes: [],
          customPortions: [],
          existingRecipes: [],
          catalogProvider: mockCatalogProvider,
          locale: 'en',
        },
      );
      expect(empty.items).toHaveLength(0);
      expect(empty.totalMacros.calories).toBe(0);
      expect(empty.defaultLoggingMode).toBe('batch');

      resolveBatchSpy.mockClear();
      const edge = await resolveAgentMealBatch(
        {
          items: [
            { foodQuery: 'unknown food', searchAlias: 'UNKNOWN FOOD', quantity: 0 },
            { foodQuery: 'still unknown', searchAlias: 'also missing', quantity: -5 },
            { foodQuery: 'milanesa de carne', quantity: Number.NaN },
            { foodQuery: 'chicken breast', quantity: 50000 },
          ],
        },
        {
          customIngredients: [],
          customRecipes: [],
          customPortions: [],
          existingRecipes: [],
          catalogProvider: mockCatalogProvider,
          locale: 'en',
        },
      );
      // 1 initial batch call + 1 retry for 'also missing' (NOT for 'UNKNOWN FOOD' === rawQuery)
      const retriedInputs = resolveBatchSpy.mock.calls.map(([arg]) => arg.rawInput);
      expect(retriedInputs).toHaveLength(2);
      expect(retriedInputs[1]).toBe('also missing');
      expect(edge.items[0].unmatched).toBe(true);
      expect(edge.items[1].unmatched).toBe(true);
      expect(edge.items[2].unmatched).toBe(false);
      expect(edge.items[2].calculatedWeightGrams).toBe(1);
      expect(edge.items[3].unmatched).toBe(false);
      expect(edge.items[3].calculatedWeightGrams).toBe(10000);
      expect(edge.defaultLoggingMode).toBe('batch');
      resolveBatchSpy.mockRestore();
    });

    it('clears synthesizedRecipe when an item is recovered via searchAlias', async () => {
      const resolved = await resolveAgentMealBatch(
        {
          mealType: 'meal_dinner',
          compositeDishName: 'Custom plate',
          items: [
            { foodQuery: 'milanesa de carne', quantity: 100, unit: 'g' },
            { foodQuery: 'mystery poultry', searchAlias: 'chicken breast', quantity: 100, unit: 'g' },
          ],
        },
        {
          customIngredients: [],
          customRecipes: [],
          customPortions: [],
          existingRecipes: [],
          catalogProvider: mockCatalogProvider,
          locale: 'en',
        },
      );
      expect(resolved.items.every((it) => !it.unmatched)).toBe(true);
      expect(resolved.synthesizedRecipe).toBeUndefined();
      expect(resolved.defaultLoggingMode).toBe('batch');
    });
  });

  describe('create_custom_food flattened keys and validation bounds', () => {
    it('accepts flattened underscore-stripped keys via dispatcher and rejects invalid bounds/extras', async () => {
      const onOpenCreateCustomFood = vi.fn();
      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-22',
        onOpenMealReview: vi.fn(),
        onOpenCreateCustomFood,
        onOpenWeightConfirm: vi.fn(),
      });

      const dispatcher = new AgentCommandDispatcher({
        appId: 'quomida',
        actions,
      });

      const raw =
        'qozara-cmd:v1:{"v":1,"appId":"quomida","cmdId":"flat-food-1","action":"createcustomfood","name":"Greek Yogurt","calories100g":59,"protein100g":10,"carbs100g":3.6,"fats100g":0.4,"portions":[{"name":"cup","equivalentweightg":200}]}';

      const result = await dispatcher.dispatchRawInput(raw, 'clipboard');
      expect(result.status).toBe('executed');
      expect(result.action).toBe('create_custom_food');
      expect(onOpenCreateCustomFood).toHaveBeenCalledWith({
        name: 'Greek Yogurt',
        calories_100g: 59,
        protein_100g: 10,
        carbs_100g: 3.6,
        fats_100g: 0.4,
        portions: [{ name: 'cup', equivalent_weight_g: 200 }],
      });

      const createFood = actions.find((a) => a.name === 'create_custom_food')!;
      expect(
        validateActionPayload(createFood.inputSchema, {
          name: 'Bad',
          calories_100g: -1,
          protein_100g: 0,
          carbs_100g: 0,
          fats_100g: 0,
        }).valid,
      ).toBe(false);
      expect(
        validateActionPayload(createFood.inputSchema, {
          name: 'TooMany',
          calories_100g: 100,
          protein_100g: 10,
          carbs_100g: 10,
          fats_100g: 2,
          portions: Array.from({ length: 11 }, (_, i) => ({
            name: `p${i}`,
            equivalent_weight_g: 10,
          })),
        }).valid,
      ).toBe(false);
      expect(
        validateActionPayload(createFood.inputSchema, {
          name: 'Extra',
          calories_100g: 100,
          protein_100g: 10,
          carbs_100g: 10,
          fats_100g: 2,
          unexpectedField: true,
        }).valid,
      ).toBe(false);
    });
  });

  describe('BatchAiMealReviewModal targetDate & batch default', () => {
    it('shows visible date input with mismatch/past warning and forwards edited targetDate in batch mode', async () => {
      const logBatchFoodItems = vi.fn().mockResolvedValue(undefined);
      const addRecipe = vi.fn().mockResolvedValue(undefined);
      const onClose = vi.fn();

      mockUseApp.mockReturnValue({
        logBatchFoodItems,
        addRecipe,
        ingredients: [],
        recipes: [],
        recipeFoods: [],
        db: null,
        selectedDate: '2026-12-27',
        locale: 'en',
        t: en,
        userSettings: {},
      });

      const resolved = await resolveAgentMealBatch(
        {
          mealType: 'meal_lunch',
          date: '2026-12-20',
          items: [{ foodQuery: 'milanesa de carne', quantity: 100, unit: 'g' }],
        },
        {
          customIngredients: [],
          customRecipes: [],
          customPortions: [],
          existingRecipes: [],
          catalogProvider: mockCatalogProvider,
          locale: 'en',
        },
      );

      render(
        <BatchAiMealReviewModal
          isOpen
          batchMeal={resolved}
          targetDate="2026-12-20"
          onClose={onClose}
        />,
      );

      const dateInput = screen.getByTestId('batch-review-date-input') as HTMLInputElement;
      expect(dateInput.value).toBe('2026-12-20');
      expect(screen.getByTestId('batch-review-date-warning')).toBeDefined();

      fireEvent.change(dateInput, { target: { value: '2026-12-21' } });
      expect(dateInput.value).toBe('2026-12-21');

      const confirmBtn = screen.getByTestId('btn-log-batch-ai');
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(logBatchFoodItems).toHaveBeenCalledTimes(1);
      });
      expect(logBatchFoodItems.mock.calls[0][2]).toBe('2026-12-21');
      expect(addRecipe).not.toHaveBeenCalled();
    });
  });

  describe('AgentWeightConfirmModal', () => {
    const sampleWeight: AgentLogWeightPayload = {
      weightKg: 74.2,
      date: '2026-12-22',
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

      fireEvent.change(dateInput, { target: { value: '2026-12-22' } });
      fireEvent.change(input, { target: { value: '73.8' } });
      expect(confirmBtn.disabled).toBe(false);

      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith({
          weightKg: 73.8,
          date: '2026-12-22',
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

  describe('AgentBridgeProvider + AgentIngressBanner + AgentCommandDispatcher', () => {
    it('shows error banner when incoming command targets a different app (quozen)', async () => {
      const onOpenMealReview = vi.fn();
      const onOpenWeightConfirm = vi.fn();
      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-22',
        onOpenMealReview,
        onOpenCreateCustomFood: vi.fn(),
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

    it('accepts flattened underscore-stripped logmeal query payload with omitted mealType and no macros', async () => {
      const onOpenMealReview = vi.fn();
      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-22',
        onOpenMealReview,
        onOpenCreateCustomFood: vi.fn(),
        onOpenWeightConfirm: vi.fn(),
      });

      const dispatcher = new AgentCommandDispatcher({
        appId: 'quomida',
        actions,
      });

      const raw =
        'qozara-cmd:v1:{"v":1,"appId":"quomida","cmdId":"flat-meal-1","action":"logmeal","date":"2026-12-22","items":[{"foodquery":"Milanesas","quantity":300,"unit":"g"},{"foodquery":"Puré","searchalias":"mashed potatoes","quantity":200,"unit":"g"},{"foodquery":"Papas fritas","quantity":150,"unit":"g"}]}';

      const result = await dispatcher.dispatchRawInput(raw, 'clipboard');
      expect(result.status).toBe('executed');
      expect(result.action).toBe('log_meal');
      expect(onOpenMealReview).toHaveBeenCalledTimes(1);
      expect(onOpenMealReview).toHaveBeenCalledWith({
        mealType: expect.stringMatching(/^meal_(breakfast|lunch|dinner|snack)$/),
        date: '2026-12-22',
        compositeDishName: undefined,
        items: [
          { foodQuery: 'Milanesas', searchAlias: undefined, quantity: 300, unit: 'g' },
          { foodQuery: 'Puré', searchAlias: 'mashed potatoes', quantity: 200, unit: 'g' },
          { foodQuery: 'Papas fritas', searchAlias: undefined, quantity: 150, unit: 'g' },
        ],
      });
    });

    it('repairs missing opening quote on unit":"g" and normalizes logmeal / mealdinner from local LLM output', async () => {
      const onOpenMealReview = vi.fn();
      const actions = buildQuomidaAgentActions({
        defaultDate: '2026-12-27',
        onOpenMealReview,
        onOpenCreateCustomFood: vi.fn(),
        onOpenWeightConfirm: vi.fn(),
      });

      const dispatcher = new AgentCommandDispatcher({
        appId: 'quomida',
        actions,
      });

      const raw =
        'qozara-cmd:v1:{"v":1,"appId":"quomida","cmdId":"a1b2c3d4e5f6","action":"logmeal","payload":{"mealType":"mealdinner","date":"2026-12-27","items":[{"foodQuery":"salchicha","quantity":100,unit":"g"}]}}';

      const result = await dispatcher.dispatchRawInput(raw, 'clipboard');
      expect(result.status).toBe('executed');
      expect(result.action).toBe('log_meal');
      expect(onOpenMealReview).toHaveBeenCalledWith({
        mealType: 'meal_dinner',
        date: '2026-12-27',
        compositeDishName: undefined,
        items: [{ foodQuery: 'salchicha', searchAlias: undefined, quantity: 100, unit: 'g' }],
      });
    });
  });
});

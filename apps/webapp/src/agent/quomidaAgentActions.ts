import {
  defineAgentAction,
  type AgentActionDescriptor,
  type AgentPromptOptions,
} from '@qozara/pwa-kit/agent-bridge';
import type { DailyLog, MealType, UserSettings } from '@quomida/domain-core';

export interface AgentMealItemDraft {
  name: string;
  quantity?: number;
  unit?: string;
  calories: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
}

export interface AgentLogMealPayload {
  mealType: MealType;
  date?: string;
  items: AgentMealItemDraft[];
}

export interface AgentLogWeightPayload {
  weightKg: number;
  date?: string;
  note?: string;
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function getLocalIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

function clampNonNegativeFinite(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function slugifyFoodName(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return slug || 'item';
}

export interface PersistAgentMealDeps {
  logFood: (
    logInput: Omit<DailyLog, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
  ) => Promise<string>;
  runAdaptiveCalibrationIfNeeded: (
    targetDate: string,
    force?: boolean,
  ) => Promise<UserSettings | null | undefined>;
  onSettingsUpdated?: (settings: UserSettings) => void;
  forceSync: () => Promise<void>;
}

/**
 * Persists confirmed agent meal items directly into `daily_logs` without polluting
 * `base_ingredients` with arbitrary per-100g densities. Uses deterministic upsert IDs
 * per `(sessionId, index)` so retries after partial failures never duplicate entries.
 */
export async function persistAgentMeal(
  payload: AgentLogMealPayload,
  sessionId: string,
  deps: PersistAgentMealDeps,
): Promise<string> {
  const targetDate = isValidIsoDate(payload.date) ? payload.date : getLocalIsoDate();
  const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'session';

  for (let index = 0; index < payload.items.length; index++) {
    const item = payload.items[index];
    const safeQuantity = Math.max(0.01, clampNonNegativeFinite(item.quantity, 1));
    const unit = typeof item.unit === 'string' && item.unit.trim() ? item.unit.trim() : 'serving';
    const portionName = `${safeQuantity} ${unit}`;
    const logId = `agent_${safeSession}_${index}`.slice(0, 100);
    const refId = `ai_agent_${targetDate}_${slugifyFoodName(item.name)}`;

    await deps.logFood({
      id: logId,
      date: targetDate,
      meal_type: payload.mealType,
      food_reference_id: refId,
      food_name: item.name.trim() || 'AI Food Item',
      quantity: safeQuantity,
      portion_name: portionName,
      macros: {
        calories: Math.round(clampNonNegativeFinite(item.calories, 0)),
        protein: Math.round(clampNonNegativeFinite(item.protein_g, 0) * 10) / 10,
        carbs: Math.round(clampNonNegativeFinite(item.carbs_g, 0) * 10) / 10,
        fats: Math.round(clampNonNegativeFinite(item.fat_g, 0) * 10) / 10,
      },
    });
  }

  try {
    const updatedSettings = await deps.runAdaptiveCalibrationIfNeeded(targetDate, true);
    if (updatedSettings && deps.onSettingsUpdated) {
      deps.onSettingsUpdated(updatedSettings);
    }
  } catch (err) {
    console.warn('[AgentBridge] Adaptive recalculation notice after persistAgentMeal:', err);
  }

  deps.forceSync().catch(console.error);
  return targetDate;
}

export const QUOMIDA_PROMPT_OPTIONS: AgentPromptOptions = {
  domainRules: [
    'Use mealType from: meal_breakfast, meal_lunch, meal_dinner, meal_snack.',
    'Estimate realistic kcal and grams (protein_g, carbs_g, fat_g) per item when the user does not provide exact numbers.',
    'Use YYYY-MM-DD for optional date when a relative day ("today", "yesterday") is mentioned.',
  ],
};

export function getDefaultMealTypeByTime(now: Date = new Date()): MealType {
  const hour = now.getHours();
  if (hour < 11) return 'meal_breakfast';
  if (hour < 16) return 'meal_lunch';
  if (hour < 21) return 'meal_dinner';
  return 'meal_snack';
}

export interface BuildQuomidaAgentActionsParams {
  defaultDate: string;
  onOpenMealReview: (payload: AgentLogMealPayload) => void;
  onOpenWeightConfirm: (payload: AgentLogWeightPayload) => void;
}

export function buildQuomidaAgentActions({
  defaultDate,
  onOpenMealReview,
  onOpenWeightConfirm,
}: BuildQuomidaAgentActionsParams): AgentActionDescriptor[] {
  const safeDefaultDate = isValidIsoDate(defaultDate) ? defaultDate : getLocalIsoDate();

  return [
    defineAgentAction<Omit<AgentLogMealPayload, 'mealType'> & { mealType?: MealType }>({
      name: 'log_meal',
      title: 'Log Meal Items',
      description:
        'Queue one or more food items with estimated calories and macros for 1-tap confirmation in Quomida.',
      inputSchema: {
        type: 'object',
        required: ['items'],
        additionalProperties: false,
        properties: {
          mealType: {
            type: 'string',
            enum: ['meal_breakfast', 'meal_lunch', 'meal_dinner', 'meal_snack'],
          },
          date: {
            type: 'string',
            maxLength: 10,
            description: 'Optional ISO date YYYY-MM-DD',
          },
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            items: {
              type: 'object',
              required: ['name', 'calories'],
              additionalProperties: false,
              properties: {
                name: { type: 'string', minLength: 1, maxLength: 200 },
                quantity: { type: 'number', minimum: 0.01, maximum: 10000 },
                unit: { type: 'string', maxLength: 40 },
                calories: { type: 'number', minimum: 0, maximum: 20000 },
                protein_g: { type: 'number', minimum: 0, maximum: 2000 },
                carbs_g: { type: 'number', minimum: 0, maximum: 2000 },
                fat_g: { type: 'number', minimum: 0, maximum: 2000 },
              },
            },
          },
        },
      },
      samplePayload: {
        mealType: 'meal_lunch',
        date: safeDefaultDate,
        items: [
          {
            name: 'Grilled chicken breast',
            quantity: 150,
            unit: 'g',
            calories: 248,
            protein_g: 46,
            carbs_g: 0,
            fat_g: 5,
          },
          {
            name: 'Steamed jasmine rice',
            quantity: 1,
            unit: 'cup',
            calories: 205,
            protein_g: 4,
            carbs_g: 45,
            fat_g: 0.4,
          },
        ],
      },
      execute: (payload) => {
        onOpenMealReview({
          mealType: payload.mealType ?? getDefaultMealTypeByTime(),
          date: isValidIsoDate(payload.date) ? payload.date : safeDefaultDate,
          items: payload.items,
        });
      },
    }),
    defineAgentAction<AgentLogWeightPayload>({
      name: 'log_weight',
      title: 'Log Body Weight',
      description: 'Queue a body weight entry (in kilograms) for 1-tap confirmation in Quomida.',
      inputSchema: {
        type: 'object',
        required: ['weightKg'],
        additionalProperties: false,
        properties: {
          weightKg: { type: 'number', minimum: 20, maximum: 500 },
          date: {
            type: 'string',
            maxLength: 10,
            description: 'Optional ISO date YYYY-MM-DD',
          },
          note: { type: 'string', maxLength: 250 },
        },
      },
      samplePayload: {
        weightKg: 74.2,
        date: safeDefaultDate,
        note: 'Morning weigh-in',
      },
      execute: (payload) => {
        onOpenWeightConfirm({
          weightKg: payload.weightKg,
          date: isValidIsoDate(payload.date) ? payload.date : safeDefaultDate,
          note: typeof payload.note === 'string' ? payload.note.slice(0, 250) : undefined,
        });
      },
    }),
  ];
}

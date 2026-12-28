import {
  defineAgentAction,
  type AgentActionDescriptor,
  type AgentPromptOptions,
} from '@qozara/pwa-kit/agent-bridge';
import {
  BatchMealResolver,
  type BaseIngredient,
  type ICatalogProvider,
  type MealType,
  type Portion,
  type Recipe,
  type RecipeFoodItem,
  type ResolvedBatchMeal,
} from '@quomida/domain-core';

export interface AgentLogMealItemQuery {
  foodQuery: string;
  searchAlias?: string;
  quantity?: number;
  unit?: string;
}

export interface AgentLogMealPayload {
  mealType?: MealType;
  date?: string;
  compositeDishName?: string;
  items: AgentLogMealItemQuery[];
}

export interface AgentCustomFoodPortion {
  name: string;
  equivalent_weight_g: number;
}

export interface AgentCreateCustomFoodPayload {
  name: string;
  calories_100g: number;
  protein_100g: number;
  carbs_100g: number;
  fats_100g: number;
  portions?: AgentCustomFoodPortion[];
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

function clampFinite(value: unknown, min: number, max: number, fallback = min): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export interface ResolveAgentMealBatchDeps {
  customIngredients: BaseIngredient[];
  customRecipes?: RecipeFoodItem[];
  customPortions?: Portion[];
  existingRecipes?: Recipe[];
  catalogProvider?: ICatalogProvider;
  locale?: string;
  batchResolver?: BatchMealResolver;
  currentHour?: number;
}

/**
 * Resolves an external agent's `log_meal` food queries strictly against Quomida's
 * local food catalog (custom recipes, custom ingredients, and SQLite catalog) via
 * `BatchMealResolver`. Never accepts or confabulates raw LLM macros.
 *
 * If an item's primary `foodQuery` is unmatched and a distinct `searchAlias` is
 * provided, retries that item once with `searchAlias`. Always defaults the review
 * modal to `'batch'` mode so users don't accidentally pollute custom recipes.
 */
export async function resolveAgentMealBatch(
  payload: AgentLogMealPayload,
  deps: ResolveAgentMealBatchDeps,
): Promise<ResolvedBatchMeal> {
  const resolver = deps.batchResolver ?? new BatchMealResolver();
  const mealType = payload.mealType ?? getDefaultMealTypeByTime();
  const rawInput = payload.items
    .map((it) => `${it.quantity ?? 1} ${it.unit ?? 'g'} ${it.foodQuery}`.trim())
    .join(', ');

  const resolved = await resolver.resolveBatch({
    rawInput,
    rawItems: payload.items.map((it) => ({
      foodQuery: it.foodQuery.trim(),
      quantity: clampFinite(it.quantity, 0.01, 10000, 1),
      unit: typeof it.unit === 'string' && it.unit.trim() ? it.unit.trim() : 'g',
      mealType,
    })),
    customIngredients: deps.customIngredients,
    customRecipes: deps.customRecipes,
    customPortions: deps.customPortions,
    catalogProvider: deps.catalogProvider,
    currentHour: deps.currentHour,
    detectedMealType: mealType,
    compositeDishName: payload.compositeDishName?.trim() || undefined,
    existingRecipes: deps.existingRecipes,
    isCompositeDish: false,
    locale: deps.locale,
  });

  // Retry unmatched items using optional canonical searchAlias (e.g. English/unaccented base name)
  let recoveredByAlias = false;
  const items = await Promise.all(
    resolved.items.map(async (item, index) => {
      const source = payload.items[index];
      const alias = typeof source?.searchAlias === 'string' ? source.searchAlias.trim() : '';
      if (!item.unmatched || !alias || alias.toLowerCase() === item.rawQuery.toLowerCase()) {
        return item;
      }
      const aliasBatch = await resolver.resolveBatch({
        rawInput: alias,
        rawItems: [
          {
            foodQuery: alias,
            quantity: clampFinite(source.quantity, 0.01, 10000, 1),
            unit: typeof source.unit === 'string' && source.unit.trim() ? source.unit.trim() : 'g',
            mealType,
          },
        ],
        customIngredients: deps.customIngredients,
        customRecipes: deps.customRecipes,
        customPortions: deps.customPortions,
        catalogProvider: deps.catalogProvider,
        currentHour: deps.currentHour,
        detectedMealType: mealType,
        existingRecipes: deps.existingRecipes,
        isCompositeDish: false,
        locale: deps.locale,
      });
      const aliasMatch = aliasBatch.items[0];
      if (aliasMatch && !aliasMatch.unmatched && aliasMatch.food) {
        recoveredByAlias = true;
        return {
          ...aliasMatch,
          id: item.id,
          rawQuery: item.rawQuery,
        };
      }
      return item;
    }),
  );

  const totalMacros = items.reduce(
    (acc, it) =>
      it.unmatched
        ? acc
        : {
            calories: Math.round((acc.calories + it.macros.calories) * 10) / 10,
            protein: Math.round((acc.protein + it.macros.protein) * 10) / 10,
            carbs: Math.round((acc.carbs + it.macros.carbs) * 10) / 10,
            fats: Math.round((acc.fats + it.macros.fats) * 10) / 10,
          },
    { calories: 0, protein: 0, carbs: 0, fats: 0 },
  );

  return {
    ...resolved,
    ...(recoveredByAlias ? { synthesizedRecipe: undefined } : {}),
    detectedMealType: mealType,
    items,
    totalMacros,
    defaultLoggingMode: 'batch',
  };
}

export const QUOMIDA_PROMPT_OPTIONS: AgentPromptOptions = {
  domainRules: [
    'For "log_meal", NEVER estimate or output calories, protein, carbs, or fat. Quomida resolves exact nutrition strictly from its local verified food catalog.',
    'Split compound meals (e.g. "salchichas con puré") into separate entries in "items"—one entry per food or side dish.',
    'For each item in "log_meal", output a clean singular/base "foodQuery" (in the user language), realistic "quantity" and "unit" (e.g. "g", "ml", "unit", "cup", "slice", "portion"), and an optional unaccented/English "searchAlias" when helpful for matching USDA/regional catalogs.',
    'Use "create_custom_food" ONLY when the user explicitly asks to create/add a new food to their Quomida catalog (for example, from a nutrition facts label photo). Always supply per-100g nutrition values.',
    'Optional "mealType" must be one of: meal_breakfast, meal_lunch, meal_dinner, meal_snack.',
    'Use YYYY-MM-DD for optional "date" when a relative day ("today", "yesterday") is mentioned.',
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
  onOpenMealReview: (payload: AgentLogMealPayload) => void | Promise<void>;
  onOpenCreateCustomFood: (payload: AgentCreateCustomFoodPayload) => void;
  onOpenWeightConfirm: (payload: AgentLogWeightPayload) => void;
}

export function buildQuomidaAgentActions({
  defaultDate,
  onOpenMealReview,
  onOpenCreateCustomFood,
  onOpenWeightConfirm,
}: BuildQuomidaAgentActionsParams): AgentActionDescriptor[] {
  const safeDefaultDate = isValidIsoDate(defaultDate) ? defaultDate : getLocalIsoDate();

  return [
    defineAgentAction<AgentLogMealPayload>({
      name: 'log_meal',
      title: 'Log Meal Items (Catalog-Grounded)',
      description:
        'Send parsed food queries, quantities, and units to Quomida. Quomida resolves every item strictly against its local verified food catalog and opens the review sheet before saving.',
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
          compositeDishName: {
            type: 'string',
            maxLength: 100,
            description: 'Optional name of the overall dish if multiple items compose one plate',
          },
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            items: {
              type: 'object',
              required: ['foodQuery'],
              additionalProperties: false,
              properties: {
                foodQuery: { type: 'string', minLength: 1, maxLength: 200 },
                searchAlias: {
                  type: 'string',
                  maxLength: 200,
                  description: 'Optional canonical English or unaccented search term for catalog fallback',
                },
                quantity: { type: 'number', minimum: 0.01, maximum: 10000 },
                unit: { type: 'string', maxLength: 40 },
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
            foodQuery: 'pechuga de pollo',
            searchAlias: 'chicken breast',
            quantity: 150,
            unit: 'g',
          },
          {
            foodQuery: 'arroz blanco cocido',
            searchAlias: 'white rice cooked',
            quantity: 1,
            unit: 'cup',
          },
        ],
      },
      execute: async (payload) => {
        await onOpenMealReview({
          mealType: payload.mealType ?? getDefaultMealTypeByTime(),
          date: isValidIsoDate(payload.date) ? payload.date : safeDefaultDate,
          compositeDishName:
            typeof payload.compositeDishName === 'string' && payload.compositeDishName.trim()
              ? payload.compositeDishName.trim().slice(0, 100)
              : undefined,
          items: payload.items.map((item) => ({
            foodQuery: item.foodQuery.trim(),
            searchAlias:
              typeof item.searchAlias === 'string' && item.searchAlias.trim()
                ? item.searchAlias.trim()
                : undefined,
            quantity: clampFinite(item.quantity, 0.01, 10000, 1),
            unit: typeof item.unit === 'string' && item.unit.trim() ? item.unit.trim() : 'g',
          })),
        });
      },
    }),
    defineAgentAction<AgentCreateCustomFoodPayload>({
      name: 'create_custom_food',
      title: 'Create Custom Catalog Food',
      description:
        'Open Quomida Ingredient Builder pre-filled with per-100g nutrition values (e.g. from a nutrition facts label) for explicit user review before adding to My Foods.',
      inputSchema: {
        type: 'object',
        required: ['name', 'calories_100g', 'protein_100g', 'carbs_100g', 'fats_100g'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 200 },
          calories_100g: { type: 'number', minimum: 0, maximum: 900 },
          protein_100g: { type: 'number', minimum: 0, maximum: 100 },
          carbs_100g: { type: 'number', minimum: 0, maximum: 100 },
          fats_100g: { type: 'number', minimum: 0, maximum: 100 },
          portions: {
            type: 'array',
            maxItems: 10,
            items: {
              type: 'object',
              required: ['name', 'equivalent_weight_g'],
              additionalProperties: false,
              properties: {
                name: { type: 'string', minLength: 1, maxLength: 60 },
                equivalent_weight_g: { type: 'number', minimum: 1, maximum: 5000 },
              },
            },
          },
        },
      },
      samplePayload: {
        name: 'Greek Yogurt Plain',
        calories_100g: 97,
        protein_100g: 9,
        carbs_100g: 3.6,
        fats_100g: 5,
        portions: [{ name: '1 pot', equivalent_weight_g: 170 }],
      },
      execute: (payload) => {
        const sanitizedPortions = Array.isArray(payload.portions)
          ? payload.portions
              .filter(
                (p) =>
                  p &&
                  typeof p.name === 'string' &&
                  p.name.trim().length > 0 &&
                  Number.isFinite(Number(p.equivalent_weight_g)) &&
                  Number(p.equivalent_weight_g) >= 1,
              )
              .slice(0, 10)
              .map((p) => ({
                name: p.name.trim().slice(0, 60),
                equivalent_weight_g: clampFinite(p.equivalent_weight_g, 1, 5000, 100),
              }))
          : undefined;

        onOpenCreateCustomFood({
          name: payload.name.trim().slice(0, 200),
          calories_100g: clampFinite(payload.calories_100g, 0, 900, 0),
          protein_100g: clampFinite(payload.protein_100g, 0, 100, 0),
          carbs_100g: clampFinite(payload.carbs_100g, 0, 100, 0),
          fats_100g: clampFinite(payload.fats_100g, 0, 100, 0),
          ...(sanitizedPortions && sanitizedPortions.length > 0
            ? { portions: sanitizedPortions }
            : {}),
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

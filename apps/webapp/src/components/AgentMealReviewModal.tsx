import React, { useState, useEffect, useRef } from 'react';
import { Check, Trash2, Utensils, X } from 'lucide-react';
import type { MealType } from '@quomida/domain-core';
import {
  getLocalIsoDate,
  isValidIsoDate,
  type AgentLogMealPayload,
  type AgentMealItemDraft,
} from '../agent/quomidaAgentActions.js';

export interface AgentMealReviewLabels {
  reviewMealTitle: string;
  mealLabel: string;
  dateLabel: string;
  breakfast: string;
  lunch: string;
  dinner: string;
  snack: string;
  totalLabel: string;
  cancel: string;
  saving: string;
  logMeal: string;
  removeItem: string;
  mealSaveError: string;
  invalidDateError: string;
  close: string;
}

const DEFAULT_LABELS: AgentMealReviewLabels = {
  reviewMealTitle: 'Review AI Meal',
  mealLabel: 'Meal',
  dateLabel: 'Date',
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
  totalLabel: 'Total',
  cancel: 'Cancel',
  saving: 'Saving…',
  logMeal: 'Log Meal',
  removeItem: 'Remove {{name}}',
  mealSaveError: 'Failed to log meal items.',
  invalidDateError: 'Please enter a valid date (YYYY-MM-DD).',
  close: 'Close',
};

export interface AgentMealReviewModalProps {
  payload: AgentLogMealPayload | null;
  onClose: () => void;
  onConfirm: (payload: AgentLogMealPayload, sessionId: string) => Promise<void>;
  labels?: Partial<AgentMealReviewLabels>;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const AgentMealReviewModal: React.FC<AgentMealReviewModalProps> = ({
  payload,
  onClose,
  onConfirm,
  labels,
}) => {
  const copy = { ...DEFAULT_LABELS, ...labels };
  const [mealType, setMealType] = useState<MealType>('meal_lunch');
  const [date, setDate] = useState('');
  const [items, setItems] = useState<AgentMealItemDraft[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const isSavingRef = useRef(false);
  const activePayloadRef = useRef<AgentLogMealPayload | null>(null);
  const sessionIdRef = useRef('');

  useEffect(() => {
    if (!payload) {
      if (!isSavingRef.current) {
        activePayloadRef.current = null;
      }
      return;
    }
    if (isSavingRef.current) {
      return;
    }
    activePayloadRef.current = payload;
    sessionIdRef.current = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setMealType(payload.mealType);
    setDate(isValidIsoDate(payload.date) ? payload.date : getLocalIsoDate());
    setItems(payload.items.map((item) => ({ ...item })));
    setError(null);
  }, [payload]);

  useEffect(() => {
    if (!payload) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const first = dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      first?.focus();
    }, 0);

    return () => {
      window.clearTimeout(focusTimer);
      returnFocusRef.current?.focus();
      returnFocusRef.current = null;
    };
  }, [Boolean(payload)]);

  useEffect(() => {
    if (!payload) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSavingRef.current) {
        onClose();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [payload, onClose]);

  if (!payload) return null;

  const mealTypeOptions: Array<{ value: MealType; label: string }> = [
    { value: 'meal_breakfast', label: copy.breakfast },
    { value: 'meal_lunch', label: copy.lunch },
    { value: 'meal_dinner', label: copy.dinner },
    { value: 'meal_snack', label: copy.snack },
  ];

  const totalCalories = Math.round(
    items.reduce((sum, item) => sum + (Number.isFinite(Number(item.calories)) ? Number(item.calories) : 0), 0),
  );
  const dateIsValid = isValidIsoDate(date);

  const handleSave = async () => {
    if (isSavingRef.current || items.length === 0 || !dateIsValid) return;
    const savePayloadRef = activePayloadRef.current;
    const saveSessionId = sessionIdRef.current;
    isSavingRef.current = true;
    setIsSaving(true);
    setError(null);
    try {
      await onConfirm({ mealType, date, items }, saveSessionId);
      if (activePayloadRef.current === savePayloadRef) {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.mealSaveError);
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="agent-meal-review-title"
      data-testid="agent-meal-review-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
    >
      <div
        ref={dialogRef}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Utensils className="h-4 w-4 text-emerald-500" />
            <h2 id="agent-meal-review-title" className="text-base font-bold">
              {copy.reviewMealTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label={copy.close}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="font-semibold text-slate-600 dark:text-slate-400">{copy.mealLabel}</span>
            <select
              data-testid="agent-meal-type-select"
              disabled={isSaving}
              value={mealType}
              onChange={(e) => setMealType(e.target.value as MealType)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {mealTypeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-600 dark:text-slate-400">{copy.dateLabel}</span>
            <input
              type="date"
              data-testid="agent-meal-date-input"
              disabled={isSaving}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
        </div>

        {!dateIsValid && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300"
          >
            {copy.invalidDateError}
          </div>
        )}

        <ul className="mb-4 space-y-2">
          {items.map((item, index) => (
            <li
              key={`${item.name}-${index}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60"
            >
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-white">{item.name}</div>
                <div className="mt-0.5 text-slate-600 dark:text-slate-400">
                  {Math.round(Number(item.calories) || 0)} kcal · P {Math.round(Number(item.protein_g) || 0)}g · C {Math.round(Number(item.carbs_g) || 0)}g · F {Math.round(Number(item.fat_g) || 0)}g
                </div>
              </div>
              <button
                type="button"
                disabled={isSaving}
                aria-label={copy.removeItem.replace('{{name}}', item.name)}
                onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== index))}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-500 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>

        {error && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
            {copy.totalLabel}: {totalCalories} kcal
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {copy.cancel}
            </button>
            <button
              type="button"
              data-testid="agent-meal-confirm-btn"
              disabled={isSaving || items.length === 0 || !dateIsValid}
              onClick={() => void handleSave()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              {isSaving ? copy.saving : copy.logMeal}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

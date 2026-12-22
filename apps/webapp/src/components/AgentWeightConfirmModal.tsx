import React, { useState, useEffect, useRef } from 'react';
import { Check, Scale, X } from 'lucide-react';
import {
  getLocalIsoDate,
  isValidIsoDate,
  type AgentLogWeightPayload,
} from '../agent/quomidaAgentActions.js';

export interface AgentWeightConfirmLabels {
  confirmWeightTitle: string;
  weightKgLabel: string;
  dateLabel: string;
  noteOptionalLabel: string;
  cancel: string;
  saving: string;
  saveWeight: string;
  weightSaveError: string;
  invalidDateError: string;
  close: string;
}

const DEFAULT_LABELS: AgentWeightConfirmLabels = {
  confirmWeightTitle: 'Confirm Weight Entry',
  weightKgLabel: 'Weight (kg)',
  dateLabel: 'Date',
  noteOptionalLabel: 'Note (optional)',
  cancel: 'Cancel',
  saving: 'Saving…',
  saveWeight: 'Save Weight',
  weightSaveError: 'Failed to log weight.',
  invalidDateError: 'Please enter a valid date (YYYY-MM-DD).',
  close: 'Close',
};

export interface AgentWeightConfirmModalProps {
  payload: AgentLogWeightPayload | null;
  onClose: () => void;
  onConfirm: (payload: AgentLogWeightPayload) => Promise<void>;
  labels?: Partial<AgentWeightConfirmLabels>;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const AgentWeightConfirmModal: React.FC<AgentWeightConfirmModalProps> = ({
  payload,
  onClose,
  onConfirm,
  labels,
}) => {
  const copy = { ...DEFAULT_LABELS, ...labels };
  const [weightKg, setWeightKg] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const isSavingRef = useRef(false);
  const activePayloadRef = useRef<AgentLogWeightPayload | null>(null);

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
    setWeightKg(String(payload.weightKg));
    setDate(isValidIsoDate(payload.date) ? payload.date : getLocalIsoDate());
    setNote((payload.note || '').slice(0, 250));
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

  const parsedWeight = Number(weightKg);
  const weightIsValid = Number.isFinite(parsedWeight) && parsedWeight >= 20 && parsedWeight <= 500;
  const dateIsValid = isValidIsoDate(date);
  const isValid = weightIsValid && dateIsValid;

  const handleSave = async () => {
    if (isSavingRef.current || !isValid) return;
    const savePayloadRef = activePayloadRef.current;
    isSavingRef.current = true;
    setIsSaving(true);
    setError(null);
    try {
      await onConfirm({
        weightKg: parsedWeight,
        date,
        note: note.trim().slice(0, 250) || undefined,
      });
      if (activePayloadRef.current === savePayloadRef) {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.weightSaveError);
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="agent-weight-confirm-title"
      data-testid="agent-weight-confirm-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-emerald-500" />
            <h2 id="agent-weight-confirm-title" className="text-base font-bold">
              {copy.confirmWeightTitle}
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

        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-slate-600 dark:text-slate-400">{copy.weightKgLabel}</span>
            <input
              type="number"
              step="0.1"
              min="20"
              max="500"
              disabled={isSaving}
              data-testid="agent-weight-input"
              value={weightKg}
              onChange={(e) => setWeightKg(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-600 dark:text-slate-400">{copy.dateLabel}</span>
            <input
              type="date"
              disabled={isSaving}
              data-testid="agent-weight-date-input"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-600 dark:text-slate-400">{copy.noteOptionalLabel}</span>
            <input
              type="text"
              maxLength={250}
              disabled={isSaving}
              data-testid="agent-weight-note-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
        </div>

        {!dateIsValid && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300"
          >
            {copy.invalidDateError}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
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
            data-testid="agent-weight-confirm-btn"
            disabled={isSaving || !isValid}
            onClick={() => void handleSave()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            {isSaving ? copy.saving : copy.saveWeight}
          </button>
        </div>
      </div>
    </div>
  );
};

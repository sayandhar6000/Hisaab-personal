/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  Loader2,
  Mic,
  Paperclip,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type {
  CalculationResult,
  CommandApiResponse,
  ExpenseApiResponse,
  ExpenseState,
  HealthApiResponse,
  ItemAllocation,
  LedgerResponse,
  LongTermDebt,
  PaymentEntry,
  ReceiptData,
  SettlementPlan,
  WorkspaceFocus,
} from './shared/types.ts';
import { AllocationsView } from './components/AllocationsView.tsx';
import { HisaabLogo } from './components/HisaabLogo.tsx';
import { LedgerDrawer } from './components/LedgerDrawer.tsx';
import { ParticipantsView } from './components/ParticipantsView.tsx';
import { PaymentsView } from './components/PaymentsView.tsx';
import { ReceiptView } from './components/ReceiptView.tsx';
import { SettlementView } from './components/SettlementView.tsx';
import { ToastStack, type ToastItem } from './components/Toast.tsx';
import { useSpeechRecognition } from './hooks/useSpeechRecognition.ts';
import { formatMoney, formatTime } from './lib/format.ts';

const VIEW_LABELS: Record<WorkspaceFocus, string> = {
  overview: 'Overview',
  receipt: 'Receipt',
  participants: 'Participants',
  allocations: 'Allocations',
  payments: 'Payments',
  settlement: 'Settlement',
};

interface ContextualChip {
  label: string;
  action: () => void;
}

const STORAGE_KEY = 'hisaab_session_v1';

export default function App() {
  const [expense, setExpense] = useState<ExpenseState | null>(null);
  const [calculation, setCalculation] = useState<CalculationResult | null>(null);
  const [settlement, setSettlement] = useState<SettlementPlan | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceFocus>('overview');
  const [mobilePane, setMobilePane] = useState<'chat' | 'canvas'>('chat');
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [ledger, setLedger] = useState<LedgerResponse>({ users: [], history: [], balances: [] });
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [isLedgerBusy, setIsLedgerBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const dragDepthRef = useRef(0);
  const inputRef = useRef('');
  const inFlightCommandRef = useRef(false);

  inputRef.current = input;

  const speech = useSpeechRecognition({
    getCurrentValue: () => inputRef.current,
    onTranscriptChange: (value) => {
      setInput(value);
      if (composerRef.current) {
        composerRef.current.style.height = 'auto';
        composerRef.current.style.height = `${Math.min(composerRef.current.scrollHeight, 112)}px`;
      }
    },
    onFinalTranscript: (value) => {
      if (value.trim() && !inFlightCommandRef.current) {
        void sendCommand(value);
      }
    },
  });

  const pushToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshLedger = useCallback(async () => {
    try {
      const res = await fetch('/api/ledger');
      if (res.ok) {
        const data = (await res.json()) as LedgerResponse;
        setLedger(data);
      }
    } catch {
      // Non-blocking background refresh
    }
  }, []);

  const applyEnvelope = useCallback(
    (data: ExpenseApiResponse, syncFocus = true) => {
      setExpense(data.expense);
      setCalculation(data.calculation);
      setSettlement(data.settlement);
      setAiConfigured(data.ai_configured);
      setHighlightedId(data.expense.highlighted_participant_id ?? null);
      if (data.notice) setNotice(data.notice);
      if (syncFocus) {
        setActiveView(data.expense.focus);
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ expense: data.expense }));
      } catch {
        // Ignore quota errors for large base64 preview images
      }
      if (data.expense.participants.length > 0) {
        void refreshLedger();
      }
    },
    [refreshLedger],
  );

  // Boot: check health + create initial workspace (or restore previous local session)
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      try {
        const healthRes = await fetch('/api/health');
        if (healthRes.ok) {
          const health = (await healthRes.json()) as HealthApiResponse;
          if (!cancelled) setAiConfigured(health.ai_configured);
        }
      } catch {
        // Health check failure handled gracefully below
      }

      const savedRaw = localStorage.getItem(STORAGE_KEY);
      if (savedRaw) {
        try {
          const parsed = JSON.parse(savedRaw) as { expense?: ExpenseState };
          if (parsed.expense && parsed.expense.id) {
            const calcRes = await fetch('/api/expense/calculate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ expense: parsed.expense }),
            });
            if (calcRes.ok && !cancelled) {
              const { calculation: calc } = (await calcRes.json()) as {
                calculation: CalculationResult;
              };
              let settleData: SettlementPlan | null = null;
              if (calc.is_ready_to_settle) {
                const sRes = await fetch('/api/expense/settle', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ expense: parsed.expense }),
                });
                if (sRes.ok) {
                  const sJson = (await sRes.json()) as { settlement: SettlementPlan };
                  settleData = sJson.settlement;
                }
              }
              setExpense(parsed.expense);
              setCalculation(calc);
              setSettlement(settleData);
              setActiveView(parsed.expense.focus ?? 'overview');
              return;
            }
          }
        } catch {
          localStorage.removeItem(STORAGE_KEY);
        }
      }

      try {
        const res = await fetch('/api/expense/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'empty' }),
        });
        if (!res.ok) throw new Error('Could not initialize workspace.');
        const data = (await res.json()) as ExpenseApiResponse;
        if (!cancelled) applyEnvelope(data);
      } catch {
        if (!cancelled) pushToast('Failed to connect to HISAAB server.', 'error');
      }
    };
    init();
    void refreshLedger();
    return () => {
      cancelled = true;
    };
  }, [applyEnvelope, pushToast, refreshLedger]);

  // Smooth auto-scroll chat stream
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [expense?.messages.length, isSending, isScanning]);

  const handleLoadDemo = async () => {
    setIsSending(true);
    setNotice(null);
    try {
      const res = await fetch('/api/expense/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'demo' }),
      });
      if (!res.ok) throw new Error('Could not load demo.');
      const data = (await res.json()) as ExpenseApiResponse;
      applyEnvelope(data, true);
      setMobilePane('canvas');
      pushToast('Loaded Cafe Central demo (₹1,650)', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load demo.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const handleNewExpense = async () => {
    setIsSending(true);
    setNotice(null);
    try {
      const res = await fetch('/api/expense/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'empty' }),
      });
      if (!res.ok) throw new Error('Could not reset workspace.');
      const data = (await res.json()) as ExpenseApiResponse;
      applyEnvelope(data, true);
      setInput('');
      localStorage.removeItem(STORAGE_KEY);
      pushToast('Started a fresh expense.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Reset failed.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const sendCommand = async (rawText: string) => {
    const message = rawText.trim();
    if (!message || !expense || isSending || inFlightCommandRef.current) return;
    if (speech.isListening) {
      speech.stopListening();
    }

    // Optimistic: add the user message to the chat immediately
    const optimisticUserMsg = {
      id: `msg_u_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      role: 'user' as const,
      text: message,
      timestamp: new Date().toISOString(),
    };
    const optimisticExpense: ExpenseState = {
      ...expense,
      messages: [...expense.messages, optimisticUserMsg],
    };
    setExpense(optimisticExpense);
    setActiveView(optimisticExpense.focus);

    inFlightCommandRef.current = true;
    setIsSending(true);
    setInput('');
    if (composerRef.current) {
      composerRef.current.style.height = 'auto';
    }
    try {
      const res = await fetch('/api/expense/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expense_id: expense.id,
          expense,
          message,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        // Graceful: instead of an error toast, add an assistant message explaining
        // what went wrong and keep the chat flowing.
        const errorMsg = json?.error || 'Could not process command.';
        const fallbackExpense: ExpenseState = {
          ...expense,
          messages: [
            ...expense.messages,
            optimisticUserMsg,
            {
              id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              role: 'assistant',
              text: `Sorry, I couldn't process that. ${errorMsg} You can try again, or say something like "Add Rahul and Priya" or "Who owes whom?".`,
              timestamp: new Date().toISOString(),
              focus: expense.focus,
              engine: 'local-demo',
              needs_clarification: false,
            },
          ],
        };
        setExpense(fallbackExpense);
        setActiveView(fallbackExpense.focus);
        return;
      }
      const data = json as CommandApiResponse;
      applyEnvelope(data, true);
      if (window.innerWidth < 1024 && data.expense.focus !== 'overview') {
        setMobilePane('canvas');
      }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Command failed.';
      const fallbackExpense: ExpenseState = {
        ...expense,
        messages: [
          ...expense.messages,
          optimisticUserMsg,
          {
            id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            role: 'assistant',
            text: `Sorry, I couldn't process that. ${errorMsg} You can try again, or say something like "Add Rahul and Priya" or "Who owes whom?".`,
            timestamp: new Date().toISOString(),
            focus: expense.focus,
            engine: 'local-demo',
            needs_clarification: false,
          },
        ],
      };
      setExpense(fallbackExpense);
      setActiveView(fallbackExpense.focus);
    } finally {
      inFlightCommandRef.current = false;
      setIsSending(false);
    }
  };

  const onAddParticipants = (names: string) => sendCommand(`Add ${names}`);

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendCommand(input);
  };

  const handleFileUpload = async (file: File) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      pushToast('Please upload a JPG, PNG, or WebP receipt image.', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      pushToast('Receipt image must be smaller than 10 MB.', 'error');
      return;
    }
    setIsScanning(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (expense?.id) formData.append('expense_id', expense.id);

      const res = await fetch('/api/receipt/scan', {
        method: 'POST',
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to scan receipt.');
      }
      applyEnvelope(json as ExpenseApiResponse, true);
      setMobilePane('canvas');
      pushToast('Receipt extracted cleanly.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Receipt scan failed.';
      pushToast(msg, 'error');
      if (msg.toLowerCase().includes('api key')) {
        setActiveView('receipt');
      }
    } finally {
      setIsScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveReceipt = async (receipt: ReceiptData) => {
    if (!expense) return;
    setIsSending(true);
    try {
      const res = await fetch('/api/expense/receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expense_id: expense.id, expense, receipt }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to save receipt.');
      applyEnvelope(json as ExpenseApiResponse, false);
      pushToast('Receipt updated.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update receipt.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const handleUpdateAllocations = async (allocations: ItemAllocation[]) => {
    if (!expense) return;
    setIsSending(true);
    try {
      const res = await fetch('/api/expense/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expense_id: expense.id, expense, allocations }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to update allocations.');
      const data = json as ExpenseApiResponse;
      const focusChanged = data.expense.focus !== activeView;
      applyEnvelope(data, true);
      if (focusChanged && data.expense.focus === 'payments') {
        pushToast('All items allocated — now add who paid.', 'info');
      } else if (focusChanged && data.expense.focus === 'settlement') {
        pushToast('Everything reconciled — settlement ready.', 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Allocation failed.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const handleSavePayments = async (payments: PaymentEntry[]) => {
    if (!expense) return;
    setIsSending(true);
    try {
      const res = await fetch('/api/expense/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expense_id: expense.id, expense, payments }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to save payments.');
      const data = json as ExpenseApiResponse;
      applyEnvelope(data, true);
      if (data.calculation.is_ready_to_settle) {
        pushToast('Payments reconciled — settlement ready.', 'success');
      } else {
        pushToast('Payments updated.', 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Payment update failed.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const handleCopySummary = (text: string) => {
    void navigator.clipboard?.writeText(text);
    pushToast('Settlement summary copied to clipboard.', 'success');
  };

  const handleRecordToLedger = async () => {
    if (!expense || isLedgerBusy) return;
    setIsLedgerBusy(true);
    try {
      const res = await fetch('/api/ledger/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expense_id: expense.id, expense }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not save to ledger.');
      setLedger(json.ledger as LedgerResponse);
      pushToast('Saved to long-term ledger.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to save to ledger.', 'error');
    } finally {
      setIsLedgerBusy(false);
    }
  };

  const handleSettlePair = async (debt: LongTermDebt) => {
    setIsLedgerBusy(true);
    try {
      const res = await fetch('/api/ledger/settle-pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from_user_id: debt.from_user_id,
          to_user_id: debt.to_user_id,
          currency: debt.currency,
          amount: debt.amount,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not mark settled.');
      setLedger(json.ledger as LedgerResponse);
      pushToast(`Marked ${debt.from_name} → ${debt.to_name} settled.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to mark settled.', 'error');
    } finally {
      setIsLedgerBusy(false);
    }
  };

  const handleDeleteHistory = async (historyId: string) => {
    setIsLedgerBusy(true);
    try {
      const res = await fetch(`/api/ledger/history/${encodeURIComponent(historyId)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not delete history entry.');
      setLedger(json.ledger as LedgerResponse);
      pushToast('Removed from payment history.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setIsLedgerBusy(false);
    }
  };

  const handleClearLedger = async (scope: 'balances' | 'history' | 'all') => {
    setIsLedgerBusy(true);
    try {
      const res = await fetch('/api/ledger/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not clear ledger.');
      setLedger(json.ledger as LedgerResponse);
      pushToast(
        scope === 'balances'
          ? 'Cleared long-term balances.'
          : scope === 'history'
            ? 'Cleared payment history and balances.'
            : 'Cleared all saved users, history, and balances.',
        'info',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Clear failed.', 'error');
    } finally {
      setIsLedgerBusy(false);
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setIsDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileUpload(file);
    }
  };

  const hasReceipt = Boolean(expense?.receipt);
  const canUndo = (expense?.undo_stack.length ?? 0) > 0;
  const currency = calculation?.currency ?? 'INR';

  const statusText = !expense?.receipt
    ? 'Ready'
    : calculation?.is_ready_to_settle
      ? 'Ready to settle'
      : expense.participants.length === 0
        ? 'Add participants'
        : calculation && calculation.unallocated_item_ids.length > 0
          ? `${calculation.unallocated_item_ids.length} item(s) unassigned`
          : calculation && !calculation.payments_reconciled
            ? 'Payments needed'
            : 'In progress';

  const contextualChips: ContextualChip[] = (() => {
    if (!expense || !calculation) return [];
    const chips: ContextualChip[] = [];

    if (!hasReceipt) {
      chips.push({ label: 'Try a demo', action: () => void handleLoadDemo() });
      chips.push({ label: 'Upload a receipt', action: () => fileInputRef.current?.click() });
      return chips;
    }

    if (expense.participants.length === 0) {
      chips.push({
        label: 'Add participants',
        action: () => {
          setInput('Add Rahul, Priya and Arjun.');
          composerRef.current?.focus();
        },
      });
      if (activeView !== 'receipt') {
        chips.push({
          label: 'Review receipt',
          action: () => {
            setActiveView('receipt');
            setMobilePane('canvas');
          },
        });
      }
      return chips;
    }

    if (calculation.unallocated_item_ids.length > 0) {
      chips.push({
        label: 'Allocate remaining items',
        action: () => void sendCommand('Split the remaining items equally.'),
      });
      if (activeView !== 'receipt' && expense.receipt && expense.receipt.uncertain_fields.length > 0) {
        chips.push({
          label: 'Verify receipt',
          action: () => {
            setActiveView('receipt');
            setMobilePane('canvas');
          },
        });
      }
      return chips;
    }

    if (!calculation.payments_reconciled) {
      if (activeView !== 'payments') {
        chips.push({
          label: 'Next: Who paid?',
          action: () => {
            setActiveView('payments');
            setMobilePane('canvas');
            composerRef.current?.focus();
          },
        });
      } else {
        chips.push({
          label: 'Split payment equally',
          action: () =>
            void sendCommand(
              `Split the payment equally between ${expense.participants.map((p) => p.name).join(' and ')}.`,
            ),
        });
      }
      return chips;
    }

    if (calculation.is_ready_to_settle && activeView !== 'settlement') {
      chips.push({
        label: 'View settlement',
        action: () => void sendCommand('Who owes whom?'),
      });
    }

    return chips;
  })();

  return (
    <div
      className="relative flex h-screen flex-col overflow-hidden bg-[#07090f] text-[#eef1f7]"
      onDragEnter={handleDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden shared file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFileUpload(file);
        }}
      />

      {/* Global Drag & Drop Overlay */}
      <AnimatePresence>
        {isDragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-40 flex items-center justify-center bg-[#07090f]/85 backdrop-blur-sm p-6"
          >
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#7c6cf6] bg-[#101526]/90 px-12 py-14 text-center">
              <Upload className="h-9 w-9 text-[#8b7cff] mb-3" />
              <p className="font-display text-lg font-semibold text-white">Drop receipt to scan</p>
              <p className="mt-1 text-xs text-slate-400">JPG, PNG, or WebP · Max 10 MB</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top Navigation Bar (clean 3-zone contract) */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-6 border-b border-white/[0.07] bg-[#090c14]/90 px-5 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setActiveView('overview')}
          className="cursor-pointer focus-visible:outline-none"
          aria-label="HISAAB Home"
        >
          <HisaabLogo />
        </button>

        <div className="hidden md:flex items-center gap-2.5 text-sm min-w-0">
          <span className="font-medium text-[#eef1f7] truncate">
            {expense?.title ?? 'Untitled Expense'}
          </span>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">{statusText}</span>
          {expense?.receipt && (
            <>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="font-numeric text-xs text-slate-300 whitespace-nowrap shrink-0">
                {formatMoney(expense.receipt.total, currency)}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setLedgerOpen(true);
              void refreshLedger();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111622] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#192132] transition-colors whitespace-nowrap shrink-0"
          >
            <BookOpen className="h-3.5 w-3.5 text-[#8b7cff]" />
            <span>Ledger</span>
            {ledger.balances.length > 0 && (
              <span className="font-numeric text-[10px] text-amber-400">
                {ledger.balances.length}
              </span>
            )}
          </button>

          <button
            type="button"
            disabled={isSending || isScanning}
            onClick={handleNewExpense}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111622] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#192132] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New expense
          </button>
        </div>
      </header>

      {/* Mobile Pane Switcher */}
      <div className="flex lg:hidden border-b border-white/[0.07] bg-[#090c14] px-4 py-1.5 gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setMobilePane('chat')}
          className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
            mobilePane === 'chat'
              ? 'bg-[#171e2f] text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Conversation
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('canvas')}
          className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
            mobilePane === 'canvas'
              ? 'bg-[#171e2f] text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          {VIEW_LABELS[activeView] ?? 'Workspace'}
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* LEFT PANE: Conversational Command Interface */}
        <section
          className={`${
            mobilePane === 'chat' ? 'flex' : 'hidden'
          } lg:flex w-full lg:w-[42%] lg:max-w-[520px] xl:max-w-[560px] shrink-0 flex-col border-r border-white/[0.07] bg-[#080b12]`}
        >
          {/* Subtle optional notice banner when API key is not set */}
          {notice && aiConfigured === false && (
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-[#101524] px-4 py-2 text-[11px] text-slate-400">
              <span className="truncate">{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-slate-500 hover:text-slate-300 shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Conversation History */}
          <div className="flex-1 overflow-y-auto px-5 py-6 space-y-5">
            {expense?.messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 text-[13.5px] leading-relaxed ${
                      isUser
                        ? 'bg-[#1a2235] text-[#eef1f7] rounded-br-sm border border-white/[0.07]'
                        : msg.needs_clarification
                          ? 'bg-amber-500/[0.08] text-amber-100 rounded-bl-sm border border-amber-500/25'
                          : 'bg-[#0e131e] text-slate-200 rounded-bl-sm border border-white/[0.06]'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                    {msg.action_summary && msg.action_summary.length > 0 && (
                      <div className="mt-2.5 space-y-1 border-t border-white/[0.06] pt-2 text-[11.5px] text-slate-400">
                        {msg.action_summary.map((item, i) => (
                          <div key={i} className="flex items-center gap-1.5">
                            <Check className="h-3 w-3 text-[#8b7cff] shrink-0" />
                            <span>{item}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="mt-1 px-1 flex items-center gap-2 text-[11px] text-slate-600">
                    <span>{formatTime(msg.timestamp)}</span>
                    {!isUser && msg.engine === 'local-demo' && (
                      <span>· Local parser</span>
                    )}
                  </div>
                </motion.div>
              );
            })}

            {(isSending || isScanning) && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#0e131e] px-4 py-3 text-xs text-slate-300 w-fit"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8b7cff]" />
                <span>{isScanning ? 'Extracting receipt items…' : 'Updating your split…'}</span>
              </motion.div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Contextual Suggestions + Voice Status + Primary Chat Composer */}
          <div className="border-t border-white/[0.07] bg-[#090c14] px-4 pb-3.5 pt-3 space-y-2">
            {contextualChips.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                {contextualChips.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    disabled={isSending || isScanning}
                    onClick={chip.action}
                    className="rounded-lg border border-white/[0.08] bg-[#101522] px-2.5 py-1 text-[11.5px] font-medium text-slate-300 hover:border-[#7c6cf6]/50 hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            <AnimatePresence initial={false}>
              {speech.isListening && (
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.14 }}
                  className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-1.5 text-[11.5px] text-rose-200"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-2 w-2 rounded-full bg-rose-400 animate-pulse shrink-0" />
                    <span className="truncate">
                      {speech.interimText
                        ? `Listening: "${speech.interimText}"`
                        : 'Listening… speak naturally, then review before sending.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={speech.stopListening}
                    className="text-[11px] font-medium text-rose-200 hover:text-white shrink-0"
                  >
                    Stop
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {speech.error && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-1.5 text-[11.5px] text-amber-200">
                <span>{speech.error}</span>
                <button
                  type="button"
                  onClick={speech.clearError}
                  className="text-amber-300/70 hover:text-amber-100 shrink-0"
                  aria-label="Dismiss voice error"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <form
              onSubmit={handleFormSubmit}
              className={`flex items-end gap-1.5 rounded-xl border bg-[#0d121d] p-2 transition-colors ${
                speech.isListening
                  ? 'border-rose-400/60'
                  : 'border-white/[0.11] focus-within:border-[#7c6cf6]/70'
              }`}
            >
              <button
                type="button"
                disabled={isScanning}
                onClick={() => fileInputRef.current?.click()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.05] hover:text-slate-100 transition-colors"
                aria-label="Upload receipt image"
                title="Upload receipt image"
              >
                <Paperclip className="h-4 w-4" />
              </button>

              <textarea
                ref={composerRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendCommand(input);
                  }
                }}
                placeholder={
                  speech.isListening
                    ? 'Listening…'
                    : 'Say it naturally… e.g. "Sayan eats first 3" or "Everything shared except item 7"'
                }
                className="max-h-28 flex-1 resize-none bg-transparent py-2 text-sm text-[#eef1f7] placeholder:text-slate-500 focus:outline-none"
              />

              <button
                type="button"
                disabled={!speech.isSupported || isSending || isScanning}
                onClick={() => {
                  if (speech.isListening) {
                    speech.stopListening();
                  } else {
                    speech.startListening();
                  }
                }}
                aria-label={
                  !speech.isSupported
                    ? 'Voice input unavailable in this browser'
                    : speech.isListening
                      ? 'Stop voice input'
                      : 'Start voice input'
                }
                aria-pressed={speech.isListening}
                title={
                  !speech.isSupported
                    ? 'Voice input is not supported in this browser'
                    : speech.isListening
                      ? 'Stop recording'
                      : 'Speak your command'
                }
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-35 ${
                  speech.isListening
                    ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/50 hover:bg-rose-500/30'
                    : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100'
                }`}
              >
                {speech.isListening ? (
                  <Square className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              {canUndo && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => void sendCommand('Undo my last change')}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.05] hover:text-slate-100 transition-colors"
                  aria-label="Undo last action"
                  title="Undo last action"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}

              <button
                type="submit"
                disabled={isSending || !input.trim()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#7c6cf6] text-white hover:bg-[#6d5ce8] disabled:bg-white/[0.08] disabled:text-slate-500 transition-colors"
                aria-label="Send message"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </form>

            {!speech.isSupported && (
              <p className="px-1 text-[11px] text-slate-500">
                Voice input isn&rsquo;t supported in this browser — type your commands above.
              </p>
            )}
          </div>
        </section>

        {/* RIGHT PANE: Adaptive Context Canvas */}
        <main
          className={`${
            mobilePane === 'canvas' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-w-0 flex-col bg-[#07090f] overflow-hidden`}
        >
          {/* Minimal Context Status Header (replaces persistent VIEW_TABS toolbar) */}
          {hasReceipt && calculation && (
            <div className="flex items-center justify-between gap-4 border-b border-white/[0.06] bg-[#090c14]/50 px-6 py-2.5 lg:px-8 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-1.5 w-1.5 rounded-full bg-[#7c6cf6] shrink-0" aria-hidden="true" />
                <span className="text-xs font-medium text-slate-300 truncate">
                  {VIEW_LABELS[activeView]}
                </span>
                {expense && expense.participants.length > 0 && activeView === 'participants' && (
                  <span className="font-numeric text-[11px] text-slate-500">
                    {expense.participants.length}
                  </span>
                )}
                {activeView === 'allocations' && calculation.unallocated_item_ids.length > 0 && (
                  <span className="font-numeric text-[11px] text-amber-400">
                    {calculation.unallocated_item_ids.length} left
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-400 whitespace-nowrap shrink-0">
                <span>
                  Paid{' '}
                  <strong className="font-numeric font-medium text-slate-200">
                    {formatMoney(calculation.total_paid, currency)}
                  </strong>
                </span>
                <span aria-hidden="true">/</span>
                <span>
                  Total{' '}
                  <strong className="font-numeric font-medium text-[#eef1f7]">
                    {formatMoney(calculation.bill_total, currency)}
                  </strong>
                </span>
              </div>
            </div>
          )}

          {/* Dynamic Contextual Canvas Content */}
          <div className="flex-1 overflow-y-auto px-6 py-7 lg:px-8">
            <div className="mx-auto max-w-4xl">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeView}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                >
                  {activeView === 'overview' && expense && calculation && (
                    <OverviewPanel
                      expense={expense}
                      calculation={calculation}
                      settlement={settlement}
                      onLoadDemo={handleLoadDemo}
                      onUploadClick={() => fileInputRef.current?.click()}
                      onJumpToView={setActiveView}
                      isBusy={isSending || isScanning}
                    />
                  )}

                  {activeView === 'receipt' && expense && calculation && (
                    <ReceiptView
                      receipt={expense.receipt}
                      calculation={calculation}
                      onSaveReceipt={handleSaveReceipt}
                      onUploadClick={() => fileInputRef.current?.click()}
                      onLoadDemo={handleLoadDemo}
                      isBusy={isSending || isScanning}
                    />
                  )}

                  {activeView === 'participants' && expense && calculation && (
                    <ParticipantsView
                      participants={expense.participants}
                      calculation={calculation}
                      onAddParticipants={onAddParticipants}
                      onRemoveParticipant={(name) => sendCommand(`Remove ${name}`)}
                      onInspectParticipant={(name) => {
                        void sendCommand(`Show ${name}'s expenses.`);
                      }}
                      onFocusComposer={() => {
                        setMobilePane('chat');
                        setTimeout(() => composerRef.current?.focus(), 60);
                      }}
                      isBusy={isSending}
                    />
                  )}

                  {activeView === 'allocations' && expense && calculation && (
                    <AllocationsView
                      receipt={expense.receipt}
                      participants={expense.participants}
                      allocations={expense.allocations}
                      calculation={calculation}
                      highlightedParticipantId={highlightedId}
                      onHighlightParticipant={setHighlightedId}
                      onUpdateAllocations={handleUpdateAllocations}
                      onSplitAllEqually={() => sendCommand('Split all items equally')}
                      isBusy={isSending}
                    />
                  )}

                  {activeView === 'payments' && expense && calculation && (
                    <PaymentsView
                      participants={expense.participants}
                      payments={expense.payments}
                      calculation={calculation}
                      onSavePayments={handleSavePayments}
                      onSplitPaymentEqually={() =>
                        sendCommand(
                          `Split the payment equally between ${expense.participants.map((p) => p.name).join(' and ')}.`,
                        )
                      }
                      onFullBillPaidBy={(name) =>
                        sendCommand(`Only ${name} paid the entire bill.`)
                      }
                      isBusy={isSending}
                    />
                  )}

                  {activeView === 'settlement' && expense && calculation && (
                    <SettlementView
                      participants={expense.participants}
                      calculation={calculation}
                      settlement={settlement}
                      onJumpToView={setActiveView}
                      onCopySummary={handleCopySummary}
                      onRecordToLedger={handleRecordToLedger}
                      isRecordedInLedger={ledger.history.some((h) => h.expense_id === expense.id)}
                      isBusy={isLedgerBusy}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </main>
      </div>

      <LedgerDrawer
        open={ledgerOpen}
        onClose={() => setLedgerOpen(false)}
        ledger={ledger}
        isBusy={isLedgerBusy || isSending}
        canQuickAddUsers={Boolean(expense)}
        onSettlePair={handleSettlePair}
        onDeleteHistory={handleDeleteHistory}
        onClearScope={handleClearLedger}
        onQuickAddUser={async (name) => {
          setLedgerOpen(false);
          await onAddParticipants(name);
        }}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

function OverviewPanel({
  expense,
  calculation,
  settlement,
  onLoadDemo,
  onUploadClick,
  onJumpToView,
  isBusy,
}: {
  expense: ExpenseState;
  calculation: CalculationResult;
  settlement: SettlementPlan | null;
  onLoadDemo: () => void;
  onUploadClick: () => void;
  onJumpToView: (view: WorkspaceFocus) => void;
  isBusy: boolean;
}) {
  if (!expense.receipt) {
    return (
      <div className="py-6 lg:py-12 space-y-10">
        {/* Hero focal anchor */}
        <div className="max-w-xl space-y-4">
          <h1 className="font-display text-4xl sm:text-[44px] font-bold tracking-[-0.03em] leading-[1.08] text-[#eef1f7] [text-wrap:balance]">
            Just say it.
            <br />
            <span className="bg-gradient-to-r from-[#a79bff] to-[#639bff] bg-clip-text text-transparent">
              We&rsquo;ll split it.
            </span>
          </h1>
          <p className="text-[15px] leading-relaxed text-slate-400">
            Drop a restaurant receipt, describe who shared what and who paid, and get an exact
            multi-payer settlement without spreadsheets or awkward follow-ups.
          </p>
        </div>

        {/* Interactive dropzone + primary actions */}
        <div className="grid grid-cols-1 md:grid-cols-[1.2fr_1fr] gap-5 items-stretch">
          <button
            type="button"
            onClick={onUploadClick}
            disabled={isBusy}
            className="group flex flex-col items-start justify-between rounded-2xl border border-dashed border-white/[0.16] bg-[#0c1019] p-6 text-left hover:border-[#7c6cf6]/70 hover:bg-[#101627] transition-all disabled:opacity-50 min-h-[190px]"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#141b2c] text-[#9b8eff] group-hover:scale-105 transition-transform">
              <Upload className="h-5 w-5" />
            </div>
            <div className="mt-6">
              <p className="font-display text-base font-semibold text-[#eef1f7]">
                Upload a receipt
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Drag and drop JPG, PNG, or WebP anywhere — or click to browse.
              </p>
            </div>
          </button>

          <div className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#0e1320] p-6 min-h-[190px]">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#a599ff] font-medium">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Instant walkthrough</span>
              </div>
              <p className="mt-2 font-display text-base font-semibold text-[#eef1f7]">
                Cafe Central demo
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                ₹1,650 bill · 4 items · 4 diners · 2 payers. Fully editable via chat or clicks.
              </p>
            </div>

            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={onLoadDemo}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#7c6cf6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#6d5ce8] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                Try demo
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onJumpToView('receipt')}
                className="text-xs font-medium text-slate-400 hover:text-white transition-colors whitespace-nowrap"
              >
                Enter manually
              </button>
            </div>
          </div>
        </div>

        {/* Clean 3-column flow preview (no boxes, just crisp whitespace & hairlines) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 border-t border-white/[0.07] pt-7">
          <div>
            <p className="font-numeric text-[11px] text-slate-500">01</p>
            <p className="mt-1 text-sm font-semibold text-[#eef1f7]">Scan or describe</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Line items, quantities, tax, service charge, and discounts extracted in structured JSON.
            </p>
          </div>
          <div>
            <p className="font-numeric text-[11px] text-slate-500">02</p>
            <p className="mt-1 text-sm font-semibold text-[#eef1f7]">Exact decimal math</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Integer paise arithmetic with deterministic rounding guarantees shares sum to the exact bill.
            </p>
          </div>
          <div>
            <p className="font-numeric text-[11px] text-slate-500">03</p>
            <p className="mt-1 text-sm font-semibold text-[#eef1f7]">Optimized settlement</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Multi-payer balances resolved with a greedy transfer plan so everyone ends at ₹0.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Active expense overview summary
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <p className="text-xs text-slate-400">Current expense</p>
          <h2 className="mt-1 font-display text-2xl font-bold text-[#eef1f7]">
            {expense.receipt.restaurant}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {expense.receipt.items.length} items · {expense.participants.length} people ·{' '}
            {expense.payments.length} payer{expense.payments.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs text-slate-400">Bill total</p>
          <p className="mt-0.5 font-numeric text-3xl font-semibold text-[#eef1f7]">
            {formatMoney(calculation.bill_total, calculation.currency)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => onJumpToView('receipt')}
          className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-4 text-left hover:border-white/[0.16] transition-colors"
        >
          <p className="text-xs text-slate-400">Receipt</p>
          <p className="mt-1 font-numeric text-base font-semibold text-[#eef1f7]">
            {expense.receipt.items.length} items · {formatMoney(calculation.subtotal, calculation.currency)} sub
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Tax {formatMoney(calculation.tax, calculation.currency)}
            {calculation.discount > 0 ? ` · Discount ${formatMoney(calculation.discount, calculation.currency)}` : ''}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onJumpToView('allocations')}
          className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-4 text-left hover:border-white/[0.16] transition-colors"
        >
          <p className="text-xs text-slate-400">Allocations</p>
          <p className="mt-1 font-numeric text-base font-semibold text-[#eef1f7]">
            {calculation.unallocated_item_ids.length === 0
              ? 'All items assigned'
              : `${calculation.unallocated_item_ids.length} item(s) unassigned`}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Allocated {formatMoney(calculation.total_allocated, calculation.currency)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onJumpToView('payments')}
          className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-4 text-left hover:border-white/[0.16] transition-colors"
        >
          <p className="text-xs text-slate-400">Payments</p>
          <p className="mt-1 font-numeric text-base font-semibold text-[#eef1f7]">
            {formatMoney(calculation.total_paid, calculation.currency)} paid
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {calculation.payments_reconciled
              ? 'Matches bill total'
              : `${formatMoney(Math.abs(calculation.payment_discrepancy), calculation.currency)} discrepancy`}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onJumpToView('settlement')}
          className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-4 text-left hover:border-[#7c6cf6]/50 transition-colors"
        >
          <p className="text-xs text-slate-400">Settlement</p>
          <p className="mt-1 font-numeric text-base font-semibold text-[#eef1f7]">
            {settlement
              ? `${settlement.transfer_count} transfer${settlement.transfer_count === 1 ? '' : 's'}`
              : 'Pending reconciliation'}
          </p>
          <p className="mt-1 text-xs text-[#9f93ff]">View transfer plan →</p>
        </button>
      </div>
    </div>
  );
}

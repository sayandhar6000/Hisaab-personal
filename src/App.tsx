/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  ArrowUp,
  Check,
  Loader2,
  Paperclip,
  Plus,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  CalculationResult,
  CommandApiResponse,
  ExpenseApiResponse,
  ExpenseState,
  HealthApiResponse,
  ItemAllocation,
  PaymentEntry,
  ReceiptData,
  SettlementPlan,
  WorkspaceFocus,
} from './shared/types.ts';
import { AllocationsView } from './components/AllocationsView.tsx';
import { HisaabLogo } from './components/HisaabLogo.tsx';
import { ParticipantsView } from './components/ParticipantsView.tsx';
import { PaymentsView } from './components/PaymentsView.tsx';
import { ReceiptView } from './components/ReceiptView.tsx';
import { SettlementView } from './components/SettlementView.tsx';
import { ToastStack, type ToastItem } from './components/Toast.tsx';
import { formatMoney, formatTime } from './lib/format.ts';

const VIEW_TABS: Array<{ id: WorkspaceFocus; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'receipt', label: 'Receipt' },
  { id: 'participants', label: 'People' },
  { id: 'allocations', label: 'Allocations' },
  { id: 'payments', label: 'Payments' },
  { id: 'settlement', label: 'Settlement' },
];

const QUICK_COMMANDS = [
  { label: 'Try a demo', kind: 'demo' as const },
  { label: 'Upload a receipt', kind: 'upload' as const },
  { label: 'Add participants', kind: 'prefill' as const, text: 'Add Rahul, Arjun, Priya and Neha.' },
  { label: 'Split equally', kind: 'send' as const, text: 'Split the remaining items equally.' },
  { label: 'Who owes whom?', kind: 'send' as const, text: 'Who owes whom?' },
];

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

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const dragDepthRef = useRef(0);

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
    },
    [],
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
    return () => {
      cancelled = true;
    };
  }, [applyEnvelope, pushToast]);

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
    if (!message || !expense || isSending) return;
    setIsSending(true);
    setInput('');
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
        throw new Error(json?.error || 'Could not process command.');
      }
      const data = json as CommandApiResponse;
      applyEnvelope(data, true);
      if (window.innerWidth < 1024 && data.expense.focus !== 'overview') {
        setMobilePane('canvas');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Command failed.', 'error');
    } finally {
      setIsSending(false);
    }
  };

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
      applyEnvelope(json as ExpenseApiResponse, false);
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
      applyEnvelope(json as ExpenseApiResponse, false);
      pushToast('Payments updated.', 'success');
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
      : calculation && calculation.unallocated_item_ids.length > 0
        ? `${calculation.unallocated_item_ids.length} item(s) unassigned`
        : calculation && !calculation.payments_reconciled
          ? 'Payments need reconciliation'
          : 'In progress';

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

        <div className="flex items-center gap-2.5 shrink-0">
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
          {VIEW_TABS.find((t) => t.id === activeView)?.label ?? 'Workspace'}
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

          {/* Suggested Quick Commands + Composer */}
          <div className="border-t border-white/[0.07] bg-[#090c14] px-4 pb-4 pt-3 space-y-2.5">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              {QUICK_COMMANDS.map((cmd) => (
                <button
                  key={cmd.label}
                  type="button"
                  disabled={isSending || isScanning}
                  onClick={() => {
                    if (cmd.kind === 'demo') void handleLoadDemo();
                    else if (cmd.kind === 'upload') fileInputRef.current?.click();
                    else if (cmd.kind === 'prefill') {
                      setInput(cmd.text);
                      composerRef.current?.focus();
                    } else if (cmd.kind === 'send') {
                      void sendCommand(cmd.text);
                    }
                  }}
                  className="rounded-lg border border-white/[0.08] bg-[#101522] px-2.5 py-1.5 text-[11.5px] font-medium text-slate-300 hover:border-[#7c6cf6]/45 hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
                >
                  {cmd.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={handleFormSubmit}
              className="flex items-end gap-2 rounded-xl border border-white/[0.11] bg-[#0d121d] p-2 focus-within:border-[#7c6cf6]/70 transition-colors"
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
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendCommand(input);
                  }
                }}
                placeholder='Say it naturally… e.g. "Arjun paid ₹500"'
                className="max-h-28 flex-1 resize-none bg-transparent py-2 text-sm text-[#eef1f7] placeholder:text-slate-500 focus:outline-none"
              />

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
          </div>
        </section>

        {/* RIGHT PANE: Adaptive Context Canvas */}
        <main
          className={`${
            mobilePane === 'canvas' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-w-0 flex-col bg-[#07090f] overflow-hidden`}
        >
          {/* Workspace Segmented View Toolbar */}
          <div className="flex items-center justify-between gap-4 border-b border-white/[0.07] bg-[#090c14]/60 px-6 py-2.5 shrink-0 overflow-x-auto">
            <div className="flex items-center gap-1" role="tablist" aria-label="Workspace views">
              {VIEW_TABS.map((tab) => {
                const active = activeView === tab.id;
                const badgeCount =
                  tab.id === 'participants'
                    ? expense?.participants.length
                    : tab.id === 'allocations'
                      ? calculation?.unallocated_item_ids.length
                      : tab.id === 'settlement'
                        ? settlement?.transfer_count
                        : undefined;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveView(tab.id)}
                    className={`relative rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#171e2f] text-white'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {badgeCount !== undefined && badgeCount > 0 && tab.id === 'allocations' && (
                      <span className="ml-1.5 font-numeric text-[10px] text-amber-400">
                        {badgeCount}
                      </span>
                    )}
                    {badgeCount !== undefined && badgeCount > 0 && tab.id !== 'allocations' && (
                      <span className="ml-1.5 font-numeric text-[10px] text-slate-500">
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {hasReceipt && calculation && (
              <div className="hidden xl:flex items-center gap-3 text-xs text-slate-400 whitespace-nowrap shrink-0">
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
            )}
          </div>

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
                      onAddParticipants={(names) => sendCommand(`Add ${names}`)}
                      onRemoveParticipant={(name) => sendCommand(`Remove ${name}`)}
                      onInspectParticipant={(id) => {
                        setHighlightedId(id);
                        setActiveView('allocations');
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
                          `Split the payment between ${expense.participants.map((p) => p.name).join(' and ')}`,
                        )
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
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </main>
      </div>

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

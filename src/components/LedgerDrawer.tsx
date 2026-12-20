import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  History,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { LedgerResponse, LongTermDebt } from '../shared/types.ts';
import { formatMoney, getAvatarStyle, getInitials } from '../lib/format.ts';

interface LedgerDrawerProps {
  open: boolean;
  onClose: () => void;
  ledger: LedgerResponse;
  isBusy: boolean;
  canQuickAddUsers: boolean;
  onSettlePair: (debt: LongTermDebt) => Promise<void>;
  onDeleteHistory: (historyId: string) => Promise<void>;
  onClearScope: (scope: 'balances' | 'history' | 'all') => Promise<void>;
  onQuickAddUser: (name: string) => Promise<void>;
}

type DrawerSection = 'balances' | 'history' | 'users';

function formatRecordedDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function LedgerDrawer({
  open,
  onClose,
  ledger,
  isBusy,
  canQuickAddUsers,
  onSettlePair,
  onDeleteHistory,
  onClearScope,
  onQuickAddUser,
}: LedgerDrawerProps) {
  const [section, setSection] = useState<DrawerSection>('balances');
  const [confirmScope, setConfirmScope] = useState<'balances' | 'history' | 'all' | null>(null);

  const handleConfirmClear = async () => {
    if (!confirmScope) return;
    const scope = confirmScope;
    setConfirmScope(null);
    await onClearScope(scope);
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#04060b]/75 backdrop-blur-xs"
          />

          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-white/[0.08] bg-[#090c14] shadow-2xl"
            aria-label="Long-term ledger"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <BookOpen className="h-4 w-4 text-[#8b7cff]" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#eef1f7]">
                    Long-term ledger
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Stored in database across bills
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white transition-colors"
                aria-label="Close ledger"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Section Selector */}
            <div className="flex items-center gap-1 border-b border-white/[0.07] px-5 py-2.5">
              <button
                type="button"
                onClick={() => {
                  setSection('balances');
                  setConfirmScope(null);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  section === 'balances'
                    ? 'bg-[#171e2f] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Who owes who
                {ledger.balances.length > 0 && (
                  <span className="ml-1.5 font-numeric text-[10px] text-amber-400">
                    {ledger.balances.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSection('history');
                  setConfirmScope(null);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  section === 'history'
                    ? 'bg-[#171e2f] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                History
                {ledger.history.length > 0 && (
                  <span className="ml-1.5 font-numeric text-[10px] text-slate-500">
                    {ledger.history.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSection('users');
                  setConfirmScope(null);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  section === 'users'
                    ? 'bg-[#171e2f] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Users
                {ledger.users.length > 0 && (
                  <span className="ml-1.5 font-numeric text-[10px] text-slate-500">
                    {ledger.users.length}
                  </span>
                )}
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
              {section === 'balances' && (
                <>
                  {ledger.balances.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-14 text-center">
                      <CheckCircle2 className="h-8 w-8 text-emerald-400/70 mb-2.5" />
                      <p className="text-sm font-medium text-slate-200">All settled up</p>
                      <p className="mt-1 max-w-xs text-xs text-slate-400">
                        Save a reconciled bill to track cumulative balances across multiple expenses.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {ledger.balances.map((debt) => (
                        <div
                          key={debt.id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0e1320] px-3.5 py-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-sm font-medium">
                              <span className="text-rose-200 truncate">{debt.from_name}</span>
                              <ArrowRight className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                              <span className="text-emerald-200 truncate">{debt.to_name}</span>
                            </div>
                            <p className="mt-0.5 font-numeric text-base font-semibold text-[#eef1f7]">
                              {formatMoney(debt.amount, debt.currency)}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void onSettlePair(debt)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Mark settled
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {section === 'history' && (
                <>
                  {ledger.history.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-14 text-center">
                      <History className="h-8 w-8 text-slate-600 mb-2.5" />
                      <p className="text-sm font-medium text-slate-200">No payment history yet</p>
                      <p className="mt-1 max-w-xs text-xs text-slate-400">
                        Reconcile a bill and click &ldquo;Save to ledger&rdquo; to archive it here.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {ledger.history.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-xl border border-white/[0.08] bg-[#0e1320] px-3.5 py-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-semibold text-[#eef1f7] truncate">
                                  {item.title}
                                </p>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                    item.kind === 'settlement'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'bg-[#7c6cf6]/15 text-[#b3a8ff]'
                                  }`}
                                >
                                  {item.kind === 'settlement' ? 'Settled' : 'Bill'}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {formatRecordedDate(item.recorded_at)}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-numeric text-sm font-semibold text-[#eef1f7]">
                                {formatMoney(item.bill_total, item.currency)}
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void onDeleteHistory(item.id)}
                                className="rounded-md p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400 transition-colors"
                                aria-label={`Delete ${item.title}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {item.payments.length > 0 && (
                            <p className="text-[11.5px] text-slate-400">
                              Paid:{' '}
                              {item.payments
                                .map((p) => `${p.name} (${formatMoney(p.amount, item.currency)})`)
                                .join(', ')}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {section === 'users' && (
                <>
                  {ledger.users.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-14 text-center">
                      <Users className="h-8 w-8 text-slate-600 mb-2.5" />
                      <p className="text-sm font-medium text-slate-200">No saved users yet</p>
                      <p className="mt-1 max-w-xs text-xs text-slate-400">
                        People added to any bill are automatically saved here for future splits.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#0e1320]">
                      {ledger.users.map((user) => {
                        const style = getAvatarStyle(user.color_index);
                        return (
                          <div
                            key={user.id}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${style.bg} ${style.text} ${style.ring}`}
                              >
                                {getInitials(user.name)}
                              </div>
                              <p className="text-sm font-medium text-[#eef1f7] truncate">
                                {user.name}
                                {user.is_me && (
                                  <span className="ml-2 text-[11px] font-normal text-slate-500">
                                    You
                                  </span>
                                )}
                              </p>
                            </div>

                            {canQuickAddUsers && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void onQuickAddUser(user.name)}
                                className="rounded-md border border-white/[0.09] px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-[#7c6cf6]/50 hover:text-white transition-colors shrink-0"
                              >
                                + Add to bill
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Footer Clear Controls */}
            {(ledger.balances.length > 0 || ledger.history.length > 0 || ledger.users.length > 0) && (
              <div className="border-t border-white/[0.07] bg-[#080b12] px-5 py-3.5 space-y-2.5">
                {confirmScope ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs">
                    <span className="text-rose-200">
                      {confirmScope === 'balances'
                        ? 'Clear all who-owes-who balances?'
                        : confirmScope === 'history'
                          ? 'Clear payment history and balances?'
                          : 'Clear all saved users, history, and balances?'}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmScope(null)}
                        className="rounded px-2 py-1 text-slate-300 hover:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleConfirmClear()}
                        className="rounded bg-rose-500 px-2.5 py-1 font-medium text-white hover:bg-rose-600 disabled:opacity-50"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {section === 'balances' && ledger.balances.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setConfirmScope('balances')}
                        className="text-slate-400 hover:text-rose-300 transition-colors"
                      >
                        Clear balances
                      </button>
                    )}
                    {section === 'history' && ledger.history.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setConfirmScope('history')}
                        className="text-slate-400 hover:text-rose-300 transition-colors"
                      >
                        Clear history
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmScope('all')}
                      className="ml-auto text-slate-500 hover:text-rose-300 transition-colors"
                    >
                      Clear all stored data
                    </button>
                  </div>
                )}
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

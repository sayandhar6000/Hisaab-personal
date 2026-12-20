import { motion } from 'framer-motion';
import { AlertTriangle, ArrowRight, BookOpen, Check, CheckCircle2, Copy } from 'lucide-react';
import { useState } from 'react';
import type {
  CalculationResult,
  Participant,
  SettlementPlan,
  WorkspaceFocus,
} from '../shared/types.ts';
import { formatMoney, formatSignedMoney, getAvatarStyle, getInitials } from '../lib/format.ts';

interface SettlementViewProps {
  participants: Participant[];
  calculation: CalculationResult;
  settlement: SettlementPlan | null;
  onJumpToView: (view: WorkspaceFocus) => void;
  onCopySummary: (text: string) => void;
  onRecordToLedger?: () => Promise<void>;
  isRecordedInLedger?: boolean;
  isBusy?: boolean;
}

export function SettlementView({
  participants,
  calculation,
  settlement,
  onJumpToView,
  onCopySummary,
  onRecordToLedger,
  isRecordedInLedger,
  isBusy,
}: SettlementViewProps) {
  const [copied, setCopied] = useState(false);

  if (!calculation.is_ready_to_settle || !settlement) {
    return (
      <div className="space-y-5 py-6">
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-5 space-y-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-base font-semibold text-[#eef1f7]">
                Almost ready to settle
              </h3>
              <p className="mt-1 text-sm text-slate-300">
                Resolve the items below so every rupee reconciles cleanly before generating transfers.
              </p>
            </div>
          </div>
          <ul className="space-y-1.5 pl-8 text-xs text-amber-200/90 list-disc">
            {calculation.validation_errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pl-8 pt-1">
            {calculation.unallocated_item_ids.length > 0 && (
              <button
                type="button"
                onClick={() => onJumpToView('allocations')}
                className="rounded-lg border border-white/[0.12] bg-[#111622] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1a2234] transition-colors"
              >
                Assign items
              </button>
            )}
            {!calculation.payments_reconciled && (
              <button
                type="button"
                onClick={() => onJumpToView('payments')}
                className="rounded-lg border border-white/[0.12] bg-[#111622] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1a2234] transition-colors"
              >
                Fix payments
              </button>
            )}
            {!calculation.totals_reconciled && (
              <button
                type="button"
                onClick={() => onJumpToView('receipt')}
                className="rounded-lg border border-white/[0.12] bg-[#111622] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1a2234] transition-colors"
              >
                Verify receipt
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const handleCopy = () => {
    const lines = [
      `HISAAB Settlement Summary`,
      `Total bill: ${formatMoney(calculation.bill_total, calculation.currency)}`,
      '',
      ...settlement.transfers.map(
        (t) => `${t.from_name} → ${t.to_name}: ${formatMoney(t.amount, calculation.currency)}`,
      ),
      '',
      `All balances settle to ${formatMoney(0, calculation.currency)}.`,
    ];
    onCopySummary(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const getParticipantColor = (id: string) => {
    const p = participants.find((x) => x.id === id);
    return getAvatarStyle(p?.color_index ?? 0);
  };

  return (
    <div className="space-y-6">
      {/* Header summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#eef1f7]">
            Optimized settlement plan
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {settlement.transfer_count === 0
              ? 'Everyone is already squared up'
              : `${settlement.transfer_count} transfer${settlement.transfer_count === 1 ? '' : 's'} to clear all balances`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onRecordToLedger && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onRecordToLedger()}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                isRecordedInLedger
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                  : 'border-[#7c6cf6]/50 bg-[#7c6cf6]/15 text-[#d4cdff] hover:bg-[#7c6cf6]/25'
              }`}
            >
              {isRecordedInLedger ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <BookOpen className="h-3.5 w-3.5" />
              )}
              {isRecordedInLedger ? 'Saved to ledger' : 'Save to ledger'}
            </button>
          )}

          {settlement.transfer_count > 0 && (
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111622] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#192031] transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? 'Copied' : 'Copy summary'}
            </button>
          )}
        </div>
      </div>

      {/* Compact metric row */}
      <div className="grid grid-cols-3 gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <p className="text-xs text-slate-400">Bill total</p>
          <p className="mt-1 font-numeric text-xl font-semibold text-[#eef1f7]">
            {formatMoney(calculation.bill_total, calculation.currency)}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-400">Transfers</p>
          <p className="mt-1 font-numeric text-xl font-semibold text-[#eef1f7]">
            {settlement.transfer_count}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-400">Reconciliation</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-emerald-400">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            Balanced
          </p>
        </div>
      </div>

      {/* Animated transfer list */}
      {settlement.transfer_count > 0 && (
        <div className="space-y-2.5">
          {settlement.transfers.map((tx, idx) => {
            const fromStyle = getParticipantColor(tx.from_participant_id);
            const toStyle = getParticipantColor(tx.to_participant_id);

            return (
              <motion.div
                key={tx.id}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{
                  duration: 0.24,
                  delay: idx * 0.06,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.09] bg-[#0e1320] px-4 py-3.5"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${fromStyle.bg} ${fromStyle.text} ${fromStyle.ring}`}
                  >
                    {getInitials(tx.from_name)}
                  </div>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-sm font-semibold text-rose-200 truncate">
                      {tx.from_name}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-500 shrink-0">
                      <span className="hidden sm:inline-block h-px w-6 bg-gradient-to-r from-rose-400/50 to-emerald-400/60" />
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                    </span>
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${toStyle.bg} ${toStyle.text} ${toStyle.ring}`}
                    >
                      {getInitials(tx.to_name)}
                    </div>
                    <span className="text-sm font-semibold text-emerald-200 truncate">
                      {tx.to_name}
                    </span>
                  </div>
                </div>

                <span className="font-numeric text-base font-semibold text-[#eef1f7] shrink-0">
                  {formatMoney(tx.amount, calculation.currency)}
                </span>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Participant balance verification table */}
      <div className="space-y-2.5">
        <h4 className="font-display text-sm font-semibold text-[#eef1f7]">
          Participant balances
        </h4>
        <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0c1018]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.07] text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Person</th>
                <th className="px-4 py-2.5 font-medium text-right">Share</th>
                <th className="px-4 py-2.5 font-medium text-right">Paid</th>
                <th className="px-4 py-2.5 font-medium text-right">Net balance</th>
                <th className="px-4 py-2.5 font-medium text-right">After settlement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {calculation.shares.map((s) => {
                const post = settlement.participant_final_balances.find(
                  (b) => b.participant_id === s.participant_id,
                );
                const statusLabel =
                  s.net_balance > 0.005
                    ? 'Receives'
                    : s.net_balance < -0.005
                      ? 'Owes'
                      : 'Settled';

                return (
                  <tr key={s.participant_id}>
                    <td className="px-4 py-2.5 font-medium text-[#eef1f7]">
                      {s.name}
                      <span className="ml-2 text-[11px] font-normal text-slate-500">
                        {statusLabel}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-numeric text-slate-300">
                      {formatMoney(s.final_share, calculation.currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-numeric text-slate-300">
                      {formatMoney(s.amount_paid, calculation.currency)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-numeric font-semibold ${
                        s.net_balance > 0.005
                          ? 'text-emerald-400'
                          : s.net_balance < -0.005
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatSignedMoney(s.net_balance, calculation.currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-numeric text-slate-400">
                      {formatMoney(post?.post_settlement_balance ?? 0, calculation.currency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Explicit greedy optimizer disclosure */}
      <p className="text-[11px] leading-relaxed text-slate-500">
        {settlement.algorithm_note}
      </p>
    </div>
  );
}

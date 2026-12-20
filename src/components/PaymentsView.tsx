import { useState, useEffect } from 'react';
import { AlertCircle, CheckCircle2, CreditCard, Equal } from 'lucide-react';
import type { CalculationResult, Participant, PaymentEntry } from '../shared/types.ts';
import { formatMoney, getAvatarStyle, getInitials } from '../lib/format.ts';

interface PaymentsViewProps {
  participants: Participant[];
  payments: PaymentEntry[];
  calculation: CalculationResult;
  onSavePayments: (payments: PaymentEntry[]) => Promise<void>;
  onSplitPaymentEqually: () => Promise<void>;
  isBusy: boolean;
}

export function PaymentsView({
  participants,
  payments,
  calculation,
  onSavePayments,
  onSplitPaymentEqually,
  isBusy,
}: PaymentsViewProps) {
  const [draftAmounts, setDraftAmounts] = useState<Record<string, string>>({});

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const p of participants) {
      const total = payments
        .filter((e) => e.participant_id === p.id)
        .reduce((acc, e) => acc + e.amount, 0);
      next[p.id] = total > 0 ? String(Math.round(total * 100) / 100) : '';
    }
    setDraftAmounts(next);
  }, [participants, payments]);

  if (participants.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111622] text-slate-400">
          <CreditCard className="h-5 w-5" />
        </div>
        <p className="text-sm font-medium text-slate-200">No payers recorded yet</p>
        <p className="mt-1 max-w-xs text-xs text-slate-400">
          Add participants first, then tell HISAAB who paid how much.
        </p>
      </div>
    );
  }

  const commitDraft = async () => {
    const nextEntries: PaymentEntry[] = [];
    for (const p of participants) {
      const raw = (draftAmounts[p.id] ?? '').trim();
      const val = Number(raw);
      if (raw !== '' && Number.isFinite(val) && val > 0) {
        nextEntries.push({
          id: `pay_${p.id}`,
          participant_id: p.id,
          amount: Math.round(val * 100) / 100,
        });
      }
    }
    await onSavePayments(nextEntries);
  };

  const billTotal = calculation.bill_total;
  const totalPaid = calculation.total_paid;
  const progress = billTotal > 0 ? Math.min(100, (totalPaid / billTotal) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#eef1f7]">Payment contributions</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Supports single, partial, and multi-payer bills.
          </p>
        </div>
        <button
          type="button"
          disabled={isBusy || billTotal <= 0}
          onClick={onSplitPaymentEqually}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111622] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#182032] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
        >
          <Equal className="h-3.5 w-3.5 text-[#4d8dff]" />
          Split payment equally
        </button>
      </div>

      {/* Reconciliation bar */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <span className="text-xs text-slate-400">Recorded payments</span>
            <p className="font-numeric text-xl font-semibold text-[#eef1f7] mt-0.5">
              {formatMoney(totalPaid, calculation.currency)}
              <span className="text-sm font-normal text-slate-500">
                {' '}
                / {formatMoney(billTotal, calculation.currency)}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs font-medium">
            {calculation.payments_reconciled ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span className="text-emerald-400">Reconciled</span>
              </>
            ) : (
              <>
                <AlertCircle className="h-4 w-4 text-amber-400" />
                <span className="text-amber-300 font-numeric">
                  {calculation.payment_discrepancy < 0
                    ? `${formatMoney(Math.abs(calculation.payment_discrepancy), calculation.currency)} remaining`
                    : `${formatMoney(calculation.payment_discrepancy, calculation.currency)} overpaid`}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              calculation.payments_reconciled
                ? 'bg-emerald-400'
                : calculation.payment_discrepancy > 0
                  ? 'bg-rose-400'
                  : 'bg-[#4d8dff]'
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {/* Per-participant payer inputs */}
      <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#0c1018]">
        {participants.map((p) => {
          const style = getAvatarStyle(p.color_index);
          const share = calculation.shares.find((s) => s.participant_id === p.id);

          return (
            <div
              key={p.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${style.bg} ${style.text} ${style.ring}`}
                >
                  {getInitials(p.name)}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#eef1f7] truncate">{p.name}</p>
                  <p className="text-xs text-slate-500 font-numeric">
                    Owes share of {formatMoney(share?.final_share ?? 0, calculation.currency)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isBusy || billTotal <= 0}
                  onClick={() => {
                    const onlyPaid = [{ id: `pay_${p.id}`, participant_id: p.id, amount: billTotal }];
                    onSavePayments(onlyPaid);
                  }}
                  className="text-xs text-slate-500 hover:text-[#9f93ff] px-2 py-1 transition-colors whitespace-nowrap"
                >
                  Paid all
                </button>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-numeric text-xs text-slate-500">
                    ₹
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0"
                    value={draftAmounts[p.id] ?? ''}
                    onChange={(e) =>
                      setDraftAmounts((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                    onBlur={commitDraft}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      }
                    }}
                    className="w-32 rounded-lg border border-white/[0.1] bg-[#07090f] pl-7 pr-3 py-1.5 text-right font-numeric text-sm text-[#eef1f7] placeholder:text-slate-600 focus:border-[#7c6cf6] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={isBusy}
          onClick={commitDraft}
          className="rounded-lg bg-[#7c6cf6] px-4 py-2 text-sm font-medium text-white hover:bg-[#6c5be8] disabled:opacity-50 transition-colors"
        >
          Apply payments
        </button>
      </div>
    </div>
  );
}

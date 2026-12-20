import { useState, type FormEvent } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Trash2, Users } from 'lucide-react';
import type { CalculationResult, Participant } from '../shared/types.ts';
import { formatMoney, formatSignedMoney, getAvatarStyle, getInitials } from '../lib/format.ts';

interface ParticipantsViewProps {
  participants: Participant[];
  calculation: CalculationResult;
  onAddParticipants: (names: string) => Promise<void>;
  onRemoveParticipant: (name: string) => Promise<void>;
  onInspectParticipant: (participantId: string) => void;
  isBusy: boolean;
}

export function ParticipantsView({
  participants,
  calculation,
  onAddParticipants,
  onRemoveParticipant,
  onInspectParticipant,
  isBusy,
}: ParticipantsViewProps) {
  const [nameInput, setNameInput] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    setNameInput('');
    await onAddParticipants(trimmed);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#eef1f7]">Participants</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {participants.length === 0
              ? 'Add everyone splitting this expense—or just say "Add Rahul, Priya and Arjun".'
              : `${participants.length} people sharing this bill`}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Name(s), e.g. Rohan"
            className="w-48 sm:w-56 rounded-lg border border-white/[0.1] bg-[#0b0f18] px-3 py-2 text-sm text-[#eef1f7] placeholder:text-slate-500 focus:border-[#7c6cf6] focus:outline-none"
          />
          <button
            type="submit"
            disabled={isBusy || !nameInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#7c6cf6] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#6c5be8] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Add
          </button>
        </form>
      </div>

      {participants.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-14 text-center">
          <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111622] text-slate-400">
            <Users className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-slate-200">No participants added yet</p>
          <p className="mt-1 max-w-xs text-xs text-slate-400">
            Type names above or tell HISAAB in the chat: &ldquo;Add Rahul, Arjun, Priya and Neha.&rdquo;
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <AnimatePresence initial={false}>
            {participants.map((p) => {
              const style = getAvatarStyle(p.color_index);
              const share = calculation.shares.find((s) => s.participant_id === p.id);
              const net = share?.net_balance ?? 0;

              return (
                <motion.div
                  key={p.id}
                  layout
                  initial={{ opacity: 0, scale: 0.96, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="group flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0e131f] px-4 py-3.5 hover:border-white/[0.15] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onInspectParticipant(p.id)}
                    className="flex items-center gap-3.5 min-w-0 flex-1 text-left"
                  >
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border font-display text-xs font-semibold ${style.bg} ${style.text} ${style.ring}`}
                    >
                      {getInitials(p.name)}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#eef1f7]">
                        {p.name}
                        {p.is_me && (
                          <span className="ml-2 text-[11px] font-normal text-slate-500">You</span>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-400 font-numeric truncate">
                        Share {formatMoney(share?.final_share ?? 0, calculation.currency)} · Paid{' '}
                        {formatMoney(share?.amount_paid ?? 0, calculation.currency)}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`font-numeric text-xs font-medium ${
                        net > 0.005
                          ? 'text-emerald-400'
                          : net < -0.005
                            ? 'text-rose-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {formatSignedMoney(net, calculation.currency)}
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onRemoveParticipant(p.name)}
                      className="rounded-md p-1.5 text-slate-500 opacity-70 hover:opacity-100 hover:bg-rose-500/10 hover:text-rose-400 transition-colors"
                      aria-label={`Remove ${p.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

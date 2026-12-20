import { motion, AnimatePresence } from 'framer-motion';
import { MessageSquare, Trash2, Users } from 'lucide-react';
import type { CalculationResult, Participant } from '../shared/types.ts';
import { formatMoney, formatSignedMoney, getAvatarStyle, getInitials } from '../lib/format.ts';

interface ParticipantsViewProps {
  participants: Participant[];
  calculation: CalculationResult;
  onAddParticipants: (names: string) => Promise<void>;
  onRemoveParticipant: (name: string) => Promise<void>;
  onInspectParticipant: (name: string, participantId: string) => void;
  onFocusComposer: () => void;
  isBusy: boolean;
}

const EXAMPLE_PROMPTS = [
  { label: 'Add Rahul and Priya', names: 'Rahul and Priya' },
  { label: 'Add Arjun, Neha and me', names: 'Arjun, Neha and me' },
];

export function ParticipantsView({
  participants,
  calculation,
  onAddParticipants,
  onRemoveParticipant,
  onInspectParticipant,
  onFocusComposer,
  isBusy,
}: ParticipantsViewProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#eef1f7]">Participants</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {participants.length === 0
              ? 'Tell HISAAB who was at the table using the chat composer.'
              : `${participants.length} ${participants.length === 1 ? 'person' : 'people'} sharing this bill · Add or remove via chat`}
          </p>
        </div>

        <button
          type="button"
          onClick={onFocusComposer}
          className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-white/[0.09] bg-[#101522] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-[#7c6cf6]/50 hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <MessageSquare className="h-3.5 w-3.5 text-[#8b7cff]" />
          Manage in chat
        </button>
      </div>

      {participants.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-14 text-center">
          <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111622] text-slate-400">
            <Users className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-slate-200">Who was at the table?</p>
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-400">
            Use the chat composer (or mic) to say things like &ldquo;Add Rahul and Priya&rdquo; or
            &ldquo;Add Arjun, Neha and me.&rdquo;
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {EXAMPLE_PROMPTS.map((prompt) => (
              <button
                key={prompt.label}
                type="button"
                disabled={isBusy}
                onClick={() => void onAddParticipants(prompt.names)}
                className="rounded-lg border border-white/[0.09] bg-[#0f1422] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-[#7c6cf6]/50 hover:text-white disabled:opacity-45 transition-colors"
              >
                &ldquo;{prompt.label}&rdquo;
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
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
                      onClick={() => onInspectParticipant(p.name, p.id)}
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
                        onClick={() => void onRemoveParticipant(p.name)}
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

          <p className="text-[11.5px] text-slate-500">
            Try saying &ldquo;Remove {participants[0].name}&rdquo; or &ldquo;Show{' '}
            {participants[0].name}&rsquo;s expenses&rdquo; in chat.
          </p>
        </div>
      )}
    </div>
  );
}

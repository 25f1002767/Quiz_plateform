import { User, UserMinus, Users } from 'lucide-react';
import { ParticipantRosterEntry } from '../types';

interface ParticipantsRosterViewProps {
  entries: ParticipantRosterEntry[];
  showTeamCodes?: boolean;
}

export function ParticipantsRosterView({
  entries,
  showTeamCodes = false,
}: ParticipantsRosterViewProps) {
  const active = entries.filter((e) => !e.hasLeft);
  const left = entries.filter((e) => e.hasLeft);

  if (entries.length === 0) {
    return (
      <div className="rounded-2xl border border-[#8DABCF]/25 bg-[#FFFFFF] dark:bg-[#252a3f] p-8 text-center text-sm text-[#8DABCF]">
        No participants have joined this quiz yet.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Live / Active Participants */}
      <div className="rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-[#1c2030] dark:text-[#F8E9D9] inline-flex items-center gap-2">
            <Users className="h-5 w-5 text-emerald-500" />
            Live Participants ({active.length})
          </h3>
        </div>

        {active.length === 0 ? (
          <p className="text-sm text-[#8DABCF]">No active participants currently in the room.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {active.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-[#8DABCF]/25 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      p.isConnected ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                    title={p.isConnected ? 'Online' : 'Reconnecting'}
                  />
                  <div className="min-w-0">
                    <div className="font-display font-bold text-sm truncate text-[#1c2030] dark:text-[#F8E9D9]">
                      {p.memberName}
                    </div>
                    <div className="text-xs text-[#8DABCF] truncate">
                      {p.teamType === 'duo' ? `Team: ${p.teamName}` : 'Solo'}
                      {showTeamCodes && p.teamCode ? ` · PIN ${p.teamCode}` : ''}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 inline-flex items-center gap-1 rounded-md bg-[#8DABCF]/15 px-2 py-0.5 text-[10px] font-bold uppercase text-[#8DABCF]">
                  {p.teamType === 'duo' ? <Users className="h-3 w-3" /> : <User className="h-3 w-3" />}
                  {p.teamType}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Left Participants */}
      {left.length > 0 && (
        <div className="rounded-3xl border border-[#FF69AF]/25 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 shadow-sm space-y-4">
          <h3 className="font-display text-lg font-bold text-[#1c2030] dark:text-[#F8E9D9] inline-flex items-center gap-2">
            <UserMinus className="h-5 w-5 text-[#FF69AF]" />
            Left Participants ({left.length})
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {left.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-[#FF69AF]/25 bg-[#FF69AF]/5 px-4 py-3 opacity-80"
              >
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm truncate text-[#1c2030] dark:text-[#F8E9D9]">
                    {p.memberName}
                  </div>
                  <div className="text-xs text-[#8DABCF] truncate">
                    {p.teamType === 'duo' ? `Team: ${p.teamName}` : 'Solo'}
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-[#FF69AF]/15 px-2 py-0.5 text-[10px] font-bold uppercase text-[#FF69AF]">
                  Left
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

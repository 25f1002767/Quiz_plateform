import { ArrowDown, ArrowUp, Crown, Minus, Users, User } from 'lucide-react';
import { LeaderboardEntry } from '../types';

interface LeaderboardViewProps {
  entries: LeaderboardEntry[];
  highlightParticipantId?: string;
  compact?: boolean;
}

export function LeaderboardView({
  entries,
  highlightParticipantId,
  compact = false,
}: LeaderboardViewProps) {
  if (entries.length === 0) {
    return (
      <div className="rounded-2xl border border-[#8DABCF]/25 bg-[#FFFFFF]/70 dark:bg-[#252a3f]/60 p-8 text-center">
        <p className="text-sm text-[#1c2030]/70 dark:text-[#F8E9D9]/70">
          No participants or scores recorded yet.
        </p>
      </div>
    );
  }

  const topThree = entries.slice(0, 3);
  // Podium order: 2nd, 1st, 3rd on desktop when 3+ entries
  const podiumOrder =
    topThree.length === 3
      ? [
          { entry: topThree[1], place: 2, height: 'h-24', accent: 'border-[#8DABCF]' },
          { entry: topThree[0], place: 1, height: 'h-32', accent: 'border-[#FF69AF]' },
          { entry: topThree[2], place: 3, height: 'h-20', accent: 'border-[#F8E9D9]/50' },
        ]
      : topThree.map((entry, idx) => ({
          entry,
          place: idx + 1,
          height: idx === 0 ? 'h-28' : 'h-20',
          accent: idx === 0 ? 'border-[#FF69AF]' : 'border-[#8DABCF]',
        }));

  return (
    <div className="space-y-6">
      {/* Premium Podium for Top 3 */}
      {!compact && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:items-end pt-2">
          {podiumOrder.map(({ entry, place, height, accent }) => {
            const isSelf =
              entry.participantId === highlightParticipantId ||
              (highlightParticipantId ? entry.memberIds?.includes(highlightParticipantId) : false);
            return (
              <div
                key={entry.participantId}
                className={`relative flex flex-col justify-between rounded-2xl border-2 ${accent} ${
                  isSelf ? 'ring-2 ring-[#FF69AF]/60' : ''
                } bg-[#FFFFFF] dark:bg-[#252a3f] p-4 shadow-lg transition-transform duration-300`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      place === 1
                        ? 'bg-[#FF69AF] text-[#1c2030]'
                        : place === 2
                          ? 'bg-[#8DABCF] text-[#1c2030]'
                          : 'bg-[#1c2030]/10 dark:bg-[#F8E9D9]/15 text-[#1c2030] dark:text-[#F8E9D9]'
                    }`}
                  >
                    {place === 1 && <Crown className="h-3.5 w-3.5" />}#{place}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-[#8DABCF]">
                    {entry.teamType === 'duo' ? (
                      <Users className="h-3.5 w-3.5" />
                    ) : (
                      <User className="h-3.5 w-3.5" />
                    )}
                    {entry.teamType}
                  </span>
                </div>

                <div className={`mt-3 flex flex-col justify-end ${height}`}>
                  <div className="font-display text-lg font-bold truncate text-[#1c2030] dark:text-[#F8E9D9]">
                    {entry.teamName}
                  </div>
                  <div className="text-xs text-[#1c2030]/65 dark:text-[#F8E9D9]/65 truncate">
                    {entry.teamType === 'duo' && entry.member2Name
                      ? `${entry.member1Name} & ${entry.member2Name}`
                      : entry.member1Name}
                  </div>
                  <div className="mt-3 flex items-baseline justify-between">
                    <span className="font-mono text-2xl font-bold text-[#FF69AF]">
                      {entry.totalScore.toLocaleString()}
                      <span className="ml-1 text-xs font-normal text-[#8DABCF]">pts</span>
                    </span>
                    <span className="text-xs font-mono text-[#8DABCF]">
                      ±{entry.avgAbsDiff} avg
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full Ranked Table */}
      <div className="overflow-hidden rounded-2xl border border-[#8DABCF]/25 bg-[#FFFFFF] dark:bg-[#252a3f] shadow-sm">
        <div className="divide-y divide-[#8DABCF]/15">
          {entries.map((entry) => {
            const isSelf =
              entry.participantId === highlightParticipantId ||
              (highlightParticipantId ? entry.memberIds?.includes(highlightParticipantId) : false);
            return (
              <div
                key={entry.participantId}
                className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                  isSelf
                    ? 'bg-[#FF69AF]/12 dark:bg-[#FF69AF]/15'
                    : 'hover:bg-[#8DABCF]/5'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-sm font-bold ${
                      entry.rank === 1
                        ? 'bg-[#FF69AF] text-[#1c2030]'
                        : entry.rank <= 3
                          ? 'bg-[#8DABCF]/25 text-[#1c2030] dark:text-[#F8E9D9]'
                          : 'bg-[#1c2030]/5 dark:bg-[#1c2030]/50 text-[#1c2030]/70 dark:text-[#F8E9D9]/70'
                    }`}
                  >
                    {entry.rank}
                  </div>

                  {/* Rank Movement */}
                  <div className="w-10 shrink-0 flex items-center justify-center text-xs font-mono">
                    {entry.rankDelta > 0 ? (
                      <span className="inline-flex items-center text-emerald-500 font-semibold">
                        <ArrowUp className="h-3 w-3" />
                        {entry.rankDelta}
                      </span>
                    ) : entry.rankDelta < 0 ? (
                      <span className="inline-flex items-center text-[#FF69AF] font-semibold">
                        <ArrowDown className="h-3 w-3" />
                        {Math.abs(entry.rankDelta)}
                      </span>
                    ) : (
                      <Minus className="h-3 w-3 text-[#8DABCF]/50" />
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-display font-semibold truncate text-[#1c2030] dark:text-[#F8E9D9]">
                        {entry.teamName}
                      </span>
                      <span className="rounded-md bg-[#8DABCF]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#8DABCF]">
                        {entry.teamType}
                      </span>
                      {isSelf && (
                        <span className="rounded-md bg-[#FF69AF]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#FF69AF]">
                          YOU
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#1c2030]/60 dark:text-[#F8E9D9]/60 truncate">
                      {entry.teamType === 'duo' && entry.member2Name
                        ? `${entry.member1Name} & ${entry.member2Name}`
                        : entry.member1Name}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4 shrink-0 text-right">
                  <div className="hidden sm:block">
                    <div className="text-xs font-mono text-[#8DABCF]">
                      ±{entry.avgAbsDiff} err
                    </div>
                    <div className="text-[11px] text-[#1c2030]/50 dark:text-[#F8E9D9]/50">
                      {entry.answeredCount} ans
                    </div>
                  </div>
                  <div className="font-mono text-base sm:text-lg font-bold text-[#1c2030] dark:text-[#F8E9D9]">
                    {entry.totalScore.toLocaleString()}
                    <span className="ml-1 text-xs font-normal text-[#8DABCF]">pts</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

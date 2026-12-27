import { FormEvent, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { Award, CheckCircle2, Radio, Sparkles, Tv, Users } from 'lucide-react';
import { CountdownRing } from '../components/CountdownRing';
import { LeaderboardView } from '../components/LeaderboardView';
import { ParticipantsRosterView } from '../components/ParticipantsRosterView';
import { useServerCountdown } from '../hooks/useServerCountdown';
import { apiRequest, WS_BASE } from '../lib/api';
import { RoomState } from '../types';

export function DisplayPage() {
  const { roomCode: paramCode } = useParams<{ roomCode?: string }>();
  const navigate = useNavigate();
  const [inputCode, setInputCode] = useState(paramCode || 'MARGAZHI27');
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const activeCode = (paramCode || 'MARGAZHI27').toUpperCase();

  useEffect(() => {
    setError(null);
    setLoading(true);
    apiRequest<{ state: RoomState }>(`/api/display/${activeCode}`)
      .then((d) => setRoomState(d.state))
      .catch((err: any) => setError(err.message || 'Room not found.'))
      .finally(() => setLoading(false));

    const socket: Socket = io(WS_BASE, {
      transports: ['websocket', 'polling'],
      reconnection: true,
    });

    socket.on('connect', () => {
      socket.emit(
        'room:join',
        { roomCode: activeCode, role: 'display' },
        (ack: { ok: boolean; state?: RoomState; error?: string }) => {
          if (ack?.ok && ack.state) {
            setRoomState(ack.state);
            setError(null);
          } else if (ack?.error) {
            setError(ack.error);
          }
        }
      );
    });

    socket.on('quiz:state', (nextState: RoomState) => {
      setRoomState(nextState);
    });

    socket.on(
      'quiz:counts',
      (counts: {
        submittedCount: number;
        totalParticipants: number;
        connectedParticipants: number;
        serverTime: string;
      }) => {
        setRoomState((prev) => (prev ? { ...prev, ...counts } : prev));
      }
    );

    return () => {
      socket.disconnect();
    };
  }, [activeCode]);

  const countdown = useServerCountdown({
    status: roomState?.quiz.status,
    deadlineIso: roomState?.quiz.questionDeadlineAt,
    serverTimeIso: roomState?.serverTime,
    remainingOnPause: roomState?.quiz.remainingSecondsOnPause,
    totalSeconds: roomState?.currentQuestion?.time_limit_seconds,
  });

  const handleSwitchRoom = (e: FormEvent) => {
    e.preventDefault();
    if (inputCode.trim()) {
      navigate(`/display/${inputCode.trim().toUpperCase()}`);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center space-y-3">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FF69AF]/15 text-[#FF69AF] animate-pulse">
          <Radio className="h-6 w-6" />
        </div>
        <p className="font-display text-lg font-semibold text-[#8DABCF]">
          Connecting to room {activeCode}...
        </p>
      </div>
    );
  }

  if (error || !roomState) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center space-y-5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FF69AF]/15 text-[#FF69AF]">
          <Tv className="h-7 w-7" />
        </div>
        <h1 className="font-display text-2xl font-bold">Audience Live Display</h1>
        {error && <p className="text-sm text-[#FF69AF]">{error}</p>}
        <form onSubmit={handleSwitchRoom} className="flex gap-2">
          <input
            type="text"
            value={inputCode}
            onChange={(e) => setInputCode(e.target.value.toUpperCase())}
            placeholder="Room Code"
            className="flex-1 rounded-xl border border-[#8DABCF]/35 bg-[#FFFFFF] dark:bg-[#252a3f] px-4 py-2.5 font-mono font-bold uppercase"
          />
          <button
            type="submit"
            className="rounded-xl bg-[#FF69AF] px-5 py-2.5 font-display font-bold text-[#1c2030] cursor-pointer"
          >
            Connect
          </button>
        </form>
      </div>
    );
  }

  const { quiz, currentQuestion, leaderboard, submittedCount, totalParticipants, questionStats } =
    roomState;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8 space-y-6">
      {/* Top Broadcast Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#8DABCF]/25 bg-[#FFFFFF] dark:bg-[#252a3f] px-6 py-4 shadow-md">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#FF69AF]">
            <Sparkles className="h-3.5 w-3.5" />
            Live Broadcast · Margazhi&apos;27
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#1c2030] dark:text-[#F8E9D9]">
            {quiz.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <form onSubmit={handleSwitchRoom} className="hidden md:flex items-center gap-1.5">
            <input
              type="text"
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value.toUpperCase())}
              placeholder="Room Code"
              className="w-28 rounded-xl border border-[#8DABCF]/30 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-2.5 py-1.5 font-mono text-xs font-bold uppercase focus:border-[#FF69AF] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-xl border border-[#8DABCF]/30 px-2.5 py-1.5 text-xs font-semibold text-[#8DABCF] hover:border-[#FF69AF] hover:text-[#FF69AF] cursor-pointer"
            >
              Switch
            </button>
          </form>

          <div className="rounded-xl border border-[#8DABCF]/30 bg-[#F8E9D9]/50 dark:bg-[#1c2030] px-4 py-2 text-center">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8DABCF]">
              Room Code
            </div>
            <div className="font-mono text-lg font-bold tracking-widest text-[#FF69AF]">
              {quiz.roomCode}
            </div>
          </div>

          <div className="rounded-xl border border-[#8DABCF]/30 bg-[#F8E9D9]/50 dark:bg-[#1c2030] px-4 py-2 text-center">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8DABCF]">
              {currentQuestion ? 'Submitted' : 'Participants'}
            </div>
            <div className="font-mono text-lg font-bold text-[#1c2030] dark:text-[#F8E9D9]">
              {currentQuestion ? `${submittedCount} / ${totalParticipants}` : totalParticipants}
            </div>
          </div>
        </div>
      </div>

      {/* Lobby View */}
      {(quiz.status === 'lobby' || quiz.status === 'draft') && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          <div className="lg:col-span-2 rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-8 flex flex-col justify-center items-center text-center shadow-xl space-y-5">
            <span className="text-xs font-semibold uppercase tracking-[0.2em] text-[#8DABCF]">
              Enter Room Code to Join
            </span>
            <div className="rounded-2xl bg-[#1c2030] dark:bg-[#F8E9D9] px-8 py-4 font-mono text-4xl font-bold tracking-widest text-[#FF69AF] dark:text-[#1c2030] shadow-lg ring-2 ring-[#FF69AF]/40">
              {quiz.roomCode}
            </div>
            <p className="text-sm text-[#1c2030]/75 dark:text-[#F8E9D9]/75">
              {quiz.description}
            </p>
            <div className="inline-flex items-center gap-2 rounded-full bg-[#8DABCF]/15 px-4 py-1.5 text-sm font-semibold text-[#8DABCF]">
              <Users className="h-4 w-4" />
              {totalParticipants} Teams Ready
            </div>
          </div>

          <div className="lg:col-span-3 rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 shadow-xl">
            <h2 className="font-display text-lg font-bold text-[#1c2030] dark:text-[#F8E9D9] mb-4">
              Participants in Lobby
            </h2>
            {leaderboard.length === 0 ? (
              <p className="text-sm text-[#8DABCF] py-12 text-center">
                Waiting for participants to join...
              </p>
            ) : (
              <div className="flex flex-wrap gap-2.5">
                {leaderboard.map((p) => (
                  <div
                    key={p.participantId}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#8DABCF]/30 bg-[#F8E9D9]/50 dark:bg-[#1c2030] px-3.5 py-2 text-sm font-medium"
                  >
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    <span className="font-semibold">{p.teamName}</span>
                    <span className="text-[10px] uppercase font-mono text-[#8DABCF]">
                      {p.teamType}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active / Paused / Closed / Revealed Question */}
      {currentQuestion &&
        (quiz.status === 'question_active' ||
          quiz.status === 'paused' ||
          quiz.status === 'question_closed' ||
          quiz.status === 'answer_revealed') && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div
              className={`${
                quiz.leaderboardApproved && leaderboard.length > 0
                  ? 'lg:col-span-7'
                  : 'lg:col-span-12'
              } rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-8 shadow-xl flex flex-col justify-between space-y-6`}
            >
              <div className="flex items-center justify-between">
                <span className="rounded-full bg-[#FF69AF]/15 px-4 py-1.5 font-mono text-sm font-bold text-[#FF69AF]">
                  Question {quiz.currentQuestionIndex + 1} / {quiz.totalQuestions}
                </span>
                <CountdownRing
                  remainingSeconds={countdown.remainingSeconds}
                  progress={countdown.progress}
                  isPaused={quiz.status === 'paused'}
                  size="lg"
                />
              </div>

              <h2 className="font-display text-2xl sm:text-4xl font-bold leading-tight text-[#1c2030] dark:text-[#F8E9D9]">
                {currentQuestion.prompt}
              </h2>

              {/* Submission Progress */}
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-mono font-semibold text-[#8DABCF]">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    {submittedCount} of {totalParticipants} submitted
                  </span>
                  <span>
                    {totalParticipants > 0
                      ? Math.round((submittedCount / totalParticipants) * 100)
                      : 0}
                    %
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-[#8DABCF]/20">
                  <div
                    className="h-full rounded-full bg-[#FF69AF] transition-all duration-300"
                    style={{
                      width: `${
                        totalParticipants > 0 ? (submittedCount / totalParticipants) * 100 : 0
                      }%`,
                    }}
                  />
                </div>
              </div>

              {/* Survey Answer Reveal */}
              {quiz.status === 'answer_revealed' && currentQuestion.correct_answer !== undefined && (
                <div className="rounded-2xl border-2 border-[#FF69AF] bg-[#F8E9D9]/70 dark:bg-[#1c2030] p-6">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-widest text-[#8DABCF]">
                        Actual Survey Result
                      </div>
                      <div className="font-mono text-5xl font-bold text-[#FF69AF]">
                        {currentQuestion.correct_answer}
                        <span className="ml-1 text-2xl">{currentQuestion.unit}</span>
                      </div>
                    </div>
                    {questionStats?.closestTeam && (
                      <div className="rounded-xl bg-[#FF69AF]/15 px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1 text-xs font-bold uppercase text-[#FF69AF]">
                          <Award className="h-4 w-4" />
                          Closest Estimate
                        </div>
                        <div className="font-display text-lg font-bold text-[#1c2030] dark:text-[#F8E9D9]">
                          {questionStats.closestTeam.teamName}
                        </div>
                        <div className="font-mono text-xs text-[#8DABCF]">
                          Guessed {questionStats.closestTeam.estimate}
                          {currentQuestion.unit} (±{questionStats.closestTeam.absDiff})
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Live Standings Sidebar (only when Admin enables/shows leaderboard) */}
            {quiz.leaderboardApproved && leaderboard.length > 0 && (
              <div className="lg:col-span-5 space-y-3">
                <h3 className="font-display text-lg font-bold text-[#1c2030] dark:text-[#F8E9D9]">
                  Top Standings
                </h3>
                <LeaderboardView entries={leaderboard.slice(0, 6)} compact />
              </div>
            )}
          </div>
        )}

      {/* Full Leaderboard / Ended Podium */}
      {(quiz.status === 'leaderboard' || quiz.status === 'ended') && (
        <div className="space-y-4">
          <div className="text-center">
            <span className="inline-block rounded-full bg-[#FF69AF]/15 px-4 py-1 text-xs font-bold uppercase tracking-widest text-[#FF69AF]">
              {quiz.status === 'ended' ? 'Final Results' : 'Standings Update'}
            </span>
            <h2 className="mt-2 font-display text-3xl font-bold text-[#1c2030] dark:text-[#F8E9D9]">
              Leaderboard
            </h2>
          </div>
          <LeaderboardView entries={leaderboard} />
        </div>
      )}

      {/* Admin-Triggered Participants Roster */}
      {(quiz.status === 'participants' || quiz.participantsVisible) &&
        quiz.status !== 'leaderboard' && (
          <ParticipantsRosterView entries={roomState.participantsRoster || []} />
        )}
    </div>
  );
}

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import {
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  Sparkles,
  Trophy,
  User,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { CountdownRing } from '../components/CountdownRing';
import { LeaderboardView } from '../components/LeaderboardView';
import { ParticipantsRosterView } from '../components/ParticipantsRosterView';
import { useServerCountdown } from '../hooks/useServerCountdown';
import { apiRequest, WS_BASE } from '../lib/api';
import {
  ParticipantProfile,
  PersonalHistoryItem,
  RoomState,
  SubmissionRecord,
  TeamType,
} from '../types';

const TOKEN_KEY = 'margazhi-participant-token';

export function ParticipantPage() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [participant, setParticipant] = useState<ParticipantProfile | null>(null);
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [mySubmission, setMySubmission] = useState<SubmissionRecord | null>(null);
  const [myHistory, setMyHistory] = useState<PersonalHistoryItem[]>([]);
  const [connected, setConnected] = useState(false);

  // Join form state
  const qrRoomParam = searchParams.get('room')?.trim().toUpperCase() || '';
  const [roomCode, setRoomCode] = useState(qrRoomParam || 'MARGAZHI27');
  const [editingRoomCode, setEditingRoomCode] = useState(!qrRoomParam);
  const [teamType, setTeamType] = useState<TeamType>('solo');
  const [teamName, setTeamName] = useState('');
  const [member1Name, setMember1Name] = useState('');
  const [teamCodeInput, setTeamCodeInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  // Answer input state (starts empty, no pre-filled default value)
  const [estimateInput, setEstimateInput] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const restoreSession = useCallback(async (savedToken: string) => {
    try {
      const data = await apiRequest<{
        participant: ParticipantProfile;
        state: RoomState;
        mySubmission: SubmissionRecord | null;
        myHistory: PersonalHistoryItem[];
      }>('/api/participant/me', { token: savedToken });
      setParticipant(data.participant);
      setRoomState(data.state);
      setMySubmission(data.mySubmission);
      setMyHistory(data.myHistory || []);
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      setToken(null);
      setParticipant(null);
      setRoomState(null);
    }
  }, []);

  useEffect(() => {
    if (token) {
      restoreSession(token);
    }
  }, [token, restoreSession]);

  // Reset estimate input when question changes, and refresh personal scores when status changes
  const currentQuestionId = roomState?.currentQuestion?.id;
  const currentStatus = roomState?.quiz.status;
  useEffect(() => {
    if (token) {
      apiRequest<{
        participant: ParticipantProfile;
        mySubmission: SubmissionRecord | null;
        myHistory: PersonalHistoryItem[];
      }>('/api/participant/me', { token })
        .then((d) => {
          setParticipant(d.participant);
          setMySubmission(d.mySubmission);
          setMyHistory(d.myHistory || []);
        })
        .catch(() => {});
    }
  }, [currentStatus, currentQuestionId, token]);

  useEffect(() => {
    setMySubmission(null);
    setEstimateInput('');
    setSubmitError(null);
  }, [currentQuestionId]);

  // Socket.IO connection + auto-reconnection
  useEffect(() => {
    if (!token || !roomState?.quiz.roomCode) return;

    const socket: Socket = io(WS_BASE, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
    });

    const joinRoom = () => {
      socket.emit(
        'room:join',
        { roomCode: roomState.quiz.roomCode, role: 'participant', token },
        (ack: { ok: boolean; state?: RoomState }) => {
          if (ack?.ok && ack.state) {
            setRoomState(ack.state);
          }
        }
      );
    };

    socket.on('connect', () => {
      setConnected(true);
      joinRoom();
    });

    socket.on('disconnect', () => {
      setConnected(false);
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
  }, [token, roomState?.quiz.roomCode]);

  const countdown = useServerCountdown({
    status: roomState?.quiz.status,
    deadlineIso: roomState?.quiz.questionDeadlineAt,
    serverTimeIso: roomState?.serverTime,
    remainingOnPause: roomState?.quiz.remainingSecondsOnPause,
    totalSeconds: roomState?.currentQuestion?.time_limit_seconds,
  });

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    setJoining(true);
    try {
      const trimmedTeam = teamName.trim();
      const data = await apiRequest<{
        token: string;
        participant: ParticipantProfile;
        state: RoomState;
      }>('/api/participant/join', {
        method: 'POST',
        body: JSON.stringify({
          roomCode: roomCode.trim().toUpperCase(),
          teamName: trimmedTeam,
          teamType,
          member1Name: teamType === 'solo' ? trimmedTeam : member1Name.trim(),
          teamCode: teamType === 'duo' && teamCodeInput.trim() ? teamCodeInput.trim() : undefined,
        }),
      });
      localStorage.setItem(TOKEN_KEY, data.token);
      setToken(data.token);
      setParticipant(data.participant);
      setRoomState(data.state);
    } catch (err: any) {
      setJoinError(err.message || 'Could not join quiz room.');
    } finally {
      setJoining(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !roomState?.currentQuestion) return;
    if (estimateInput.trim() === '') {
      setSubmitError('Please enter your estimate.');
      return;
    }
    const val = Number(estimateInput);
    if (!Number.isFinite(val)) {
      setSubmitError('Please enter a valid number.');
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      const data = await apiRequest<{ submission: SubmissionRecord }>('/api/participant/submit', {
        method: 'POST',
        token,
        body: JSON.stringify({ estimateValue: val }),
      });
      setMySubmission(data.submission);
    } catch (err: any) {
      setSubmitError(err.message || 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLeave = async () => {
    if (token) {
      try {
        await apiRequest('/api/participant/leave', { method: 'POST', token });
      } catch {
        // ignore network error on leave
      }
    }
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setParticipant(null);
    setRoomState(null);
    setMySubmission(null);
    setMyHistory([]);
  };

  // Unauthenticated Join View
  if (!token || !participant || !roomState) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10 sm:py-16">
        <div className="rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 sm:p-8 shadow-xl">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#FF69AF]/15 px-3 py-1 text-xs font-semibold text-[#FF69AF]">
            <Sparkles className="h-3.5 w-3.5" />
            Live Survey Estimation Quiz
          </div>
          <h1 className="mt-3 font-display text-2xl sm:text-3xl font-bold text-[#1c2030] dark:text-[#F8E9D9]">
            Join the Arena
          </h1>
          <p className="mt-1.5 text-sm text-[#1c2030]/70 dark:text-[#F8E9D9]/70">
            Estimate what IITM &amp; GenZ actually voted. Closer estimates score higher!
          </p>

          <form onSubmit={handleJoin} className="mt-6 space-y-4">
            {!editingRoomCode ? (
              <div className="flex items-center justify-between rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-[#8DABCF]">
                  Room:{' '}
                  <span className="ml-1 font-mono text-sm font-bold text-[#FF69AF]">
                    {roomCode}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingRoomCode(true)}
                  className="text-xs font-semibold text-[#8DABCF] hover:text-[#FF69AF] cursor-pointer"
                >
                  Change
                </button>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#8DABCF] mb-1.5">
                  Room Code
                </label>
                <input
                  type="text"
                  required
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                  placeholder="e.g. MARGAZHI27"
                  className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-3 font-mono text-base font-bold tracking-widest text-[#1c2030] dark:text-[#F8E9D9] focus:border-[#FF69AF] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#8DABCF] mb-1.5">
                Participation Mode
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setTeamType('solo')}
                  className={`flex items-center justify-center gap-2 rounded-xl border-2 py-2.5 text-sm font-semibold transition-all cursor-pointer ${
                    teamType === 'solo'
                      ? 'border-[#FF69AF] bg-[#FF69AF]/15 text-[#1c2030] dark:text-[#F8E9D9]'
                      : 'border-[#8DABCF]/25 text-[#1c2030]/60 dark:text-[#F8E9D9]/60'
                  }`}
                >
                  <User className="h-4 w-4" />
                  Solo
                </button>
                <button
                  type="button"
                  onClick={() => setTeamType('duo')}
                  className={`flex items-center justify-center gap-2 rounded-xl border-2 py-2.5 text-sm font-semibold transition-all cursor-pointer ${
                    teamType === 'duo'
                      ? 'border-[#FF69AF] bg-[#FF69AF]/15 text-[#1c2030] dark:text-[#F8E9D9]'
                      : 'border-[#8DABCF]/25 text-[#1c2030]/60 dark:text-[#F8E9D9]/60'
                  }`}
                >
                  <Users className="h-4 w-4" />
                  Duo Team
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#8DABCF] mb-1.5">
                {teamType === 'duo' ? 'Team Name' : 'Your Name / Display Name'}
              </label>
              <input
                type="text"
                required
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder={teamType === 'duo' ? 'e.g. Juliet & Romeo' : 'Enter your name'}
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-3 text-base text-[#1c2030] dark:text-[#F8E9D9] focus:border-[#FF69AF] focus:outline-none"
              />
            </div>

            {teamType === 'duo' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#8DABCF] mb-1.5">
                    Your Name
                  </label>
                  <input
                    type="text"
                    required
                    value={member1Name}
                    onChange={(e) => setMember1Name(e.target.value)}
                    placeholder="Enter your name"
                    className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-3 text-base text-[#1c2030] dark:text-[#F8E9D9] focus:border-[#FF69AF] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#8DABCF] mb-1.5">
                    4-Digit Team PIN (Numbers Only)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="\d{4,6}"
                    maxLength={6}
                    value={teamCodeInput}
                    onChange={(e) => setTeamCodeInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="e.g. 4829 (leave blank to auto-create)"
                    className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-2.5 font-mono text-base tracking-widest text-[#1c2030] dark:text-[#F8E9D9] focus:border-[#FF69AF] focus:outline-none"
                  />
                  <p className="mt-1.5 text-xs text-[#8DABCF]">
                    Max 2 members per team. Share your <strong>Team Name</strong> &amp;{' '}
                    <strong>4-digit PIN</strong> with your partner so only they can join.
                  </p>
                </div>
              </div>
            )}

            {joinError && (
              <div className="rounded-xl border border-[#FF69AF]/50 bg-[#FF69AF]/15 px-4 py-2.5 text-sm text-[#FF69AF] font-medium">
                {joinError}
              </div>
            )}

            <button
              type="submit"
              disabled={joining}
              className="w-full rounded-xl bg-[#FF69AF] px-5 py-3 font-display text-base font-bold text-[#1c2030] shadow-md hover:brightness-105 disabled:opacity-60 transition-all cursor-pointer"
            >
              {joining ? 'Joining Room...' : 'Enter Quiz Room'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const { quiz, currentQuestion, leaderboard } = roomState;
  const selfEntry = leaderboard.find(
    (e) => e.participantId === participant.id || e.memberIds?.includes(participant.id)
  );
  const myScore = selfEntry ? selfEntry.totalScore : Number(participant.total_score ?? 0);
  const myRank = selfEntry ? selfEntry.rank : Number(participant.current_rank ?? 0);

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:py-8 space-y-6">
      {/* Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#8DABCF]/25 bg-[#FFFFFF] dark:bg-[#252a3f] px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FF69AF]/15 text-[#FF69AF] font-bold">
            {participant.team_type === 'duo' ? (
              <Users className="h-5 w-5" />
            ) : (
              <User className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="font-display font-bold text-[#1c2030] dark:text-[#F8E9D9]">
              {participant.team_name}
            </div>
            <div className="text-xs text-[#8DABCF] font-mono">
              Room {quiz.roomCode}
              {participant.team_type === 'duo' && participant.team_code
                ? ` · Team PIN: ${participant.team_code}`
                : ''}
              {' · '}
              {myScore.toLocaleString()} pts
              {myRank > 0 ? ` · Rank #${myRank} of ${roomState.totalParticipants}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
              connected
                ? 'bg-emerald-500/15 text-emerald-500'
                : 'bg-[#FF69AF]/15 text-[#FF69AF]'
            }`}
          >
            {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {connected ? 'Live' : 'Reconnecting'}
          </span>
          <button
            onClick={handleLeave}
            title="Leave room"
            className="rounded-lg p-2 text-[#8DABCF] hover:bg-[#8DABCF]/15 hover:text-[#FF69AF] transition-colors cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Lobby State */}
      {(quiz.status === 'lobby' || quiz.status === 'draft') && (
        <div className="rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-8 text-center shadow-lg">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#8DABCF]/20 text-[#8DABCF]">
            <Clock className="h-7 w-7" />
          </div>
          <h2 className="mt-4 font-display text-2xl font-bold text-[#1c2030] dark:text-[#F8E9D9]">
            {quiz.title}
          </h2>
          <p className="mt-2 text-sm text-[#1c2030]/70 dark:text-[#F8E9D9]/70">
            You&apos;re in! Waiting for the host to start the first survey question.
          </p>
          <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#F8E9D9] dark:bg-[#1c2030] px-4 py-1.5 text-xs font-mono font-semibold text-[#1c2030] dark:text-[#8DABCF]">
            {roomState.totalParticipants} participants joined
          </div>
        </div>
      )}

      {/* Question Card (Active / Paused / Closed / Revealed) */}
      {currentQuestion &&
        (quiz.status === 'question_active' ||
          quiz.status === 'paused' ||
          quiz.status === 'question_closed' ||
          quiz.status === 'answer_revealed') && (
          <div className="rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 sm:p-8 shadow-xl space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <span className="inline-block rounded-full bg-[#8DABCF]/20 px-3 py-1 text-xs font-mono font-bold text-[#8DABCF]">
                  Question {quiz.currentQuestionIndex + 1} of {quiz.totalQuestions}
                </span>
                <span className="ml-2 text-xs font-medium uppercase tracking-wider text-[#FF69AF]">
                  {currentQuestion.question_type === 'percentage'
                    ? 'Percentage Estimate'
                    : 'Numerical Estimate'}
                </span>
              </div>
              <CountdownRing
                remainingSeconds={countdown.remainingSeconds}
                progress={countdown.progress}
                isPaused={quiz.status === 'paused'}
              />
            </div>

            <h2 className="font-display text-xl sm:text-2xl font-bold leading-snug text-[#1c2030] dark:text-[#F8E9D9]">
              {currentQuestion.prompt}
            </h2>

            {/* Submission Form */}
            {quiz.status === 'question_active' && !mySubmission && (
              <form onSubmit={handleSubmit} className="space-y-5 pt-2">
                {currentQuestion.question_type === 'percentage' && (
                  <div className="space-y-2">
                    <input
                      type="range"
                      min={currentQuestion.min_value}
                      max={currentQuestion.max_value}
                      step={1}
                      value={
                        estimateInput === ''
                          ? Math.round((currentQuestion.min_value + currentQuestion.max_value) / 2)
                          : Number(estimateInput)
                      }
                      onChange={(e) => setEstimateInput(e.target.value)}
                      className="w-full accent-[#FF69AF] cursor-pointer"
                    />
                    <div className="flex justify-between text-xs font-mono text-[#8DABCF]">
                      <span>{currentQuestion.min_value}%</span>
                      <span>{Math.round((currentQuestion.min_value + currentQuestion.max_value) / 2)}%</span>
                      <span>{currentQuestion.max_value}%</span>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <div className="relative flex-1">
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      min={currentQuestion.min_value}
                      max={currentQuestion.max_value}
                      required
                      placeholder={`${currentQuestion.min_value} – ${currentQuestion.max_value}`}
                      value={estimateInput}
                      onChange={(e) => setEstimateInput(e.target.value)}
                      className="w-full rounded-2xl border-2 border-[#8DABCF]/40 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-3.5 pr-16 font-mono text-2xl font-bold text-[#1c2030] dark:text-[#F8E9D9] focus:border-[#FF69AF] focus:outline-none"
                    />
                    {currentQuestion.unit && (
                      <span className="absolute right-4 top-1/2 -translate-y-1/2 font-mono text-sm font-bold text-[#8DABCF]">
                        {currentQuestion.unit}
                      </span>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-2xl bg-[#FF69AF] px-6 py-4 font-display text-base font-bold text-[#1c2030] shadow-md hover:brightness-105 disabled:opacity-60 transition-all cursor-pointer"
                  >
                    {submitting ? 'Sending...' : 'Lock In'}
                  </button>
                </div>
                <p className="text-xs text-[#8DABCF]">
                  Valid range: {currentQuestion.min_value} to {currentQuestion.max_value}{' '}
                  {currentQuestion.unit}. One submission per question.
                </p>

                {submitError && (
                  <div className="rounded-xl bg-[#FF69AF]/15 px-4 py-2 text-sm text-[#FF69AF] font-medium">
                    {submitError}
                  </div>
                )}
              </form>
            )}

            {/* Submitted Confirmation */}
            {mySubmission && quiz.status !== 'answer_revealed' && (
              <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4">
                <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-500" />
                <div>
                  <div className="font-display font-bold text-[#1c2030] dark:text-[#F8E9D9]">
                    Estimate Locked: {mySubmission.estimate_value}
                    {currentQuestion.unit}
                  </div>
                  <div className="text-xs text-[#1c2030]/70 dark:text-[#F8E9D9]/70">
                    Waiting for submissions to close &amp; host to reveal the survey result.
                  </div>
                </div>
              </div>
            )}

            {/* Paused or Closed without submission */}
            {!mySubmission && (quiz.status === 'paused' || quiz.status === 'question_closed') && (
              <div className="flex items-center gap-3 rounded-2xl border border-[#8DABCF]/35 bg-[#8DABCF]/10 p-4">
                <Lock className="h-5 w-5 shrink-0 text-[#8DABCF]" />
                <div className="text-sm font-medium text-[#1c2030] dark:text-[#F8E9D9]">
                  {quiz.status === 'paused'
                    ? 'Quiz is paused by the administrator.'
                    : 'Submissions are closed. Waiting for the actual survey result!'}
                </div>
              </div>
            )}

            {/* Answer Revealed */}
            {quiz.status === 'answer_revealed' && currentQuestion.correct_answer !== undefined && (
              <div className="space-y-4 rounded-2xl border-2 border-[#FF69AF]/50 bg-[#F8E9D9]/60 dark:bg-[#1c2030] p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#8DABCF]">
                      Actual Survey Result
                    </div>
                    <div className="font-mono text-4xl font-bold text-[#FF69AF]">
                      {currentQuestion.correct_answer}
                      <span className="ml-1 text-xl">{currentQuestion.unit}</span>
                    </div>
                  </div>
                  {mySubmission ? (
                    <div className="text-right">
                      <div className="text-xs font-semibold uppercase tracking-wider text-[#8DABCF]">
                        Your Answer
                      </div>
                      <div className="font-mono text-2xl font-bold text-[#1c2030] dark:text-[#F8E9D9]">
                        {mySubmission.estimate_value}
                        {currentQuestion.unit}
                      </div>
                      <div className="text-xs font-mono text-[#8DABCF]">
                        Diff: ±
                        {mySubmission.abs_diff ??
                          Math.round(
                            Math.abs(mySubmission.estimate_value - currentQuestion.correct_answer) *
                              100
                          ) / 100}
                      </div>
                      {mySubmission.score_awarded !== null && (
                        <div className="mt-1 inline-block rounded-lg bg-emerald-500/15 px-2.5 py-0.5 font-mono text-sm font-bold text-emerald-500">
                          +{mySubmission.score_awarded} pts
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-right text-xs font-medium text-[#8DABCF]">
                      No answer submitted before timer ended (+0 pts)
                    </div>
                  )}
                </div>
                {roomState.questionStats?.closestTeam && (
                  <div className="border-t border-[#8DABCF]/20 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#1c2030]/80 dark:text-[#F8E9D9]/80">
                    <span>
                      Closest guess:{' '}
                      <span className="font-bold text-[#FF69AF]">
                        {roomState.questionStats.closestTeam.teamName}
                      </span>{' '}
                      ({roomState.questionStats.closestTeam.estimate}
                      {currentQuestion.unit}, ±{roomState.questionStats.closestTeam.absDiff})
                    </span>
                    <span className="font-mono font-bold text-[#8DABCF]">
                      Your Standing: {myScore.toLocaleString()} pts
                      {myRank > 0 ? ` (Rank #${myRank}/${roomState.totalParticipants})` : ''}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

      {/* Personal Answer History */}
      {myHistory.length > 0 && quiz.status !== 'lobby' && quiz.status !== 'draft' && (
        <div className="rounded-2xl border border-[#8DABCF]/25 bg-[#FFFFFF] dark:bg-[#252a3f] p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-[#1c2030] dark:text-[#F8E9D9]">
              Your Personal Answers
            </h3>
            <span className="font-mono text-xs font-bold text-[#FF69AF]">
              Total: {participant.total_score} pts
            </span>
          </div>
          <div className="divide-y divide-[#8DABCF]/15">
            {myHistory.map((item) => (
              <div
                key={item.questionId}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-mono text-xs font-bold text-[#8DABCF] mr-2">
                    Q{item.questionNumber}
                  </span>
                  <span className="text-[#1c2030] dark:text-[#F8E9D9] line-clamp-1">
                    {item.prompt}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono text-xs shrink-0">
                  <span>
                    You:{' '}
                    <strong className="text-[#1c2030] dark:text-[#F8E9D9]">
                      {item.yourEstimate}
                      {item.unit}
                    </strong>
                  </span>
                  {item.actualAnswer !== null && (
                    <span>
                      Actual:{' '}
                      <strong className="text-[#FF69AF]">
                        {item.actualAnswer}
                        {item.unit}
                      </strong>
                    </span>
                  )}
                  {item.absDiff !== null && (
                    <span className="text-[#8DABCF]">±{item.absDiff}</span>
                  )}
                  {item.scoreAwarded !== null && (
                    <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-500">
                      +{item.scoreAwarded}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Admin-Triggered Participants Roster */}
      {(quiz.status === 'participants' || quiz.participantsVisible) &&
        (roomState.participantsRoster?.length ?? 0) > 0 && (
          <ParticipantsRosterView entries={roomState.participantsRoster || []} />
        )}

      {/* Leaderboard Section (Only shown when Admin approves or triggers Show Leaderboard) */}
      {(quiz.leaderboardApproved || quiz.status === 'leaderboard' || quiz.status === 'ended') &&
        leaderboard.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Trophy className="h-5 w-5 text-[#FF69AF]" />
              <h3 className="font-display text-lg font-bold text-[#1c2030] dark:text-[#F8E9D9]">
                {quiz.status === 'ended' ? 'Final Standings' : 'Live Leaderboard'}
              </h3>
            </div>
            <LeaderboardView
              entries={leaderboard}
              highlightParticipantId={participant.id}
              compact={quiz.status === 'answer_revealed'}
            />
          </div>
        )}
    </div>
  );
}

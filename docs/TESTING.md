# Testing Documentation — GenZ: Romeo & Juliet Live Survey Quiz

## Automated Integration Test Suite

Run the automated backend integration tests from `backend/`:

```bash
cd backend
npm test
```

### Scenarios Covered
1. **Health Check (`GET /api/health`)** — Verifies database connectivity and service status.
2. **Configurable Scoring Engine**:
   - Linear proximity scoring (`|estimate - actual|`).
   - Exponential/Gaussian decay scoring + exact hit bonus.
   - Fair tie-handling with standard competition ranking (`1, 1, 3`).
3. **Simultaneous Solo & Duo Participation**:
   - Concurrent `POST /api/participant/join` calls.
   - Enforces `member2Name` requirement for Duo teams.
4. **Premature Access & Answer Leakage Prevention**:
   - Verifies `currentQuestion` is `null` before quiz starts.
   - Rejects submissions before `question_active` (`400`).
   - Verifies `correct_answer` is stripped from Participant and Display payloads until `answer_revealed`.
5. **Admin Controls & Pause/Resume**:
   - Quiz creation, question creation, start, pause (blocks submissions), resume, reveal, export CSV, end quiz.
6. **Concurrent Submissions & Duplicate Guard**:
   - Multiple participants submitting simultaneously via `Promise.all`.
   - Second submission for the same question returns `409 DUPLICATE_SUBMISSION`.
7. **Server-Authoritative Timer Expiration**:
   - Short 1-second question auto-closes on the server; late submissions are rejected (`400`).
8. **Reconnection Recovery**:
   - Socket.IO disconnect followed by `GET /api/participant/me` restores participant session and prior submission.

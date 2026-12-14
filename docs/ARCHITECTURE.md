# System Architecture — GenZ: Romeo & Juliet Live Survey Quiz Platform

**Event:** GenZ – Romeo & Juliet (Margazhi Technicals, IIT Madras — Margazhi'27)

## 1. High-Level Architecture

```
+-----------------------+      +-----------------------+      +-----------------------+
|   Admin Dashboard     |      |  Participant Client   |      |  Live Display Screen  |
|  (React + Tailwind)   |      |  (Solo / Duo Mode)    |      | (Google Meet Share)   |
+-----------+-----------+      +-----------+-----------+      +-----------+-----------+
            |                              |                              |
            | HTTPS REST + Socket.IO       | HTTPS REST + Socket.IO       | Socket.IO + REST
            +------------------------------+------------------------------+
                                           |
                                           v
                     +-------------------------------------------+
                     |        Node.js + Express + Socket.IO      |
                     |  - JWT Role-Based Auth (Admin/Participant)|
                     |  - Server-Authoritative Timer Manager     |
                     |  - Configurable Scoring Engine            |
                     |  - Duplicate Submission Guard             |
                     +---------------------+---------------------+
                                           |
                                           v
                     +-------------------------------------------+
                     |     Database Adapter (Repository Layer)   |
                     |  - Production: PostgreSQL (pg + Pool)     |
                     |  - Local/Test: SQLite (node:sqlite)       |
                     +-------------------------------------------+
```

## 2. Role-Based Access & Security
- **Admin:** Authenticated via `/api/auth/admin/login` (bcrypt password verification + signed JWT with `role: "admin"`). Full CRUD on quizzes/questions, quiz lifecycle controls, scoring config, leaderboard approval, CSV/JSON export.
- **Participant:** Joins via room code (`/api/participant/join`) as **Solo** or **Duo** (single team account with `member_1_name` and optional `member_2_name`). Receives a signed JWT (`role: "participant"`, `participantId`, `quizId`) persisted in `localStorage` for seamless reconnection.
- **Audience / Display Screen:** Connects to `/display/:roomCode` (read-only room state via public display endpoint + Socket.IO room). Never receives `correct_answer` until the quiz state transitions to `answer_revealed` or `ended`.

## 3. Server-Authoritative Quiz State Machine

```
draft --> lobby --> question_active <--> paused
                         |
                 (timer expires / admin closes)
                         v
                  question_closed
                         |
                 (admin reveals answer)
                         v
                  answer_revealed --> leaderboard --> (next question -> question_active)
                                                      (last question -> ended)
```

- The server stores `question_started_at` and `question_deadline_at` (UTC timestamps).
- A server-side `setTimeout` triggers automatic transition to `question_closed` when `question_deadline_at` is reached, rejecting late submissions (`400 QUESTION_CLOSED`).
- Pausing freezes `remaining_seconds_on_pause`; resuming computes a fresh `question_deadline_at`.
- `correct_answer` is stripped from all participant and display payloads until `status === 'answer_revealed'` or `'ended'`.

## 4. Configurable Scoring Engine
Supports three scoring formulas configurable per quiz:
1. **Linear Proximity:** `maxPoints * max(0, 1 - diff / maxError) + exactBonus (if diff == 0)`
2. **Exponential / Gaussian Decay:** `maxPoints * exp(-(diff / decayScale)^2) + exactBonus`
3. **Tiered Accuracy Bands:** Configurable error thresholds mapping to fixed point tiers.

Optional **Speed Bonus / Tie-Breaker:**
- `speedBonusMax`: awards up to `speedBonusMax` points proportionally to remaining time when `score > 0`.
- **Fair Tie Handling:** Standard competition ranking (`1, 1, 3`). Ties on `total_score` are broken by lower `total_abs_diff`, then faster `total_response_ms`; identical values share the same rank.

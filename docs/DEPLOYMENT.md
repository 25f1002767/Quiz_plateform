# Cloud Deployment Guide — Margazhi'27 Live Survey Quiz

## 1. Local Development

### Backend
```bash
cd backend
cp .env.example .env
npm install
npm run migrate
npm run dev
```
Server runs at `http://localhost:4000` (uses local SQLite `./data/quiz.db` by default).

### Frontend
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```
Frontend runs at `http://localhost:5173`.

Default seeded room code: **`MARGAZHI27`** (5 sample GenZ survey questions).

---

## 2. Docker Compose (Production with PostgreSQL)

1. Set production secrets in your shell or `.env` file alongside `docker-compose.yml`:
   ```bash
   export POSTGRES_PASSWORD="your-strong-db-password"
   export JWT_SECRET="your-64-char-random-jwt-secret"
   export ADMIN_USERNAME="admin"
   export ADMIN_PASSWORD="your-strong-admin-password"
   export CORS_ORIGIN="https://quiz.margazhi.iitm.ac.in"
   ```
2. Launch all services:
   ```bash
   docker compose up -d --build
   ```
3. Place a TLS reverse proxy (Caddy, Nginx + Certbot, or Cloud Load Balancer) in front of port `8080` for HTTPS/WSS.

---

## 3. Separate Cloud Deployment (Render / Railway / Cloud Run + Vercel / Netlify)

### Backend + PostgreSQL
1. Provision a managed PostgreSQL instance and run `database/schema.sql`.
2. Deploy `backend/` as a Node.js web service:
   - **Build Command:** `npm ci && npm run build`
   - **Start Command:** `node dist/db/migrate.js && node dist/server.js`
   - **Health Check Path:** `/api/health`
   - **Required Env Vars:** `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `CORS_ORIGIN`.

### Frontend
1. Deploy `frontend/` as a static site (Vercel / Netlify / Cloudflare Pages):
   - **Build Command:** `npm ci && npm run build`
   - **Output Directory:** `dist`
   - **Env Vars:** `VITE_API_URL=https://your-backend-domain.com`, `VITE_WS_URL=https://your-backend-domain.com`.

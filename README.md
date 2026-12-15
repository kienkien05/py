# Homelab Control Plane (Node.js + React)

He thong quan ly Homelab (NAS, VPS/Containers, Minecraft, Network & AI Agent 8-Layer) duoc viet lai 100% backend bang **Node.js (Express ESM)**, giu nguyen giao dien **React + Vite** NetBird-graphite Bento Widget.

## Kien truc

- **Backend (`backend/`)**: Node.js 22+ (`express`, `helmet`, `cors`, `express-rate-limit`, `bcryptjs`, `multer`, `ssh2`, `@google/genai`, `pg`, `node:sqlite`).
  - Ho tro **SQLite** mac dinh (`node:sqlite` built-in) khi chay local, va tu dong chuyen sang **PostgreSQL** khi co bien moi truong `POSTGRES_DB`.
  - **AI Agent 8 Layers**: Model, System Prompt, RAG/Live Context, Memory, Role-scoped Tools, RBAC & HITL (`pending_approvals`), Forced Input Guardrails (VI/EN prompt-injection & destructive command blocking), Role-scoped FAQ Cache & Model Router (`flash-lite` vs `flash/pro`), va Observability (`agent_trace_logs`).
- **Frontend (`frontend/`)**: React + Vite, proxy `/api` toi `http://127.0.0.1:8000`.

## Chay local (Development)

```bash
# 1. Khoi dong Backend (port 8000)
cd backend
npm install
npm start

# 2. Khoi dong Frontend (port 5173)
cd ../frontend
npm install
npm run dev
```

## Chay Test & Build

```bash
cd backend && npm test
cd ../frontend && npm run build
```

## Chay Production voi Docker Compose

```bash
docker compose up -d --build
```

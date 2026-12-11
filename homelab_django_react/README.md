# Homelab Cloud NAS & VPS Manager (React + Django + 8-Layer AI Agent)

Hệ thống quản trị Homelab Cloud (NAS + VPS + AI Agent 8 lớp) thiết kế theo kiến trúc Production-ready:
- **Frontend:** React + Vite (`frontend/`) — Token Auth, 8-Layer toggle switches, HITL Approval Queue, NAS Quota + Upload/Download/Delete, VPS Node + Guarded SSH Runner, Observability.
- **Backend:** Django 6.1 + Django REST Framework + DRF TokenAuthentication (`backend/`).
- **8-Layer AI Agent (`backend/agent_layers/`):**
  1. `step01_model.py`: OpenRouter / Gemini / OfflineHomelabLLM
  2. `step02_system_prompt.py`: System prompt & vai trò quản trị Homelab
  3. `step03_rag.py`: Runbook search & SessionMemory
  4. `step04_tools_mcp.py`: `psutil` host metrics, NAS CRUD, VPSNode, `restart_service`
  5. `step05_rbac.py`: `UserProfile` RBAC (`user` / `operator` / `admin`) + HITL `PendingApproval`
  6. `step06_guardrails.py`: Prompt-injection filter, NAS path-traversal jail, SSH command allowlist
  7. `step07_cache_router.py`: Metric & runbook cache + routing
  8. `step08_observability.py`: `AgentTraceLog` audit trail & latency tracking
- **Production Stack:** PostgreSQL 16 + Gunicorn + WhiteNoise + Nginx reverse proxy (`docker-compose.yml`).

## Chạy Development (Windows / Local)

### 1. Backend (Django)
```powershell
cd backend
pip install -r requirements.txt
python manage.py migrate
python -X utf8 manage.py test -v 2
python manage.py runserver 8000
```

### 2. Frontend (React + Vite)
```powershell
cd frontend
npm install
npm run dev
```
Mở trình duyệt tại `http://localhost:5173`. Vite tự động proxy `/api/*` sang `http://127.0.0.1:8000`.

## Chạy Production (Docker Compose)
1. Tạo file `.env` từ `.env.example` và điền `DJANGO_SECRET_KEY`, `POSTGRES_PASSWORD`, `OPENROUTER_API_KEY` / `GEMINI_API_KEY` (nếu dùng LLM cloud).
2. Khởi chạy:
```bash
docker compose up -d --build
```
Truy cập hệ thống qua Nginx tại `http://localhost`.

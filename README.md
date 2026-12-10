# Imagine AI Studio

A self-hostable AI image-generation studio with encrypted OpenAI API-key storage, sequential failover, generation history, and a React interface.

## Current status

Initial scaffold. The application is designed for a single trusted operator; authentication and production hardening are required before exposing it publicly.

## Important quota note

Multiple API keys do not multiply OpenAI quotas when they belong to the same project or share an organization-level limit. Add keys from independently billed projects/organizations only where permitted. The key manager skips rate-limited or invalid keys and observes cooldowns; it does not bypass provider limits.

## Requirements

- Python 3.11+
- Node.js 20+
- An OpenAI API key with access to the selected GPT Image model

## Local development

### Backend

```bash
cd backend
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env` from `.env.example`, generate a Fernet key, and set `APP_ENCRYPTION_KEY`. Start the API:

```bash
uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. The frontend expects the API at http://localhost:8000 by default.

## Deployment

Deploy the frontend and backend separately. Configure `APP_ENCRYPTION_KEY`, `DATABASE_PATH`, `GENERATED_DIR`, `CORS_ORIGINS`, and `OPENAI_IMAGE_MODEL` as backend environment variables. Use persistent storage for the SQLite database and generated images, or replace them with managed PostgreSQL/object storage. Never put API keys in frontend environment variables or commit `.env` files.

## Security before public launch

This starter is not a multi-user service. Add authentication, rate limiting, CSRF protection where applicable, private image storage, backups, and a persistent database before exposing it to the internet. Keep the repository private if you do not want source code visible publicly.

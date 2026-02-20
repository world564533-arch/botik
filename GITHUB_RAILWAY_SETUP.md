# GitHub + Railway Setup Plan

This project is a monorepo with:

- `backend/` (Node.js + Express API + Telegram webhook)
- `miniapp/` (React + Vite Telegram Mini App frontend)

## 1) Push project to GitHub

1. Create an empty GitHub repository (without README/license/gitignore).
2. Run:

```bash
cd /home/dev/botik-gpt
git init
git branch -M main
git add .
git commit -m "Initial import: backend + miniapp"
git remote add origin git@github.com:<YOUR_USER>/<YOUR_REPO>.git
git push -u origin main
```

## 2) Deploy backend to Railway

Create a Railway service from this repo with:

- **Root directory**: `backend`
- **Build command**: `npm ci && npm run build`
- **Start command**: `npm run start`

Set environment variables in Railway service settings:

- `PORT` is provided by Railway automatically (do not hardcode 8080 in Railway env)
- `DATABASE_URL=<Railway Postgres URL>`
- `JWT_SECRET=<strong random secret>`
- `CORS_ORIGIN=<your frontend URL>`
- `TELEGRAM_BOT_TOKEN=<telegram bot token>`
- `MINI_APP_URL=<your frontend URL>`
- `GEMINI_API_KEY=<key>`
- `OPENAI_API_KEY=<key>` (optional if not used)
- `TELEGRAM_WEBHOOK_URL=<backend public URL>`
- `TELEGRAM_WEBHOOK_PATH=/webhook`

## 3) Deploy frontend

You can deploy `miniapp/` either:

- as static hosting (Vercel/Netlify/Railway static), or
- keep nginx/VPS hosting.

If using a second Railway service:

- **Root directory**: `miniapp`
- **Build command**: `npm ci && npm run build`
- **Start command**: serve static `dist` (Railway static template) or use your preferred static server

Set frontend env:

- `VITE_API_URL=<backend public URL>`
- `VITE_APP_VERSION=<increment per deploy>`

## 4) Telegram bot wiring

After deploy:

1. Set `MINI_APP_URL` in backend env to the deployed frontend URL.
2. Ensure webhook points to deployed backend:

```bash
https://api.telegram.org/bot<TOKEN>/setWebhook?url=<BACKEND_URL>/webhook
```

3. Verify:
- `getWebhookInfo`
- `getChatMenuButton`

## 5) Local development after migration

```bash
git clone git@github.com:<YOUR_USER>/<YOUR_REPO>.git
cd <YOUR_REPO>

cp backend/env.example backend/.env
cp miniapp/.env.example miniapp/.env
```

Run backend and frontend:

```bash
cd backend && npm i && npm run dev
cd miniapp && npm i && npm run dev
```

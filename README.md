# Telegram Mini App Chat (Gemini + OpenAI Voice)

Telegram Mini App with:

- text chat (Gemini)
- streaming assistant responses
- voice transcription via OpenAI STT
- voice synthesis via OpenAI TTS
- optional full voice pipeline: `voice -> text -> Gemini -> voice`

## Stack

- Frontend: React + Vite + TypeScript
- Backend: Node.js + Express + TypeScript
- Database: PostgreSQL
- LLM: Gemini (`gemini-2.5-flash`)
- Voice:
  - STT: OpenAI `gpt-4o-transcribe`
  - TTS: OpenAI `gpt-4o-mini-tts` (`alloy`)

## Main flow

1. Telegram opens Mini App
2. Frontend authenticates with `POST /auth/telegram`
3. User sends text/voice
4. Backend runs Gemini response pipeline
5. For voice endpoints backend uses OpenAI STT/TTS

## Backend env

Create `backend/.env` from `backend/env.example`.

Required:

- `DATABASE_URL`
- `JWT_SECRET`
- `TELEGRAM_BOT_TOKEN`
- `MINI_APP_URL`
- `GEMINI_API_KEY`
- `OPENAI_API_KEY`

Optional:

- `CORS_ORIGIN`
- `GEMINI_TIMEOUT_MS`
- `OPENAI_BASE_URL`
- `OPENAI_STT_MODEL` (default `gpt-4o-transcribe`)

## Run

### Backend

```bash
cd backend
npm install
npm run migrate
npm run dev
```

### Frontend

```bash
cd miniapp
npm install
npm run dev
```

Create `miniapp/.env` from `miniapp/.env.example`.

## Voice endpoints

### `POST /api/voice`

Input: `multipart/form-data`, field `audio`  
Output:

```json
{
  "text": "распознанный текст",
  "duration": 1.9
}
```

### `POST /api/tts`

Input:

```json
{
  "text": "Привет!"
}
```

Output: MP3 file stream.

### `POST /api/voice-chat`

Input: `multipart/form-data`, field `audio`, optional `chatId`  
Pipeline:

1. OpenAI STT
2. Gemini reply
3. OpenAI TTS

Output:

```json
{
  "text": "что сказал пользователь",
  "reply": "ответ Gemini",
  "voiceUrl": "/tmp/tts-1730000000000-ab12cd.mp3"
}
```

## Realtime / streaming

- Assistant text stream: `POST /api/chat/stream`
- Voice partial stream is disabled in this version (migrated from local whisper to OpenAI STT).

## Notes

- Local `whisper-local` runtime is disabled and not used by backend.
- Temporary MP3 files for TTS are auto-cleaned.
- Voice temp upload files are deleted after processing.
- Static route `/tmp` is enabled for generated TTS files.

## Quick checks

### Health

```bash
curl http://localhost:8080/health
curl http://localhost:8080/api/chat/health
```

### STT

```bash
curl -X POST http://localhost:8080/api/voice \
  -H "Authorization: Bearer <JWT>" \
  -F "audio=@sample.ogg"
```

### TTS

```bash
curl -X POST http://localhost:8080/api/tts \
  -H "Authorization: Bearer <JWT>" \
  -H "Content-Type: application/json" \
  -d "{\"text\":\"Привет\"}" \
  --output speech.mp3
```

### Voice chat full pipeline

```bash
curl -X POST http://localhost:8080/api/voice-chat \
  -H "Authorization: Bearer <JWT>" \
  -F "audio=@sample.ogg"
```

import { config as loadEnv } from "dotenv";

loadEnv();

function getEnv(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing env var: ${name}`);
  }
  return value;
}

function getNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  if (Number.isNaN(value)) {
    throw new Error(`Env var ${name} must be a number`);
  }
  return value;
}

function getFirstNumberEnv(names: string[], fallback: number): number {
  for (const name of names) {
    const raw = process.env[name];
    if (!raw) {
      continue;
    }
    const value = Number(raw);
    if (Number.isNaN(value)) {
      throw new Error(`Env var ${name} must be a number`);
    }
    return value;
  }
  return fallback;
}

export const appConfig = {
  // Railway sets PORT automatically; BACKEND_PORT is kept as local fallback.
  port: getFirstNumberEnv(["PORT", "BACKEND_PORT"], 8080),
  dbUrl: getEnv("DATABASE_URL"),
  jwtSecret: getEnv("JWT_SECRET"),
  corsOrigin: getEnv("CORS_ORIGIN", "*"),
  telegramBotToken: getEnv("TELEGRAM_BOT_TOKEN"),
  telegramWebhookUrl: process.env.TELEGRAM_WEBHOOK_URL ?? "",
  telegramWebhookPath: getEnv("TELEGRAM_WEBHOOK_PATH", "/webhook"),
  telegramWebhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
  miniAppUrl: getEnv("MINI_APP_URL", "http://localhost:5173"),
  trialDurationHours: getNumberEnv("TRIAL_DURATION_HOURS", 168),
  trialMessageLimit: getNumberEnv("TRIAL_MESSAGE_LIMIT", 100),
  trialImageLimit: getNumberEnv("TRIAL_IMAGE_LIMIT", 20),
  gemini: {
    apiKey: process.env.GEMINI_API_KEY ?? "",
    timeoutMs: getNumberEnv("GEMINI_TIMEOUT_MS", 15000)
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY ?? "",
    baseUrl: process.env.OPENAI_BASE_URL,
    textModel: getEnv("OPENAI_TEXT_MODEL", "gpt-4o-mini"),
    imageModel: getEnv("OPENAI_IMAGE_MODEL", "gpt-image-1"),
    sttModel: getEnv("OPENAI_STT_MODEL", "gpt-4o-transcribe")
  }
};







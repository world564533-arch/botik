import cors from "cors";
import express from "express";
import { appConfig } from "./config.js";
import { apiRouter } from "./routes/api.js";
import { authRouter } from "./routes/auth.js";
import { chatsRouter } from "./routes/chats.js";
import { imageRouter } from "./routes/image.js";
import { messageRouter } from "./routes/message.js";
import { trialRouter } from "./routes/trial.js";
import {
  initTelegramBot,
  telegramWebhookMiddleware,
  telegramWebhookPath
} from "./services/telegram.js";
import { voiceRouter } from "./routes/voice.js";
import { HttpError } from "./utils.js";

const app = express();

app.use(
  cors({
    origin: appConfig.corsOrigin === "*" ? true : appConfig.corsOrigin
  })
);
app.use(express.json({ limit: "3mb" }));
app.use((req, res, next) => {
  if (req.url === "/" || req.url.endsWith(".html")) {
    res.setHeader("Cache-Control", "no-store");
  }
  next();
});

if (appConfig.telegramWebhookUrl) {
  console.log("Webhook path:", telegramWebhookPath);
  console.log("Webhook URL:", appConfig.telegramWebhookUrl);
  app.use(telegramWebhookMiddleware);
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use("/tmp", express.static("tmp"));
app.use("/api", apiRouter);
app.use("/auth", authRouter);
app.use("/trial", trialRouter);
app.use("/", chatsRouter);
app.use("/message", messageRouter);
app.use("/image", imageRouter);
app.use("/voice", voiceRouter);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      error: err.code ?? err.message
    });
    return;
  }

  console.error(err);
  res.status(500).json({ error: "INTERNAL_ERROR" });
});

app.listen(appConfig.port, () => {
  console.log(`Backend started on :${appConfig.port}`);
});

void initTelegramBot().catch((error: unknown) => {
  console.error("Telegram bot init failed", error);
  process.exit(1);
});





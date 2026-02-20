import multer from "multer";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { Router } from "express";
import { z } from "zod";
import { askGemini, askGeminiStream, askGeminiWithImage, GeminiConfigError, GeminiTimeoutError } from "../gemini.js";
import { appConfig } from "../config.js";
import { requireAuth } from "../middleware/auth.js";
import {
  assertChatOwner,
  deleteLastAssistantTextMessage,
  getChatSummary,
  getLastUserTextOrVoiceMessage,
  getRecentMessages,
  refreshChatSummary,
  saveMessage
} from "../services/chat.js";
import {
  resolveCurrentTariffPlan,
  resolveGeminiModelForCurrentTariff,
  resolveGeminiModelForTariff
} from "../services/tariff.js";
import { assertMessageLimit, assertTrialActive } from "../services/trial.js";
import { analyzeImage } from "../services/ai.js";
import { removeTempAudioFile, transcribeWithOpenAI, writeTempAudioFile } from "../services/stt-openai.js";
import { synthesizeSpeech } from "../services/tts-openai.js";
import { asyncHandler, HttpError } from "../utils.js";

const bodySchema = z.object({
  message: z.string().trim().min(1)
});

const streamQuerySchema = z.object({
  chatId: z.coerce.number().int().positive(),
  regenerate: z.union([z.literal("1"), z.literal("true"), z.literal("0"), z.literal("false")]).optional()
});

const ttsBodySchema = z.object({
  text: z.string().trim().min(1)
});

const voiceChatBodySchema = z.object({
  chatId: z.coerce.number().int().positive().optional()
});

const imageAnalyzeBodySchema = z.object({
  chatId: z.coerce.number().int().positive(),
  prompt: z.string().trim().max(1000).optional()
});

const chatMessageBodySchema = z.object({
  chatId: z.coerce.number().int().positive(),
  message: z.string().optional()
});

type HistoryMessage = { role: "system" | "user" | "assistant"; content: string };

function mapGeminiError(error: unknown): HttpError | undefined {
  if (error instanceof GeminiTimeoutError) {
    return new HttpError(504, "AI_TIMEOUT", "AI_TIMEOUT");
  }
  if (error instanceof GeminiConfigError) {
    return new HttpError(500, "AI_NOT_CONFIGURED", "AI_NOT_CONFIGURED");
  }
  return undefined;
}

function buildHistory(
  summary: string | null,
  recent: Array<{
    id: number;
    role: "user" | "assistant" | "system";
    content: string;
    type: "text" | "image" | "voice";
  }>,
  excludedIds: Set<number>
): HistoryMessage[] {
  const history: HistoryMessage[] = [];

  if (summary) {
    history.push({
      role: "system",
      content: `Краткая память по чату:\n${summary}`
    });
  }

  for (const item of recent) {
    if (item.type === "image") {
      continue;
    }
    if (excludedIds.has(item.id)) {
      continue;
    }
    history.push({
      role: item.role,
      content: item.content
    });
  }

  return history;
}

function writeSse(res: { write: (chunk: string) => void }, payload: unknown): void {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function extensionForMimeType(mimeType: string): string {
  if (mimeType === "image/jpeg") {
    return "jpg";
  }
  if (mimeType === "image/png") {
    return "png";
  }
  if (mimeType === "image/webp") {
    return "webp";
  }
  if (mimeType === "image/gif") {
    return "gif";
  }
  return "jpg";
}

async function saveUploadedImage(buffer: Buffer, mimeType: string): Promise<string> {
  await mkdir("tmp", { recursive: true });
  const ext = extensionForMimeType(mimeType);
  const filename = `upload-${Date.now()}-${randomUUID()}.${ext}`;
  const fullPath = `tmp/${filename}`;
  await writeFile(fullPath, buffer);
  return `/tmp/${filename}`;
}

export const apiRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });

apiRouter.get(
  "/chat/health",
  asyncHandler(async (_req, res) => {
    const tariffPlan = resolveCurrentTariffPlan();
    const model = resolveGeminiModelForTariff(tariffPlan);
    res.json({
      ok: true,
      geminiConfigured: Boolean(appConfig.gemini.apiKey),
      timeoutMs: appConfig.gemini.timeoutMs,
      tariffPlan,
      model
    });
  })
);

apiRouter.post(
  "/chat",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }

    const parsedBody = bodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      throw new HttpError(400, "message is required");
    }

    const rawChatId = req.query.chatId;
    const chatId =
      typeof rawChatId === "string" && rawChatId.trim().length > 0 ? Number(rawChatId) : undefined;
    if (
      rawChatId !== undefined &&
      (chatId === undefined || Number.isNaN(chatId) || !Number.isInteger(chatId) || chatId <= 0)
    ) {
      throw new HttpError(400, "Invalid chatId");
    }

    await assertTrialActive(req.authUser.id);
    await assertMessageLimit(req.authUser.id);

    const message = parsedBody.data.message;
    const tariffPlan = resolveCurrentTariffPlan();
    const model = resolveGeminiModelForCurrentTariff();

    let answer = "";
    let userMessage:
      | {
          id: number;
          chat_id: number;
          role: "user" | "assistant" | "system";
          content: string;
          type: "text" | "image" | "voice";
          created_at: Date;
        }
      | undefined;

    try {
      if (chatId !== undefined) {
        await assertChatOwner(chatId, req.authUser.id);
        userMessage = await saveMessage(chatId, "user", message, "text");

        const summary = await getChatSummary(chatId);
        const recent = await getRecentMessages(chatId, 20);
        const excludedIds = new Set<number>([userMessage.id]);
        const history = buildHistory(summary, recent, excludedIds);

        answer = await askGemini(message, {
          history,
          model,
          timeoutMs: appConfig.gemini.timeoutMs
        });

        const assistantMessage = await saveMessage(chatId, "assistant", answer, "text");
        await refreshChatSummary(chatId);

        res.json({
          reply: answer,
          userMessage,
          assistantMessage,
          tariffPlan,
          model
        });
        return;
      }

      answer = await askGemini(message, {
        model,
        timeoutMs: appConfig.gemini.timeoutMs
      });

      res.json({
        reply: answer,
        tariffPlan,
        model
      });
    } catch (error) {
      const mapped = mapGeminiError(error);
      if (mapped) {
        throw mapped;
      }
      console.error("[API /api/chat] unexpected error", error);
      throw error;
    }
  })
);

apiRouter.post(
  "/chat/message",
  requireAuth,
  upload.single("image"),
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }

    const parsedBody = chatMessageBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      throw new HttpError(400, "chatId is required");
    }

    const messageText = (parsedBody.data.message ?? "").trim();
    const hasImage = Boolean(req.file);
    const hasText = messageText.length > 0;
    if (!hasImage && !hasText) {
      throw new HttpError(400, "message or image is required");
    }

    if (req.file && !req.file.mimetype.startsWith("image/")) {
      throw new HttpError(400, "Only image files are allowed");
    }

    if (req.file && req.file.size > 10 * 1024 * 1024) {
      throw new HttpError(400, "Image is too large");
    }

    const chatId = parsedBody.data.chatId;
    await assertTrialActive(req.authUser.id);
    await assertMessageLimit(req.authUser.id);
    await assertChatOwner(chatId, req.authUser.id);

    const tariffPlan = resolveCurrentTariffPlan();
    const model = resolveGeminiModelForCurrentTariff();

    const userMessages: Array<{
      id: number;
      chat_id: number;
      role: "user" | "assistant" | "system";
      content: string;
      type: "text" | "image" | "voice";
      created_at: Date;
    }> = [];
    const excludedIds = new Set<number>();

    if (req.file) {
      const imageUrl = await saveUploadedImage(req.file.buffer, req.file.mimetype);
      const userImageMessage = await saveMessage(chatId, "user", imageUrl, "image");
      userMessages.push(userImageMessage);
      excludedIds.add(userImageMessage.id);
    }

    if (hasText) {
      const userTextMessage = await saveMessage(chatId, "user", messageText, "text");
      userMessages.push(userTextMessage);
      excludedIds.add(userTextMessage.id);
    }

    const summary = await getChatSummary(chatId);
    const recent = await getRecentMessages(chatId, 20);
    const history = buildHistory(summary, recent, excludedIds);

    try {
      const prompt = hasText
        ? messageText
        : "Опиши изображение и помоги пользователю понять, что на нем важно.";

      const reply = req.file
        ? await askGeminiWithImage(
            prompt,
            {
              buffer: req.file.buffer,
              mimeType: req.file.mimetype
            },
            {
              history,
              model,
              timeoutMs: appConfig.gemini.timeoutMs
            }
          )
        : await askGemini(prompt, {
            history,
            model,
            timeoutMs: appConfig.gemini.timeoutMs
          });

      const assistantMessage = await saveMessage(chatId, "assistant", reply, "text");
      await refreshChatSummary(chatId);

      res.json({
        userMessages,
        assistantMessage,
        tariffPlan,
        model
      });
    } catch (error) {
      const mapped = mapGeminiError(error);
      if (mapped) {
        throw mapped;
      }
      console.error("[API /api/chat/message] unexpected error", error);
      throw error;
    }
  })
);

apiRouter.post(
  "/chat/stream",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }

    const parsedBody = bodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      throw new HttpError(400, "message is required");
    }

    const parsedQuery = streamQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      throw new HttpError(400, "chatId is required");
    }

    const chatId = parsedQuery.data.chatId;
    const regenerate = parsedQuery.data.regenerate === "1" || parsedQuery.data.regenerate === "true";
    const incomingMessage = parsedBody.data.message;

    await assertTrialActive(req.authUser.id);
    await assertMessageLimit(req.authUser.id);
    await assertChatOwner(chatId, req.authUser.id);

    const tariffPlan = resolveCurrentTariffPlan();
    const model = resolveGeminiModelForCurrentTariff();
    const excludedIds = new Set<number>();

    let userMessage:
      | {
          id: number;
          chat_id: number;
          role: "user" | "assistant" | "system";
          content: string;
          type: "text" | "image" | "voice";
          created_at: Date;
        }
      | null = null;

    let message = incomingMessage;

    if (regenerate) {
      await deleteLastAssistantTextMessage(chatId);
      const lastUserMessage = await getLastUserTextOrVoiceMessage(chatId);
      if (!lastUserMessage) {
        throw new HttpError(400, "Nothing to regenerate");
      }
      message = lastUserMessage.content;
      excludedIds.add(lastUserMessage.id);
    } else {
      userMessage = await saveMessage(chatId, "user", message, "text");
      excludedIds.add(userMessage.id);
    }

    const summary = await getChatSummary(chatId);
    const recent = await getRecentMessages(chatId, 20);
    const history = buildHistory(summary, recent, excludedIds);

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let clientClosed = false;
    let fullText = "";
    const streamAbortController = new AbortController();

    req.on("close", () => {
      clientClosed = true;
      streamAbortController.abort();
    });

    writeSse(res, {
      type: "start",
      tariffPlan,
      model,
      regenerate,
      userMessage
    });

    try {
      for await (const token of askGeminiStream(message, {
        history,
        model,
        timeoutMs: appConfig.gemini.timeoutMs,
        signal: streamAbortController.signal
      })) {
        if (clientClosed) {
          break;
        }
        fullText += token;
        writeSse(res, {
          type: "token",
          token,
          text: fullText
        });
      }

      const trimmed = fullText.trim();
      if (!trimmed) {
        if (!clientClosed) {
          writeSse(res, { type: "error", error: "EMPTY_RESPONSE" });
          res.end();
        }
        return;
      }

      const assistantMessage = await saveMessage(chatId, "assistant", trimmed, "text");
      await refreshChatSummary(chatId);

      if (!clientClosed) {
        writeSse(res, {
          type: "complete",
          assistantMessage,
          userMessage
        });
        res.end();
      }
    } catch (error) {
      if (streamAbortController.signal.aborted) {
        const partial = fullText.trim();
        if (partial) {
          try {
            await saveMessage(chatId, "assistant", partial, "text");
            await refreshChatSummary(chatId);
          } catch (saveError) {
            console.error("[API /api/chat/stream] failed to persist partial response", saveError);
          }
        }
        if (!clientClosed) {
          res.end();
        }
        return;
      }
      const mapped = mapGeminiError(error);
      if (!clientClosed) {
        if (mapped) {
          writeSse(res, { type: "error", error: mapped.code ?? mapped.message });
        } else {
          console.error("[API /api/chat/stream] unexpected error", error);
          writeSse(res, { type: "error", error: "STREAM_ERROR" });
        }
        res.end();
      }
    }
  })
);

apiRouter.post(
  "/image/analyze",
  requireAuth,
  upload.single("image"),
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }
    if (!req.file) {
      throw new HttpError(400, "image file is required");
    }

    const parsedBody = imageAnalyzeBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      throw new HttpError(400, "chatId is required");
    }

    if (!req.file.mimetype.startsWith("image/")) {
      throw new HttpError(400, "Only image files are allowed");
    }

    await assertTrialActive(req.authUser.id);
    await assertMessageLimit(req.authUser.id);
    await assertChatOwner(parsedBody.data.chatId, req.authUser.id);

    const imageUrl = await saveUploadedImage(req.file.buffer, req.file.mimetype);
    const userMessage = await saveMessage(parsedBody.data.chatId, "user", imageUrl, "image");
    const assistantReply = await analyzeImage(req.file.buffer, req.file.mimetype, parsedBody.data.prompt);
    const assistantMessage = await saveMessage(parsedBody.data.chatId, "assistant", assistantReply, "text");
    await refreshChatSummary(parsedBody.data.chatId);

    res.json({
      userMessage,
      assistantMessage
    });
  })
);

apiRouter.post(
  "/voice",
  requireAuth,
  upload.single("audio"),
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }
    if (!req.file) {
      throw new HttpError(400, "audio file is required");
    }

    await assertTrialActive(req.authUser.id);

    let tempFilePath = "";
    try {
      tempFilePath = await writeTempAudioFile(req.file.buffer, req.file.originalname);
      const text = await transcribeWithOpenAI(tempFilePath);

      const bodyDuration = Number(req.body.duration);
      const duration = Number.isFinite(bodyDuration) && bodyDuration > 0 ? bodyDuration : 0;

      res.json({
        text,
        duration
      });
    } catch (error) {
      console.error("OpenAI STT error", error);
      throw new HttpError(500, "stt_failed", "stt_failed");
    } finally {
      if (tempFilePath) {
        await removeTempAudioFile(tempFilePath);
      }
    }
  })
);

apiRouter.post(
  "/tts",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }

    await assertTrialActive(req.authUser.id);

    const parsed = ttsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, "text is required");
    }

    try {
      const filePath = await synthesizeSpeech(parsed.data.text);
      res.sendFile(filePath, (error) => {
        if (error) {
          console.error("OpenAI TTS sendFile error", error);
        }
      });
    } catch (error) {
      console.error("OpenAI TTS error", error);
      throw new HttpError(500, "tts_failed", "tts_failed");
    }
  })
);

apiRouter.post(
  "/voice-chat",
  requireAuth,
  upload.single("audio"),
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }
    if (!req.file) {
      throw new HttpError(400, "audio file is required");
    }

    const parsedBody = voiceChatBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      throw new HttpError(400, "Invalid body");
    }

    await assertTrialActive(req.authUser.id);
    await assertMessageLimit(req.authUser.id);

    const chatId = parsedBody.data.chatId;
    if (chatId !== undefined) {
      await assertChatOwner(chatId, req.authUser.id);
    }

    let tempFilePath = "";
    try {
      tempFilePath = await writeTempAudioFile(req.file.buffer, req.file.originalname);
      const text = (await transcribeWithOpenAI(tempFilePath)).trim();
      if (!text) {
        throw new HttpError(400, "Empty transcription");
      }

      const tariffPlan = resolveCurrentTariffPlan();
      const model = resolveGeminiModelForCurrentTariff();
      let history: HistoryMessage[] = [];

      if (chatId !== undefined) {
        const userVoiceMessage = await saveMessage(chatId, "user", text, "voice");
        const summary = await getChatSummary(chatId);
        const recent = await getRecentMessages(chatId, 20);
        history = buildHistory(summary, recent, new Set([userVoiceMessage.id]));
      }

      const reply = await askGemini(text, {
        history,
        model,
        timeoutMs: appConfig.gemini.timeoutMs
      });

      if (chatId !== undefined) {
        await saveMessage(chatId, "assistant", reply, "text");
        await refreshChatSummary(chatId);
      }

      const ttsFilePath = await synthesizeSpeech(reply);
      const voiceUrl = `/tmp/${basename(ttsFilePath)}`;

      res.json({
        text,
        reply,
        voiceUrl,
        tariffPlan,
        model
      });
    } catch (error) {
      if (error instanceof HttpError) {
        throw error;
      }
      const mapped = mapGeminiError(error);
      if (mapped) {
        throw mapped;
      }
      console.error("voice-chat pipeline failed", error);
      throw new HttpError(500, "voice_chat_failed", "voice_chat_failed");
    } finally {
      if (tempFilePath) {
        await removeTempAudioFile(tempFilePath);
      }
    }
  })
);



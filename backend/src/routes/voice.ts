import multer from "multer";
import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { generateChatReply, transcribeAudio } from "../services/ai.js";
import {
  assertChatOwner,
  getChatSummary,
  getRecentMessages,
  refreshChatSummary,
  saveMessage
} from "../services/chat.js";
import { assertMessageLimit, assertTrialActive } from "../services/trial.js";
import { asyncHandler, HttpError } from "../utils.js";

const upload = multer({ storage: multer.memoryStorage() });

export const voiceRouter = Router();

voiceRouter.post(
  "/send",
  requireAuth,
  upload.single("audio"),
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }

    const chatId = Number(req.body.chatId);
    if (!req.file || Number.isNaN(chatId)) {
      throw new HttpError(400, "audio file and chatId are required");
    }

    await assertTrialActive(req.authUser.id);
    await assertChatOwner(chatId, req.authUser.id);
    await assertMessageLimit(req.authUser.id);

    const transcript = await transcribeAudio(
      req.file.buffer,
      req.file.originalname || "voice.ogg",
      req.file.mimetype || "audio/ogg"
    );

    const userVoiceMessage = await saveMessage(chatId, "user", transcript, "voice");
    const summary = await getChatSummary(chatId);
    const recent = await getRecentMessages(chatId, 20);

    const aiMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [];
    if (summary) {
      aiMessages.push({
        role: "system",
        content: `Краткая память по чату:\n${summary}`
      });
    }
    for (const item of recent) {
      if (item.type === "image") {
        continue;
      }
      aiMessages.push({
        role: item.role === "system" ? "system" : item.role,
        content: item.content
      });
    }

    const answer = await generateChatReply(req.authUser.model_selected, aiMessages);
    const assistantMessage = await saveMessage(chatId, "assistant", answer, "text");
    await refreshChatSummary(chatId);

    res.json({
      transcript,
      userMessage: userVoiceMessage,
      assistantMessage
    });
  })
);







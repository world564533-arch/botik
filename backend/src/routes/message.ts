import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { generateChatReply, generateImage } from "../services/ai.js";
import {
  assertChatOwner,
  getChatSummary,
  getRecentMessages,
  refreshChatSummary,
  saveMessage
} from "../services/chat.js";
import { assertImageLimit, assertMessageLimit, assertTrialActive } from "../services/trial.js";
import { asyncHandler, HttpError } from "../utils.js";

export const messageRouter = Router();

messageRouter.post(
  "/send",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }

    const schema = z.object({
      chatId: z.number(),
      text: z.string().min(1)
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, "chatId and text are required");
    }

    const { chatId, text } = parsed.data;
    await assertTrialActive(req.authUser.id);
    await assertChatOwner(chatId, req.authUser.id);
    await assertMessageLimit(req.authUser.id);

    const userMessage = await saveMessage(chatId, "user", text, "text");
    const imagePrompt = text.startsWith("/img ") ? text.slice(5).trim() : "";

    if (imagePrompt) {
      await assertImageLimit(req.authUser.id);
      const imageUrl = await generateImage(imagePrompt);
      const assistantImage = await saveMessage(chatId, "assistant", imageUrl, "image");
      await refreshChatSummary(chatId);
      res.json({
        userMessage,
        assistantMessage: assistantImage
      });
      return;
    }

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
      userMessage,
      assistantMessage
    });
  })
);







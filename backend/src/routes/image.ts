import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { generateImage } from "../services/ai.js";
import { assertChatOwner, refreshChatSummary, saveMessage } from "../services/chat.js";
import { assertImageLimit, assertTrialActive } from "../services/trial.js";
import { asyncHandler, HttpError } from "../utils.js";

export const imageRouter = Router();

imageRouter.post(
  "/generate",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }

    const schema = z.object({
      chatId: z.number(),
      prompt: z.string().min(1)
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, "chatId and prompt are required");
    }

    const { chatId, prompt } = parsed.data;
    await assertTrialActive(req.authUser.id);
    await assertChatOwner(chatId, req.authUser.id);
    await assertImageLimit(req.authUser.id);

    await saveMessage(chatId, "user", `/img ${prompt}`, "text");
    const imageUrl = await generateImage(prompt);
    const assistantMessage = await saveMessage(chatId, "assistant", imageUrl, "image");
    await refreshChatSummary(chatId);

    res.json({ message: assistantMessage });
  })
);







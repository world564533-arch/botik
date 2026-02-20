import { Router } from "express";
import { z } from "zod";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { assertTrialActive } from "../services/trial.js";
import { asyncHandler, HttpError } from "../utils.js";

export const chatsRouter = Router();

chatsRouter.get(
  "/chats",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }
    await assertTrialActive(req.authUser.id);

    const result = await query<{
      id: number;
      created_at: Date;
      last_message: string | null;
      last_message_type: string | null;
      last_message_at: Date | null;
    }>(
      `
        SELECT
          c.id,
          c.created_at,
          m.content AS last_message,
          m.type AS last_message_type,
          m.created_at AS last_message_at
        FROM chats c
        LEFT JOIN LATERAL (
          SELECT content, type, created_at
          FROM messages
          WHERE chat_id = c.id
          ORDER BY created_at DESC
          LIMIT 1
        ) m ON TRUE
        WHERE c.user_id = $1
        ORDER BY COALESCE(m.created_at, c.created_at) DESC
      `,
      [req.authUser.id]
    );

    res.json({ chats: result.rows });
  })
);

chatsRouter.post(
  "/chat/create",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }
    await assertTrialActive(req.authUser.id);

    const result = await query<{ id: number; created_at: Date }>(
      `
        INSERT INTO chats (user_id)
        VALUES ($1)
        RETURNING id, created_at
      `,
      [req.authUser.id]
    );

    res.status(201).json({ chat: result.rows[0] });
  })
);

chatsRouter.delete(
  "/chat/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }
    await assertTrialActive(req.authUser.id);

    const chatId = Number(req.params.id);
    if (Number.isNaN(chatId)) {
      throw new HttpError(400, "Invalid chat id");
    }

    const result = await query(
      "DELETE FROM chats WHERE id = $1 AND user_id = $2 RETURNING id",
      [chatId, req.authUser.id]
    );
    if (result.rowCount === 0) {
      throw new HttpError(404, "Chat not found");
    }

    res.json({ ok: true });
  })
);

chatsRouter.get(
  "/chat/:id/messages",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }
    await assertTrialActive(req.authUser.id);

    const chatId = Number(req.params.id);
    if (Number.isNaN(chatId)) {
      throw new HttpError(400, "Invalid chat id");
    }

    const ownership = await query<{ id: number }>(
      "SELECT id FROM chats WHERE id = $1 AND user_id = $2",
      [chatId, req.authUser.id]
    );
    if (ownership.rowCount === 0) {
      throw new HttpError(404, "Chat not found");
    }

    const messages = await query<{
      id: number;
      role: "user" | "assistant" | "system";
      content: string;
      type: "text" | "image" | "voice";
      created_at: Date;
    }>(
      `
        SELECT id, role, content, type, created_at
        FROM messages
        WHERE chat_id = $1
        ORDER BY created_at ASC
      `,
      [chatId]
    );

    res.json({ messages: messages.rows });
  })
);







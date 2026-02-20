import { query } from "../db.js";
import { HttpError } from "../utils.js";

export type DbMessage = {
  id: number;
  chat_id: number;
  role: "user" | "assistant" | "system";
  content: string;
  type: "text" | "image" | "voice";
  created_at: Date;
};

export async function assertChatOwner(chatId: number, userId: number): Promise<void> {
  const result = await query("SELECT id FROM chats WHERE id = $1 AND user_id = $2",
    [chatId, userId]
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "Chat not found");
  }
}

export async function saveMessage(
  chatId: number,
  role: "user" | "assistant" | "system",
  content: string,
  type: "text" | "image" | "voice"
): Promise<DbMessage> {
  const result = await query(
    `
      INSERT INTO messages (chat_id, role, content, type)
      VALUES ($1, $2, $3, $4)
      RETURNING id, chat_id, role, content, type, created_at
    `,
    [chatId, role, content, type]
  );
  return result.rows[0];
}

export async function getRecentMessages(chatId: number, limit = 20): Promise<DbMessage[]> {
  const result = await query(
    `
      SELECT id, chat_id, role, content, type, created_at
      FROM messages
      WHERE chat_id = $1
      ORDER BY created_at DESC
      LIMIT $2
    `,
    [chatId, limit]
  );
  return [...result.rows].reverse();
}

export async function getLastUserTextOrVoiceMessage(chatId: number): Promise<DbMessage | null> {
  const result = await query<DbMessage>(
    `
      SELECT id, chat_id, role, content, type, created_at
      FROM messages
      WHERE chat_id = $1 AND role = 'user' AND type IN ('text', 'voice')
      ORDER BY created_at DESC
      LIMIT 1
    `,
    [chatId]
  );
  return result.rows[0] ?? null;
}

export async function deleteLastAssistantTextMessage(chatId: number): Promise<DbMessage | null> {
  const result = await query<DbMessage>(
    `
      DELETE FROM messages
      WHERE id = (
        SELECT id
        FROM messages
        WHERE chat_id = $1 AND role = 'assistant' AND type = 'text'
        ORDER BY created_at DESC
        LIMIT 1
      )
      RETURNING id, chat_id, role, content, type, created_at
    `,
    [chatId]
  );
  return result.rows[0] ?? null;
}

export async function getChatSummary(chatId: number): Promise<string | null> {
  const result = await query(
    "SELECT summary_text FROM chat_memory WHERE chat_id = $1",
    [chatId]
  );
  return result.rows[0]?.summary_text ?? null;
}

export async function refreshChatSummary(chatId: number): Promise<void> {
  const result = await query(
    `
      SELECT role, content
      FROM messages
      WHERE chat_id = $1 AND type IN ('text', 'voice')
      ORDER BY created_at DESC
      LIMIT 20
    `,
    [chatId]
  );

  if (result.rowCount === 0) {
    return;
  }

  const summary = result.rows
    .reverse()
    .map((row) => `${row.role}: ${row.content}`)
    .join("\n")
    .slice(0, 1500);

  await query(
    `
      INSERT INTO chat_memory (chat_id, summary_text, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (chat_id)
      DO UPDATE SET summary_text = EXCLUDED.summary_text, updated_at = NOW()
    `,
    [chatId, summary]
  );
}







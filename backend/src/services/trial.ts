import { appConfig } from "../config.js";
import { query } from "../db.js";
import { HttpError } from "../utils.js";

type UsageStats = {
  messagesUsed: number;
  imagesUsed: number;
};

export function isTrialExpired(expiresAt: Date): boolean {
  return new Date().getTime() > new Date(expiresAt).getTime();
}

export async function getUsageStats(userId: number): Promise<UsageStats> {
  const result = await query<{
    messages_used: string;
    images_used: string;
  }>(
    `
      SELECT
        COUNT(*) FILTER (WHERE m.role = 'user' AND m.type IN ('text', 'voice'))::text AS messages_used,
        COUNT(*) FILTER (WHERE m.role = 'assistant' AND m.type = 'image')::text AS images_used
      FROM messages m
      JOIN chats c ON c.id = m.chat_id
      WHERE c.user_id = $1
    `,
    [userId]
  );

  return {
    messagesUsed: Number(result.rows[0]?.messages_used ?? "0"),
    imagesUsed: Number(result.rows[0]?.images_used ?? "0")
  };
}

export async function assertTrialActive(userId: number): Promise<void> {
  const result = await query<{ trial_expires_at: Date }>(
    "SELECT trial_expires_at FROM users WHERE id = $1",
    [userId]
  );
  const user = result.rows[0];
  if (!user) {
    throw new HttpError(401, "Unauthorized");
  }
  if (isTrialExpired(user.trial_expires_at)) {
    throw new HttpError(403, "TRIAL_EXPIRED", "TRIAL_EXPIRED");
  }
}

export async function assertMessageLimit(userId: number): Promise<void> {
  const stats = await getUsageStats(userId);
  if (stats.messagesUsed >= appConfig.trialMessageLimit) {
    throw new HttpError(403, "TRIAL_EXPIRED", "TRIAL_EXPIRED");
  }
}

export async function assertImageLimit(userId: number): Promise<void> {
  const stats = await getUsageStats(userId);
  if (stats.imagesUsed >= appConfig.trialImageLimit) {
    throw new HttpError(403, "TRIAL_EXPIRED", "TRIAL_EXPIRED");
  }
}







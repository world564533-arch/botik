import { Request, Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { appConfig } from "../config.js";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { resolveCurrentTariffPlan, resolveGeminiModelForTariff } from "../services/tariff.js";
import { verifyTelegramInitData } from "../services/telegram.js";
import { asyncHandler, HttpError } from "../utils.js";

type UserRow = {
  id: number;
  telegram_id: string;
  model_selected: string;
  trial_started_at: Date;
  trial_expires_at: Date;
  created_at: Date;
};

function toPublicUser(user: UserRow) {
  return {
    id: user.id,
    telegramId: user.telegram_id,
    modelSelected: user.model_selected,
    trialStartedAt: user.trial_started_at,
    trialExpiresAt: user.trial_expires_at,
    createdAt: user.created_at
  };
}

export const authRouter = Router();

const authTelegramSchema = z.object({
  initData: z.string().min(1),
  model: z.union([z.literal("flash"), z.literal("gemini-2.5-flash")]).optional()
});

function getAuthTelegramPayload(req: Request) {
  // Support both POST body and legacy GET query to avoid breaking old clients.
  const source = req.method === "GET" ? req.query : req.body;
  return authTelegramSchema.safeParse(source);
}

const authTelegramHandler = asyncHandler(async (req, res) => {
  const parsed = getAuthTelegramPayload(req);
  if (!parsed.success) {
    throw new HttpError(400, "initData is required");
  }

  const { initData } = parsed.data;
  const tariffPlan = resolveCurrentTariffPlan();
  const selectedModel = resolveGeminiModelForTariff(tariffPlan);
  const tgUser = verifyTelegramInitData(initData, appConfig.telegramBotToken);
  const telegramId = String(tgUser.id);

  console.info(`Auth telegram user: ID ${telegramId}`);

  const existing = await query<UserRow>("SELECT * FROM users WHERE telegram_id = $1", [telegramId]);
  let user: UserRow;

  if (existing.rowCount === 0) {
    const inserted = await query<UserRow>(
      `
        INSERT INTO users (telegram_id, model_selected, trial_started_at, trial_expires_at)
        VALUES ($1, $2, NOW(), NOW() + ($3 || ' hours')::interval)
        RETURNING *
      `,
      [telegramId, selectedModel, String(appConfig.trialDurationHours)]
    );
    user = inserted.rows[0];
  } else {
    user = existing.rows[0];
    const hasInvalidTrialWindow =
      new Date(user.trial_expires_at).getTime() <= new Date(user.trial_started_at).getTime();

    if (user.model_selected !== selectedModel || hasInvalidTrialWindow) {
      const updated = await query<UserRow>(
        `
          UPDATE users
          SET model_selected = $1,
              trial_started_at = CASE WHEN $3::boolean THEN NOW() ELSE trial_started_at END,
              trial_expires_at = CASE WHEN $3::boolean THEN NOW() + ($4 || ' hours')::interval ELSE trial_expires_at END
          WHERE id = $2
          RETURNING *
        `,
        [selectedModel, user.id, hasInvalidTrialWindow, String(appConfig.trialDurationHours)]
      );
      user = updated.rows[0];
    }
  }

  const token = jwt.sign(
    {
      userId: user.id,
      telegramId: user.telegram_id
    },
    appConfig.jwtSecret,
    { expiresIn: "7d" }
  );

  res.json({
    token,
    user: toPublicUser(user)
  });
});

authRouter.get("/telegram", authTelegramHandler);
authRouter.post("/telegram", authTelegramHandler);

authRouter.post(
  "/model",
  requireAuth,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      model: z.union([z.literal("flash"), z.literal("gemini-2.5-flash")])
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !req.authUser) {
      throw new HttpError(400, "model is required");
    }

    const selectedModel = resolveGeminiModelForTariff(resolveCurrentTariffPlan());

    const result = await query<UserRow>(
      "UPDATE users SET model_selected = $1 WHERE id = $2 RETURNING *",
      [selectedModel, req.authUser.id]
    );

    res.json({ user: toPublicUser(result.rows[0]) });
  })
);







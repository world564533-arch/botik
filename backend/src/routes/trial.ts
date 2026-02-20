import { Router } from "express";
import { appConfig } from "../config.js";
import { requireAuth } from "../middleware/auth.js";
import { getUsageStats, isTrialExpired } from "../services/trial.js";
import { asyncHandler, HttpError } from "../utils.js";

export const trialRouter = Router();

trialRouter.get(
  "/status",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.authUser) {
      throw new HttpError(401, "Unauthorized");
    }

    const now = Date.now();
    const expiresAt = new Date(req.authUser.trial_expires_at).getTime();
    const active = !isTrialExpired(req.authUser.trial_expires_at);
    const usage = await getUsageStats(req.authUser.id);

    res.json({
      active,
      trialExpiresAt: req.authUser.trial_expires_at,
      timeLeftSeconds: Math.max(0, Math.floor((expiresAt - now) / 1000)),
      modelSelected: req.authUser.model_selected,
      usage,
      limits: {
        messages: appConfig.trialMessageLimit,
        images: appConfig.trialImageLimit
      }
    });
  })
);







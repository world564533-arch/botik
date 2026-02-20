import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { appConfig } from "../config.js";
import { query } from "../db.js";
import { HttpError } from "../utils.js";

type TokenPayload = {
  userId: number;
  telegramId: string;
};

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) {
    next(new HttpError(401, "Unauthorized"));
    return;
  }

  const token = auth.slice(7);
  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, appConfig.jwtSecret) as TokenPayload;
  } catch {
    next(new HttpError(401, "Unauthorized"));
    return;
  }

  const result = await query<{
    id: number;
    telegram_id: string;
    model_selected: string;
    trial_started_at: Date;
    trial_expires_at: Date;
    created_at: Date;
  }>("SELECT * FROM users WHERE id = $1", [payload.userId]);

  if (result.rowCount === 0) {
    next(new HttpError(401, "Unauthorized"));
    return;
  }

  req.authUser = result.rows[0];
  next();
}







export {};

declare global {
  namespace Express {
    interface Request {
      authUser?: {
        id: number;
        telegram_id: string;
        model_selected: string;
        trial_started_at: Date;
        trial_expires_at: Date;
        created_at: Date;
      };
    }
  }
}







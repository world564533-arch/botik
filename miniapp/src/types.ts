export type User = {
  id: number;
  telegramId: string;
  modelSelected: string;
  trialStartedAt: string;
  trialExpiresAt: string;
  createdAt: string;
};

export type Chat = {
  id: number;
  created_at: string;
  last_message: string | null;
  last_message_type: "text" | "image" | "voice" | null;
  last_message_at: string | null;
};

export type Message = {
  id: number;
  role: "user" | "assistant" | "system";
  content: string;
  type: "text" | "image" | "voice";
  created_at: string;
};

export type TrialStatus = {
  timeLeft?: number;
  active: boolean;
  trialExpiresAt: string;
  timeLeftSeconds: number;
  modelSelected: string;
  usage: {
    messagesUsed: number;
    imagesUsed: number;
  };
  limits: {
    messages: number;
    images: number;
  };
};







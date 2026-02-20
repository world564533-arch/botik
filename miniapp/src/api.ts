import { Chat, Message, TrialStatus, User } from "./types";

const ENV_API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
const API_URL = (ENV_API_URL && ENV_API_URL.length > 0 ? ENV_API_URL : window.location.origin).replace(/\/$/, "");
const API_TIMEOUT_MS = 15000;

type ApiOptions = {
  method?: string;
  body?: unknown;
  token?: string;
  isFormData?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type ChatStreamEvent =
  | {
      type: "start";
      userMessage?: Message | null;
      regenerate?: boolean;
      tariffPlan?: string;
      model?: string;
    }
  | {
      type: "token";
      token: string;
      text: string;
    }
  | {
      type: "complete";
      userMessage?: Message | null;
      assistantMessage: Message;
    }
  | {
      type: "error";
      error: string;
    };

async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (!options.isFormData) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const timeoutController = new AbortController();
  const timeoutMs = options.timeoutMs ?? API_TIMEOUT_MS;
  const timeoutId = window.setTimeout(() => {
    timeoutController.abort();
  }, timeoutMs);

  let abortListener: (() => void) | null = null;
  if (options.signal) {
    abortListener = () => timeoutController.abort();
    options.signal.addEventListener("abort", abortListener, { once: true });
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body:
        options.body === undefined
          ? undefined
          : options.isFormData
            ? (options.body as FormData)
            : JSON.stringify(options.body),
      signal: timeoutController.signal
    });
  } catch (error) {
    if ((error as DOMException)?.name === "AbortError") {
      throw new Error("Network timeout. Попробуй снова.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
    if (options.signal && abortListener) {
      options.signal.removeEventListener("abort", abortListener);
    }
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Keep client-side diagnostics concise but useful for Telegram WebView debugging.
    console.error(`[API] ${options.method ?? "GET"} ${path} failed`, data);
    const error = new Error(data.error ?? "Request failed") as Error & {
      status?: number;
      payload?: unknown;
    };
    error.status = response.status;
    error.payload = data;
    throw error;
  }
  return data as T;
}

export async function authTelegram(initData: string, model?: string) {
  try {
    console.info("[API] POST /auth/telegram");
    return await api<{ token: string; user: User }>("/auth/telegram", {
      method: "POST",
      body: {
        initData,
        model
      }
    });
  } catch (error) {
    // Backward-compatible fallback for older backend versions.
    const params = new URLSearchParams({ initData });
    if (model) {
      params.set("model", model);
    }
    console.warn("[API] /auth/telegram POST failed, fallback to GET");
    return api<{ token: string; user: User }>(`/auth/telegram?${params.toString()}`);
  }
}

export async function updateModel(token: string, model: string) {
  return api<{ user: User }>("/auth/model", {
    method: "POST",
    token,
    body: { model }
  });
}

export async function getTrialStatus(token: string) {
  return api<TrialStatus>("/trial/status", { token });
}

export async function getChats(token: string) {
  return api<{ chats: Chat[] }>("/chats", { token });
}

export async function createChat(token: string) {
  return api<{ chat: { id: number; created_at: string } }>("/chat/create", {
    method: "POST",
    token
  });
}

export async function deleteChat(token: string, chatId: number) {
  return api<{ ok: true }>(`/chat/${chatId}`, {
    method: "DELETE",
    token
  });
}

export async function getMessages(token: string, chatId: number) {
  return api<{ messages: Message[] }>(`/chat/${chatId}/messages`, { token });
}

export async function sendMessage(
  token: string,
  chatId: number,
  text: string
): Promise<{ userMessage: Message; assistantMessage: Message }> {
  return api<{ userMessage?: Message; assistantMessage?: Message; reply: string }>(
    `/api/chat?chatId=${chatId}`,
    {
    method: "POST",
    token,
    body: { message: text }
  }
  ).then((result) => {
    if (result.userMessage && result.assistantMessage) {
      return {
        userMessage: result.userMessage,
        assistantMessage: result.assistantMessage
      };
    }

    const now = new Date().toISOString();
    const fallbackUserMessage: Message = {
      id: Date.now(),
      role: "user",
      content: text,
      type: "text",
      created_at: now
    };
    const fallbackAssistantMessage: Message = {
      id: Date.now() + 1,
      role: "assistant",
      content: result.reply,
      type: "text",
      created_at: now
    };

    return {
      userMessage: fallbackUserMessage,
      assistantMessage: fallbackAssistantMessage
    };
  });
}

export async function streamChatMessage(
  token: string,
  chatId: number,
  text: string,
  options: {
    regenerate?: boolean;
    signal: AbortSignal;
    onEvent: (event: ChatStreamEvent) => void;
  }
) {
  const params = new URLSearchParams({ chatId: String(chatId) });
  if (options.regenerate) {
    params.set("regenerate", "1");
  }

  const response = await fetch(`${API_URL}/api/chat/stream?${params.toString()}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ message: text }),
    signal: options.signal
  });

  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error ?? "Stream request failed");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      const dataLine = frame
        .split("\n")
        .find((line) => line.startsWith("data:"));
      if (!dataLine) {
        continue;
      }
      const payload = dataLine.slice(5).trim();
      if (!payload) {
        continue;
      }
      const parsed = JSON.parse(payload) as ChatStreamEvent;
      options.onEvent(parsed);
    }
  }
}

export async function generateImage(token: string, chatId: number, prompt: string) {
  return api<{ message: Message }>("/image/generate", {
    method: "POST",
    token,
    body: { chatId, prompt }
  });
}

export async function sendVoice(token: string, chatId: number, file: Blob) {
  const formData = new FormData();
  formData.set("chatId", String(chatId));
  formData.set("audio", file, "voice.webm");

  return api<{ transcript: string; userMessage: Message; assistantMessage: Message }>("/voice/send", {
    method: "POST",
    token,
    body: formData,
    isFormData: true
  });
}

export async function transcribeVoice(token: string, file: Blob, duration?: number) {
  const formData = new FormData();
  formData.set("audio", file, "voice.webm");
  if (typeof duration === "number" && Number.isFinite(duration) && duration > 0) {
    formData.set("duration", String(duration));
  }

  return api<{ text: string; duration: number }>(
    "/api/voice",
    {
      method: "POST",
      token,
      body: formData,
      isFormData: true
    }
  );
}

export async function sendChatMessageMultipart(
  token: string,
  chatId: number,
  message: string,
  image?: File
) {
  const text = message.trim();
  const formData = new FormData();
  formData.set("chatId", String(chatId));
  if (text) {
    formData.set("message", text);
  }
  if (image) {
    formData.set("image", image, image.name || "image.jpg");
  }

  return api<{ userMessages: Message[]; assistantMessage: Message }>("/api/chat/message", {
    method: "POST",
    token,
    body: formData,
    isFormData: true
  });
}







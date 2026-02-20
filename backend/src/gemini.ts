import { GoogleGenerativeAI } from "@google/generative-ai";
import { appConfig } from "./config.js";

type GeminiHistoryMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type AskGeminiContext = {
  history?: GeminiHistoryMessage[];
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export class GeminiConfigError extends Error {}

export class GeminiTimeoutError extends Error {}

const geminiClient = appConfig.gemini.apiKey ? new GoogleGenerativeAI(appConfig.gemini.apiKey) : null;

function buildPrompt(message: string, history: GeminiHistoryMessage[]): string {
  if (history.length === 0) {
    return message;
  }

  const contextText = history
    .map((item) => `${item.role.toUpperCase()}: ${item.content}`)
    .join("\n");

  return `Context:\n${contextText}\n\nUSER: ${message}`;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new GeminiTimeoutError("Gemini request timed out"));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error: unknown) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

export async function askGemini(message: string, context: AskGeminiContext = {}): Promise<string> {
  if (!geminiClient) {
    throw new GeminiConfigError("GEMINI_API_KEY is missing");
  }

  const modelName = context.model ?? "gemini-2.5-flash";
  const timeoutMs = context.timeoutMs ?? appConfig.gemini.timeoutMs;
  const history = context.history ?? [];
  const signal = context.signal;

  const model = geminiClient.getGenerativeModel({ model: modelName });
  const prompt = buildPrompt(message, history);

  const result = await withTimeout(model.generateContent(prompt, { signal }), timeoutMs);
  const text = result.response.text().trim();
  if (!text) {
    throw new Error("Empty Gemini response");
  }

  return text;
}

export async function askGeminiWithImage(
  message: string,
  image: { buffer: Buffer; mimeType: string },
  context: AskGeminiContext = {}
): Promise<string> {
  if (!geminiClient) {
    throw new GeminiConfigError("GEMINI_API_KEY is missing");
  }

  const modelName = context.model ?? "gemini-2.5-flash";
  const timeoutMs = context.timeoutMs ?? appConfig.gemini.timeoutMs;
  const history = context.history ?? [];
  const signal = context.signal;

  const model = geminiClient.getGenerativeModel({ model: modelName });
  const prompt = buildPrompt(message, history);
  const imageBase64 = image.buffer.toString("base64");

  const result = (await withTimeout(
    (model as any).generateContent(
      [
        { text: prompt },
        {
          inlineData: {
            mimeType: image.mimeType,
            data: imageBase64
          }
        }
      ],
      { signal }
    ),
    timeoutMs
  )) as any;
  const text = result?.response?.text?.()?.trim?.() ?? "";
  if (!text) {
    throw new Error("Empty Gemini response");
  }

  return text;
}

export async function* askGeminiStream(
  message: string,
  context: AskGeminiContext = {}
): AsyncGenerator<string> {
  if (!geminiClient) {
    throw new GeminiConfigError("GEMINI_API_KEY is missing");
  }

  const modelName = context.model ?? "gemini-2.5-flash";
  const timeoutMs = context.timeoutMs ?? appConfig.gemini.timeoutMs;
  const history = context.history ?? [];
  const signal = context.signal;

  const model = geminiClient.getGenerativeModel({ model: modelName });
  const prompt = buildPrompt(message, history);
  const streamResult = await withTimeout(model.generateContentStream(prompt, { signal }), timeoutMs);

  for await (const chunk of streamResult.stream) {
    const token = chunk.text();
    if (!token) {
      continue;
    }
    yield token;
  }
}



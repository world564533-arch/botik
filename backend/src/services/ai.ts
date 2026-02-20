import OpenAI, { toFile } from "openai";
import { appConfig } from "../config.js";

type ChatMessage = {
  role: "user" | "assistant" | "system";
  content: string;
};

const client = appConfig.openai.apiKey
  ? new OpenAI({
      apiKey: appConfig.openai.apiKey,
      baseURL: appConfig.openai.baseUrl
    })
  : null;

export async function generateChatReply(model: string, messages: ChatMessage[]): Promise<string> {
  if (!client) {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    return `MVP-ответ (заглушка): ${lastUser?.content ?? "Привет!"}`;
  }

  const completion = await client.chat.completions.create({
    model: model || appConfig.openai.textModel,
    messages
  });

  return completion.choices[0]?.message?.content?.trim() || "Пустой ответ модели";
}

export async function generateImage(prompt: string): Promise<string> {
  if (!client) {
    return `https://placehold.co/1024x1024/111827/ffffff?text=${encodeURIComponent(prompt.slice(0, 40))}`;
  }

  const result = await client.images.generate({
    model: appConfig.openai.imageModel,
    prompt,
    size: "1024x1024"
  });

  const first = result.data?.[0];
  if (first?.url) {
    return first.url;
  }
  if (first?.b64_json) {
    return `data:image/png;base64,${first.b64_json}`;
  }
  throw new Error("Image generation failed");
}

export async function transcribeAudio(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<string> {
  if (!client) {
    return "Голосовое сообщение (заглушка распознавания)";
  }

  const file = await toFile(buffer, filename, { type: mimeType });
  const transcript = await client.audio.transcriptions.create({
    file,
    model: appConfig.openai.sttModel
  });
  return transcript.text.trim();
}

export async function analyzeImage(
  buffer: Buffer,
  mimeType: string,
  prompt = "Опиши изображение кратко и по делу."
): Promise<string> {
  if (!client) {
    return "Изображение получено. Анализ недоступен в demo-режиме.";
  }

  const imageDataUrl = `data:${mimeType};base64,${buffer.toString("base64")}`;
  const completion = await client.chat.completions.create({
    model: appConfig.openai.textModel,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: prompt },
          {
            type: "image_url",
            image_url: {
              url: imageDataUrl
            }
          }
        ]
      }
    ]
  });

  return completion.choices[0]?.message?.content?.trim() || "Не удалось распознать изображение.";
}







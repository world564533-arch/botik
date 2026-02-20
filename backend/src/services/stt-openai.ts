import fs from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import OpenAI from "openai";
import { appConfig } from "../config.js";

const openai = new OpenAI({
  apiKey: appConfig.openai.apiKey,
  baseURL: appConfig.openai.baseUrl
});

function assertOpenAiApiKey(): void {
  if (!appConfig.openai.apiKey) {
    throw new Error("OPENAI_API_KEY is missing");
  }
}

export async function writeTempAudioFile(buffer: Buffer, originalName = "voice.webm"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "botik-stt-"));
  const ext = extname(originalName).replace(/[^a-zA-Z0-9.]/g, "") || ".webm";
  const filePath = join(dir, `upload${ext}`);
  await writeFile(filePath, buffer);
  return filePath;
}

export async function removeTempAudioFile(filePath: string): Promise<void> {
  const dir = dirname(filePath);
  if (!dir) {
    return;
  }
  await rm(dir, { recursive: true, force: true });
}

export async function transcribeWithOpenAI(filePath: string): Promise<string> {
  assertOpenAiApiKey();
  const startedAt = Date.now();

  const response = await openai.audio.transcriptions.create({
    file: fs.createReadStream(filePath),
    model: "gpt-4o-transcribe"
  });

  const elapsed = Date.now() - startedAt;
  const text = response.text?.trim() ?? "";
  console.info(`[OpenAI STT] done in ${elapsed}ms`);

  return text;
}



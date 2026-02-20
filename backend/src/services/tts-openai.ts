import { mkdir, writeFile, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import OpenAI from "openai";
import { appConfig } from "../config.js";

const TMP_DIR = join(process.cwd(), "tmp");
const AUTO_CLEANUP_MS = 10 * 60 * 1000;

const openai = new OpenAI({
  apiKey: appConfig.openai.apiKey,
  baseURL: appConfig.openai.baseUrl
});

function assertOpenAiApiKey(): void {
  if (!appConfig.openai.apiKey) {
    throw new Error("OPENAI_API_KEY is missing");
  }
}

export async function synthesizeSpeech(text: string): Promise<string> {
  assertOpenAiApiKey();
  await mkdir(TMP_DIR, { recursive: true });

  const startedAt = Date.now();
  const speech = await openai.audio.speech.create({
    model: "gpt-4o-mini-tts",
    voice: "alloy",
    input: text
  });

  const filePath = join(TMP_DIR, `tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`);
  const buffer = Buffer.from(await speech.arrayBuffer());
  await writeFile(filePath, buffer);

  const elapsed = Date.now() - startedAt;
  console.info(`[OpenAI TTS] done in ${elapsed}ms -> ${basename(filePath)}`);

  const timer = setTimeout(() => {
    unlink(filePath).catch(() => undefined);
  }, AUTO_CLEANUP_MS);
  timer.unref?.();

  return filePath;
}








import crypto from "node:crypto";
import { HttpError } from "../utils.js";

export type TelegramInitUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
};

export function verifyTelegramInitData(initData: string, botToken: string): TelegramInitUser {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  const userRaw = params.get("user");

  if (!hash || !userRaw) {
    throw new HttpError(401, "Invalid Telegram initData");
  }

  const pairs: string[] = [];
  for (const [key, value] of params.entries()) {
    if (key !== "hash") {
      pairs.push(`${key}=${value}`);
    }
  }
  pairs.sort((a, b) => a.localeCompare(b));
  const dataCheckString = pairs.join("\n");

  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const calculated = crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex");

  if (calculated !== hash) {
    throw new HttpError(401, "Telegram auth failed");
  }

  const user = JSON.parse(userRaw) as TelegramInitUser;
  if (!user?.id) {
    throw new HttpError(401, "Telegram user not found");
  }

  return user;
}


import { Telegraf } from "telegraf";
import { appConfig } from "../config.js";

const bot = new Telegraf(appConfig.telegramBotToken);
const webhookPath = appConfig.telegramWebhookPath.startsWith("/")
  ? appConfig.telegramWebhookPath
  : `/${appConfig.telegramWebhookPath}`;
let launched = false;

const miniAppReplyMarkup = {
  inline_keyboard: [
    [
      {
        text: "Открыть Mini App",
        web_app: { url: appConfig.miniAppUrl }
      }
    ]
  ]
};

bot.start((ctx: any) => {
  ctx.reply("Открой Mini App и начни общение с AI:", {
    reply_markup: miniAppReplyMarkup
  });
});

bot.command("app", (ctx: any) => {
  ctx.reply("Нажми кнопку ниже, чтобы открыть Mini App:", {
    reply_markup: miniAppReplyMarkup
  });
});

export const telegramWebhookPath = webhookPath;
export const telegramWebhookMiddleware = bot.webhookCallback(webhookPath, {
  secretToken: appConfig.telegramWebhookSecret || undefined
});

export async function initTelegramBot(): Promise<void> {
  if (launched) {
    return;
  }

  try {
    await bot.telegram.callApi("setChatMenuButton", {
      menu_button: {
        type: "web_app",
        text: "Открыть Mini App",
        web_app: { url: appConfig.miniAppUrl }
      }
    });
  } catch (error) {
    console.warn("Failed to set chat menu button", error);
  }

  if (appConfig.telegramWebhookUrl) {
    console.log(`Telegram webhook mode enabled on path ${webhookPath}`);
    launched = true;
    return;
  }

  await bot.launch();
  launched = true;
  console.log("Telegram bot started (polling)");
}

process.once("SIGINT", () => {
  if (launched && !appConfig.telegramWebhookUrl) {
    bot.stop("SIGINT");
  }
});
process.once("SIGTERM", () => {
  if (launched && !appConfig.telegramWebhookUrl) {
    bot.stop("SIGTERM");
  }
});





import { type ChangeEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  authTelegram,
  createChat,
  deleteChat,
  getChats,
  getMessages,
  sendChatMessageMultipart,
  getTrialStatus,
  transcribeVoice,
  streamChatMessage
} from "./api";
import { Chat, Message, TrialStatus, User } from "./types";

const SELECTED_CHAT_STORAGE_KEY = "botik:selected-chat-id";
const LONG_PRESS_MS = 480;
const THEME_STORAGE_KEY = "geminius:theme";

type ThemeMode = "light" | "dark";

function getInitData(): string {
  const telegramData = window.Telegram?.WebApp?.initData;
  if (telegramData) {
    return telegramData;
  }

  const fromQuery = new URLSearchParams(window.location.search).get("initData");
  if (fromQuery) {
    return fromQuery;
  }

  return (import.meta.env.VITE_DEV_INIT_DATA as string) || "";
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  return `${h}ч ${m}м`;
}

function getPreferredChatId(chats: Chat[]): number | null {
  const stored = localStorage.getItem(SELECTED_CHAT_STORAGE_KEY);
  if (!stored) {
    return chats[0]?.id ?? null;
  }
  const parsed = Number(stored);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return chats[0]?.id ?? null;
  }
  return chats.find((chat) => chat.id === parsed)?.id ?? chats[0]?.id ?? null;
}

function getInitialTheme(): ThemeMode {
  const storedTheme = localStorage.getItem(THEME_STORAGE_KEY);
  if (storedTheme === "light" || storedTheme === "dark") {
    return storedTheme;
  }
  return "light";
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());
  const [token, setToken] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [trial, setTrial] = useState<TrialStatus | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [selectedChatId, setSelectedChatId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [screen, setScreen] = useState<"chat" | "account">("chat");
  const [loading, setLoading] = useState(true);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [isImageSending, setIsImageSending] = useState(false);
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [highlightedAssistantId, setHighlightedAssistantId] = useState<number | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const chatAreaRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const seenAssistantIdRef = useRef<number | null>(null);

  const trialExpired = useMemo(() => (trial ? !trial.active : false), [trial]);
  const hasInput = input.trim().length > 0;
  const selectedImagePreviewUrl = useMemo(
    () => (selectedImage ? URL.createObjectURL(selectedImage) : null),
    [selectedImage]
  );

  const lastAssistantMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "assistant" && messages[i].type === "text") {
        return messages[i].id;
      }
    }
    return null;
  }, [messages]);

  const lastUserPrompt = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user" && messages[i].type !== "image") {
        return messages[i].content;
      }
    }
    return "";
  }, [messages]);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  };

  const clearSelectedImage = () => {
    setSelectedImage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const persistSelectedChat = (chatId: number) => {
    localStorage.setItem(SELECTED_CHAT_STORAGE_KEY, String(chatId));
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  };

  const focusInput = () => {
    if (screen !== "chat") {
      return;
    }
    inputRef.current?.focus();
  };

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);

    const tg = window.Telegram?.WebApp;
    if (tg) {
      const tone = theme === "dark" ? "#0f172a" : "#f6f7fb";
      tg.setHeaderColor?.(tone);
      tg.setBackgroundColor?.(tone);
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    const tg = window.Telegram?.WebApp;
    const runtimePlatform = tg?.platform?.toLowerCase() ?? "";
    const ua = navigator.userAgent.toLowerCase();

    const resolvedPlatform =
      runtimePlatform.includes("ios") || /iphone|ipad|ipod/.test(ua)
        ? "ios"
        : runtimePlatform.includes("android") || ua.includes("android")
          ? "android"
          : "generic";
    root.setAttribute("data-platform", resolvedPlatform);

    const setRealHeight = () => {
      const tgHeight = tg?.viewportStableHeight ?? tg?.viewportHeight;
      const h = tgHeight && tgHeight > 0 ? tgHeight : window.innerHeight;
      root.style.setProperty("--tg-viewport-height", `${Math.round(h)}px`);
    };

    const setSafeAreaInsets = () => {
      const top = tg?.safeAreaInset?.top;
      const bottom = tg?.safeAreaInset?.bottom;
      root.style.setProperty("--tg-safe-top", `${Math.max(0, Math.round(top ?? 0))}px`);
      root.style.setProperty("--tg-safe-bottom", `${Math.max(0, Math.round(bottom ?? 0))}px`);
    };

    const setKeyboardOffset = () => {
      const viewport = window.visualViewport;
      if (!viewport) {
        root.style.setProperty("--keyboard-offset", "0px");
        return;
      }
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      root.style.setProperty("--keyboard-offset", `${Math.round(offset)}px`);
    };

    const updateViewportMetrics = () => {
      setRealHeight();
      setSafeAreaInsets();
      setKeyboardOffset();
    };

    if (tg) {
      tg.ready();
      tg.expand();
      tg.requestFullscreen?.();
      tg.enableClosingConfirmation?.();
      tg.isVerticalSwipesEnabled = false;
      tg.onEvent?.("viewportChanged", updateViewportMetrics);
    }

    updateViewportMetrics();

    window.addEventListener("resize", updateViewportMetrics);
    window.visualViewport?.addEventListener("resize", setKeyboardOffset);
    window.visualViewport?.addEventListener("scroll", setKeyboardOffset);

    return () => {
      tg?.offEvent?.("viewportChanged", updateViewportMetrics);
      window.removeEventListener("resize", updateViewportMetrics);
      window.visualViewport?.removeEventListener("resize", setKeyboardOffset);
      window.visualViewport?.removeEventListener("scroll", setKeyboardOffset);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
      }
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      streamAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (selectedImagePreviewUrl) {
        URL.revokeObjectURL(selectedImagePreviewUrl);
      }
    };
  }, [selectedImagePreviewUrl]);

  useEffect(() => {
    scrollToBottom();
  }, [messages, isTyping]);

  useEffect(() => {
    if (isStreaming) {
      return;
    }

    const latestAssistant = [...messages]
      .reverse()
      .find((message) => message.role === "assistant" && message.type === "text" && message.content.trim().length > 0);

    if (!latestAssistant || latestAssistant.id === seenAssistantIdRef.current) {
      return;
    }

    seenAssistantIdRef.current = latestAssistant.id;
    setHighlightedAssistantId(latestAssistant.id);
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedAssistantId(null);
    }, 1200);
  }, [messages, isStreaming]);

  useEffect(() => {
    if (screen !== "chat") {
      return;
    }

    const root = document.documentElement;
    const area = chatAreaRef.current;
    if (!area) {
      return;
    }

    let frame = 0;
    const updateParallax = () => {
      if (frame) {
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const shift = Math.max(-18, Math.min(18, -area.scrollTop * 0.04));
        root.style.setProperty("--parallax-shift", `${shift.toFixed(2)}px`);
        const blur = 18 + Math.min(2.2, Math.abs(shift) * 0.12);
        root.style.setProperty("--message-blur", `${blur.toFixed(2)}px`);
      });
    };

    updateParallax();
    area.addEventListener("scroll", updateParallax, { passive: true });

    return () => {
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
      root.style.setProperty("--parallax-shift", "0px");
      root.style.setProperty("--message-blur", "18px");
      area.removeEventListener("scroll", updateParallax);
    };
  }, [screen]);

  useEffect(() => {
    focusInput();
  }, [screen, selectedChatId]);

  useEffect(() => {
    console.log("Current screen:", screen);
  }, [screen]);

  useEffect(() => {
    if (!loading) {
      return;
    }
    const watchdogId = window.setTimeout(() => {
      setLoading(false);
      showToast("Загрузка заняла слишком много времени. Попробуй снова.");
    }, 12000);
    return () => {
      window.clearTimeout(watchdogId);
    };
  }, [loading]);

  const refreshData = async (authToken: string, cancelled = false) => {
    const [trialData, chatsData] = await Promise.all([getTrialStatus(authToken), getChats(authToken)]);
    if (cancelled) {
      return;
    }

    setTrial(trialData);
    setChats(chatsData.chats);

    let chatId = getPreferredChatId(chatsData.chats);
    if (!chatId && trialData.active) {
      const created = await createChat(authToken);
      chatId = created.chat.id;
      setChats((prev) => [
        {
          id: created.chat.id,
          created_at: created.chat.created_at,
          last_message: null,
          last_message_type: null,
          last_message_at: null
        },
        ...prev
      ]);
    }

    if (!chatId) {
      setMessages([]);
      setSelectedChatId(null);
      return;
    }

    persistSelectedChat(chatId);
    setSelectedChatId(chatId);
    setMessagesLoading(true);
    try {
      const history = await getMessages(authToken, chatId);
      if (!cancelled) {
        setMessages(history.messages);
      }
    } finally {
      if (!cancelled) {
        setMessagesLoading(false);
      }
    }
  };

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      try {
        const initData = getInitData();
        console.info("[MiniApp] bootstrap", {
          hasTelegramWebApp: Boolean(window.Telegram?.WebApp),
          initDataLength: initData.length
        });

        if (!initData) {
          throw new Error("Открой Mini App из Telegram бота (/start).");
        }

        const auth = await authTelegram(initData, "flash");
        if (cancelled) {
          return;
        }

        setToken(auth.token);
        setUser(auth.user);
        // Do not block initial render on history loading.
        setLoading(false);
        await refreshData(auth.token, cancelled);
      } catch (error) {
        console.error("[MiniApp] bootstrap failed", error);
        if (!cancelled) {
          showToast(error instanceof Error ? error.message : "Ошибка запуска");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const openChat = async (chatId: number) => {
    if (!token) {
      return;
    }
    setMessagesLoading(true);
    try {
      const history = await getMessages(token, chatId);
      setSelectedChatId(chatId);
      persistSelectedChat(chatId);
      setMessages(history.messages);
      setScreen("chat");
      setDrawerOpen(false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Не удалось открыть чат");
    } finally {
      setMessagesLoading(false);
    }
  };

  const onCreateChat = async () => {
    if (!token || trialExpired || sending || isStreaming || isImageSending) {
      return;
    }
    try {
      const created = await createChat(token);
      persistSelectedChat(created.chat.id);
      await refreshData(token);
      await openChat(created.chat.id);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Не удалось создать чат");
    }
  };

  const onDeleteChat = async (chatId: number) => {
    if (!token || trialExpired || sending || isStreaming || isImageSending) {
      return;
    }
    try {
      await deleteChat(token, chatId);
      if (selectedChatId === chatId) {
        localStorage.removeItem(SELECTED_CHAT_STORAGE_KEY);
      }
      await refreshData(token);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Не удалось удалить чат");
    }
  };

  const resolveTargetChatId = async (): Promise<number | null> => {
    if (!token) {
      return null;
    }
    if (selectedChatId) {
      return selectedChatId;
    }
    const created = await createChat(token);
    setSelectedChatId(created.chat.id);
    persistSelectedChat(created.chat.id);
    setChats((prev) => [
      {
        id: created.chat.id,
        created_at: created.chat.created_at,
        last_message: null,
        last_message_type: null,
        last_message_at: null
      },
      ...prev
    ]);
    return created.chat.id;
  };

  const runStream = async (prompt: string, options?: { regenerate?: boolean }) => {
    if (
      !token ||
      !prompt.trim() ||
      trialExpired ||
      sending ||
      isRecording ||
      isStreaming ||
      isTranscribing ||
      isImageSending
    ) {
      return;
    }

    const regenerate = Boolean(options?.regenerate);
    const chatId = await resolveTargetChatId();
    if (!chatId) {
      showToast("Чат не выбран");
      return;
    }

    const now = new Date().toISOString();
    const tempUserId = -Date.now();
    const tempAssistantId = tempUserId - 1;

    if (!regenerate) {
      const optimisticUser: Message = {
        id: tempUserId,
        role: "user",
        content: prompt,
        type: "text",
        created_at: now
      };
      const optimisticAssistant: Message = {
        id: tempAssistantId,
        role: "assistant",
        content: "",
        type: "text",
        created_at: now
      };
      setMessages((prev) => [...prev, optimisticUser, optimisticAssistant]);
      setInput("");
    } else {
      const optimisticAssistant: Message = {
        id: tempAssistantId,
        role: "assistant",
        content: "",
        type: "text",
        created_at: now
      };
      setMessages((prev) => {
        const next = [...prev];
        for (let i = next.length - 1; i >= 0; i -= 1) {
          if (next[i].role === "assistant" && next[i].type === "text") {
            next.splice(i, 1);
            break;
          }
        }
        next.push(optimisticAssistant);
        return next;
      });
    }

    setSending(true);
    setIsStreaming(true);
    setIsTyping(true);

    const abortController = new AbortController();
    streamAbortRef.current = abortController;

    try {
      await streamChatMessage(token, chatId, prompt, {
        regenerate,
        signal: abortController.signal,
        onEvent: (event) => {
          if (event.type === "start" && event.userMessage && !regenerate) {
            setMessages((prev) =>
              prev.map((item) => {
                if (item.id === tempUserId) {
                  return event.userMessage as Message;
                }
                return item;
              })
            );
            return;
          }

          if (event.type === "token") {
            setIsTyping(false);
            setMessages((prev) =>
              prev.map((item) => {
                if (item.id === tempAssistantId) {
                  return {
                    ...item,
                    content: event.text
                  };
                }
                return item;
              })
            );
            return;
          }

          if (event.type === "complete") {
            setMessages((prev) =>
              prev.map((item) => {
                if (!regenerate && event.userMessage && item.id === tempUserId) {
                  return event.userMessage as Message;
                }
                if (item.id === tempAssistantId) {
                  return event.assistantMessage;
                }
                return item;
              })
            );
            return;
          }

          if (event.type === "error") {
            throw new Error(event.error);
          }
        }
      });

      const [trialData, chatsData] = await Promise.all([getTrialStatus(token), getChats(token)]);
      setTrial(trialData);
      setChats(chatsData.chats);
    } catch (error) {
      const isAbortError = (error as DOMException)?.name === "AbortError";
      if (isAbortError) {
        showToast("Генерация остановлена");
        try {
          const history = await getMessages(token, chatId);
          setMessages(history.messages);
          const chatsData = await getChats(token);
          setChats(chatsData.chats);
        } catch (refreshError) {
          console.error("[MiniApp] failed to refresh chat after abort", refreshError);
        }
      } else {
        console.error("[MiniApp] stream failed", error);
        showToast(error instanceof Error ? error.message : "Ошибка генерации");
      }

      setMessages((prev) =>
        prev.filter((item) => {
          if (item.id !== tempAssistantId) {
            return true;
          }
          return item.content.trim().length > 0;
        })
      );

      if (!regenerate && !isAbortError) {
        setInput(prompt);
      }
    } finally {
      setIsTyping(false);
      setIsStreaming(false);
      setSending(false);
      streamAbortRef.current = null;
    }
  };

  const onSend = async () => {
    if (!hasInput && !selectedImage) {
      return;
    }

    if (!selectedImage) {
      await runStream(input.trim(), { regenerate: false });
      return;
    }

    if (
      !token ||
      trialExpired ||
      sending ||
      isStreaming ||
      isTranscribing ||
      isRecording ||
      isImageSending
    ) {
      return;
    }

    const chatId = await resolveTargetChatId();
    if (!chatId) {
      showToast("Чат не выбран");
      return;
    }

    const textToSend = input.trim();
    setIsImageSending(true);
    try {
      const result = await sendChatMessageMultipart(token, chatId, textToSend, selectedImage);
      setMessages((prev) => [...prev, ...result.userMessages, result.assistantMessage]);
      setInput("");
      clearSelectedImage();
      const [trialData, chatsData] = await Promise.all([getTrialStatus(token), getChats(token)]);
      setTrial(trialData);
      setChats(chatsData.chats);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Ошибка отправки сообщения");
    } finally {
      setIsImageSending(false);
    }
  };

  const onStopStreaming = () => {
    streamAbortRef.current?.abort();
  };

  const onRegenerate = async () => {
    if (!lastUserPrompt.trim()) {
      showToast("Нет сообщения для Regenerate");
      return;
    }
    await runStream(lastUserPrompt, { regenerate: true });
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (isStreaming) {
        onStopStreaming();
      } else {
        void onSend();
      }
    }
  };

  const onToggleVoice = async () => {
    if (!token || sending || trialExpired || isStreaming || isTranscribing || isImageSending) {
      return;
    }

    if (isRecording && recorderRef.current) {
      recorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        chunksRef.current.push(event.data);
      };

      recorder.onstop = async () => {
        const startedAt = recordingStartedAtRef.current;
        const durationSeconds = startedAt ? (Date.now() - startedAt) / 1000 : undefined;
        try {
          setSending(true);
          setIsTranscribing(true);
          const blob = new Blob(chunksRef.current, { type: "audio/webm" });
          const baseInput = input.trim();
          const transcription = await transcribeVoice(token, blob, durationSeconds);
          const merged = `${baseInput}${baseInput ? " " : ""}${transcription.text}`.trim();
          setInput(merged);
          showToast("Голос распознан");
        } catch (error) {
          showToast(error instanceof Error ? error.message : "Ошибка голосового ввода");
        } finally {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          recordingStartedAtRef.current = null;
          setIsTranscribing(false);
          setSending(false);
          focusInput();
        }
      };

      recorder.start();
      recordingStartedAtRef.current = Date.now();
      setIsRecording(true);
    } catch {
      showToast("Не удалось получить доступ к микрофону");
    }
  };

  const onPickImage = () => {
    if (trialExpired || sending || isStreaming || isTranscribing || isRecording || isImageSending) {
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    if (!file.type.startsWith("image/")) {
      window.alert("Можно загрузить только изображение");
      event.target.value = "";
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      window.alert("Файл слишком большой");
      event.target.value = "";
      return;
    }
    setSelectedImage(file);
  };

  const copyMessage = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      showToast("Скопировано");
    } catch {
      showToast("Не удалось скопировать");
    }
  };

  const onMessageLongPressStart = (content: string) => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = window.setTimeout(() => {
      void copyMessage(content);
    }, LONG_PRESS_MS);
  };

  const onMessageLongPressEnd = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  if (loading) {
    return (
      <div className="layout">
        <header className="topbar glass">
          <div className="skeleton skeleton-btn" />
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-btn" />
        </header>
        <div className="chat-area">
          <div className="skeleton skeleton-bubble" />
          <div className="skeleton skeleton-bubble short" />
          <div className="skeleton skeleton-bubble user" />
        </div>
      </div>
    );
  }

  return (
    <div className="layout">
      <header className="topbar glass">
        <button className="icon-btn" onClick={() => setDrawerOpen(true)} aria-label="Открыть чаты">
          ☰
        </button>
        <div className="topbar-title">{screen === "account" ? "Account" : "Chat"}</div>
        <button
          className={`account-btn ${screen === "account" ? "active" : ""}`}
          onClick={() => {
            setDrawerOpen(false);
            setScreen((prev) => (prev === "chat" ? "account" : "chat"));
          }}
          aria-pressed={screen === "account"}
        >
          {screen === "chat" ? "Аккаунт" : "Чат"}
        </button>
      </header>

      {toast ? <div className="toast">{toast}</div> : null}
      {trialExpired ? <div className="warning">Пробный период завершен</div> : null}

      <div className="body">
        {drawerOpen && (
          <div className="drawer-overlay" onClick={() => setDrawerOpen(false)}>
            <div className="drawer glass" onClick={(e) => e.stopPropagation()}>
              <div className="drawer-head">
                <strong>Мои чаты</strong>
                <button onClick={() => setDrawerOpen(false)}>✕</button>
              </div>

              <button className="new-chat" onClick={() => void onCreateChat()}>
                + Новый чат
              </button>

              {chats.map((chat) => (
                <div
                  key={chat.id}
                  className={`drawer-chat ${chat.id === selectedChatId ? "active" : ""}`}
                  onClick={() => {
                    void openChat(chat.id);
                  }}
                >
                  <span>Чат #{chat.id}</span>
                  <button
                    className="drawer-delete"
                    onClick={(event) => {
                      event.stopPropagation();
                      void onDeleteChat(chat.id);
                    }}
                    aria-label={`Удалить чат ${chat.id}`}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <main className="main">
          {screen === "chat" && (
            <div ref={chatAreaRef} className={`chat-area ${messages.length === 0 ? "home" : ""}`}>
              {messagesLoading ? (
                <div className="skeleton-list">
                  <div className="skeleton skeleton-bubble" />
                  <div className="skeleton skeleton-bubble user" />
                  <div className="skeleton skeleton-bubble short" />
                </div>
              ) : messages.length === 0 ? (
                <div className="home-center">Спроси что угодно</div>
              ) : (
                messages.map((message) => {
                  const isLastAssistant = message.id === lastAssistantMessageId;
                  const canCopy = message.type !== "image" && message.content.trim().length > 0;

                  return (
                    <div key={message.id} className="message-wrap">
                      <div
                        className={`message ${message.role === "user" ? "user" : "assistant"} ${
                          message.role === "assistant" && highlightedAssistantId === message.id ? "glow-reply" : ""
                        }`}
                        onTouchStart={() => (canCopy ? onMessageLongPressStart(message.content) : undefined)}
                        onTouchEnd={onMessageLongPressEnd}
                        onTouchCancel={onMessageLongPressEnd}
                      >
                        {message.type === "image" ? (
                          <img src={message.content} alt="generated" className="msg-image" />
                        ) : (
                          message.content
                        )}
                        {canCopy ? (
                          <button className="copy-btn" onClick={() => void copyMessage(message.content)} aria-label="Copy">
                            ⧉
                          </button>
                        ) : null}
                      </div>

                      {isLastAssistant && !isStreaming ? (
                        <div className="message-actions">
                          <button className="action-btn" onClick={() => void onRegenerate()}>
                            Regenerate
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}

              {isTyping ? (
                <div className="message-wrap">
                  <div className="message assistant typing-bubble">
                    <span className="typing-dots">
                      <span />
                      <span />
                      <span />
                    </span>
                  </div>
                </div>
              ) : null}

              <div ref={messagesEndRef} />
            </div>
          )}

          {screen === "account" && (
            <div className="account-area">
              <div className="panel glass">
                <h2>Аккаунт</h2>
                <p>Telegram ID: {user?.telegramId}</p>
                <p>Trial: {trial?.active ? `Активен (${formatTime(trial?.timeLeftSeconds ?? 0)})` : "Не активен"}</p>
                <p>Текущий тариф: flash</p>
                <p>
                  Использование: {trial?.usage?.messagesUsed ?? 0}/{trial?.limits?.messages ?? 0} сообщений,{" "}
                  {trial?.usage?.imagesUsed ?? 0}/{trial?.limits?.images ?? 0} изображений
                </p>
                <div className="theme-setting glass">
                  <div className="theme-setting-copy">
                    <strong>Тема</strong>
                    <span>{theme === "dark" ? "Dark" : "Light"}</span>
                  </div>
                  <button
                    className={`theme-toggle ${theme === "dark" ? "active" : ""}`}
                    onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
                    aria-label="Переключить тему"
                  >
                    <span className="theme-toggle-thumb" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {screen === "chat" && (
        <footer className={`cgpt-bar glass ${sending || isImageSending ? "is-sending" : ""}`}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={handleFileChange}
          />

          {selectedImage ? (
            <div className="image-preview glass">
              <img src={selectedImagePreviewUrl ?? ""} alt="preview" className="image-preview-img" />
              <div className="image-preview-actions">
                <button className="action-btn" onClick={clearSelectedImage} disabled={isImageSending || sending}>
                  Удалить
                </button>
              </div>
            </div>
          ) : null}

          <div className="cgpt-controls-row">
            <button
              className="cgpt-plus"
              onClick={onPickImage}
              disabled={trialExpired || sending || isStreaming || isTranscribing || isRecording || isImageSending}
              aria-label="Прикрепить фото"
            >
              +
            </button>

            <div className="cgpt-input-wrap glass">
              {isRecording ? (
                <div className="voice-wave" aria-label="Запись голоса">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              ) : null}
              <textarea
                ref={inputRef}
                rows={1}
                className="cgpt-input"
                value={input}
                placeholder={isTranscribing ? "Распознаём голос..." : "Сообщение"}
                onKeyDown={onComposerKeyDown}
                onChange={(event) => {
                  setInput(event.target.value);
                  event.target.style.height = "auto";
                  event.target.style.height = `${event.target.scrollHeight}px`;
                }}
                disabled={trialExpired || sending || isRecording || isTranscribing || isImageSending}
              />

              {isStreaming ? (
                <button className="cgpt-stop" onClick={onStopStreaming} aria-label="Остановить генерацию">
                  ■
                </button>
              ) : hasInput || Boolean(selectedImage) ? (
                <button
                  className="cgpt-send"
                  onClick={() => void onSend()}
                  disabled={trialExpired || sending || isRecording || isTranscribing || isImageSending}
                >
                  ↑
                </button>
              ) : (
                <button
                  className={`cgpt-mic ${isRecording ? "rec" : ""}`}
                  onClick={() => void onToggleVoice()}
                  disabled={trialExpired || sending || isStreaming || isTranscribing || isImageSending}
                >
                  🎤
                </button>
              )}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}



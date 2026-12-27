"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import styles from "./page.module.css";
import { supabase } from "../lib/supabase";

const IMAGE_BUCKET = "chat-images";
const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const READ_MESSAGE_RETENTION_MS = 60 * 1000;

const AUTH_EMAILS = {
  blackloved: "blackloved@beloved-blue.example",
  blueloved: "blueloved@beloved-blue.example",
};

function getUsername(user) {
  return (
    Object.entries(AUTH_EMAILS).find(([, authEmail]) => authEmail === user?.email)?.[0] ??
    "Akun"
  );
}

function isExpiredReadMessage(message) {
  return (
    message.read_at &&
    Date.now() - new Date(message.read_at).getTime() >=
      READ_MESSAGE_RETENTION_MS
  );
}

function NotificationControl() {
  const [permission, setPermission] = useState("checking");

  useEffect(() => {
    let active = true;
    let permissionStatus;

    if (!("Notification" in window)) {
      Promise.resolve().then(() => {
        if (active) setPermission("unsupported");
      });
      return () => {
        active = false;
      };
    }

    if (!navigator.permissions?.query) {
      Promise.resolve().then(() => {
        if (active) setPermission(Notification.permission);
      });
      return () => {
        active = false;
      };
    }

    navigator.permissions
      .query({ name: "notifications" })
      .then((status) => {
        permissionStatus = status;
        if (active) setPermission(Notification.permission);
        status.addEventListener("change", updatePermission);
      })
      .catch(() => {
        if (active) setPermission(Notification.permission);
      });

    function updatePermission() {
      if (active) setPermission(Notification.permission);
    }

    return () => {
      active = false;
      permissionStatus?.removeEventListener("change", updatePermission);
    };
  }, []);

  async function enableNotifications() {
    if (!("Notification" in window)) {
      setPermission("unsupported");
      return;
    }

    try {
      const nextPermission =
        Notification.permission === "default"
          ? await Notification.requestPermission()
          : Notification.permission;
      setPermission(nextPermission);
    } catch (requestError) {
      console.error("Could not request notification permission", requestError);
      setPermission("error");
    }
  }

  const label = {
    checking: "Memeriksa notif...",
    default: "Aktifkan notif",
    granted: "Notif aktif",
    denied: "Notif diblokir",
    unsupported: "Notif tidak didukung",
    error: "Notif gagal diaktifkan",
  }[permission];

  return (
    <button
      className={styles.notificationButton}
      disabled={permission !== "default"}
      onClick={enableNotifications}
      title={
        permission === "denied"
          ? "Izinkan notifikasi dari pengaturan situs di browser."
          : "Tampilkan notifikasi pesan baru tanpa isi pesan."
      }
      type="button"
    >
      {label}
    </button>
  );
}

function ChatImage({ path }) {
  const [signedUrl, setSignedUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    supabase.storage
      .from(IMAGE_BUCKET)
      .createSignedUrl(path, 60 * 60)
      .then(({ data, error: signedUrlError }) => {
        if (!active) return;
        if (signedUrlError) {
          setError(signedUrlError.message);
        } else {
          setSignedUrl(data.signedUrl);
        }
      })
      .catch((signedUrlError) => {
        if (!active) return;
        setError(
          signedUrlError instanceof Error
            ? signedUrlError.message
            : String(signedUrlError),
        );
      });

    return () => {
      active = false;
    };
  }, [path]);

  if (error) {
    return <span className={styles.imageError}>Gambar gagal dimuat.</span>;
  }
  if (!signedUrl) {
    return <span className={styles.imageLoading}>Memuat gambar...</span>;
  }

  return (
    <a
      className={styles.chatImageLink}
      href={signedUrl}
      rel="noreferrer"
      target="_blank"
    >
      <Image
        alt="Gambar yang dikirim"
        className={styles.chatImage}
        height={480}
        src={signedUrl}
        unoptimized
        width={640}
      />
    </a>
  );
}

function ChatRoom({ conversationId, user, onBack }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const lastClearAt = useRef(null);
  const notifiedMessageIds = useRef(new Set());

  useEffect(() => {
    let active = true;

    const messagesChannel = supabase
      .channel(`chat-messages-${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        ({ new: message }) => {
          if (!active) return;
          if (
            message.sender_id !== user.id &&
            !notifiedMessageIds.current.has(message.id)
          ) {
            notifiedMessageIds.current.add(message.id);

            if (document.visibilityState === "hidden") {
              if ("Notification" in window && Notification.permission === "granted") {
                try {
                  const notification = new Notification("Anonymous Blue", {
                    body: "Ada pesan baru. Buka chat untuk melihatnya.",
                    icon: "/favicon.ico",
                    silent: true,
                    tag: `anonymous-blue-${message.id}`,
                  });
                  notification.onclick = () => {
                    window.focus();
                    notification.close();
                  };
                } catch (notificationError) {
                  console.error(
                    "Could not display incoming-message notification",
                    notificationError,
                  );
                }
              }

              const sound = new Audio("/notif.wav");
              sound.volume = 0.7;
              void sound
                .play()
                .catch((soundError) =>
                  console.warn("Could not play notification sound", soundError),
                );
            }
          }

          setMessages((current) => {
            if (current.some((item) => item.id === message.id)) return current;
            if (isExpiredReadMessage(message)) return current;
            return [...current, message].sort(
              (a, b) =>
                new Date(a.created_at).getTime() -
                new Date(b.created_at).getTime(),
            );
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        ({ new: message }) => {
          if (!active) return;
          if (isExpiredReadMessage(message)) {
            setMessages((current) =>
              current.filter((item) => item.id !== message.id),
            );
            return;
          }
          setMessages((current) =>
            current
              .map((item) => (item.id === message.id ? message : item))
              .sort(
                (a, b) =>
                  new Date(a.created_at).getTime() -
                  new Date(b.created_at).getTime(),
              ),
          );
        },
      )
      .subscribe(async (status, channelError) => {
        if (!active) return;

        if (status === "SUBSCRIBED") {
          setConnected(true);
          const [messagesResult, conversationResult] = await Promise.all([
            supabase
              .from("messages")
              .select(
                "id, conversation_id, sender_id, body, image_path, read_at, created_at",
              )
              .eq("conversation_id", conversationId)
              .order("created_at", { ascending: true }),
            supabase
              .from("conversations")
              .select("messages_cleared_at")
              .eq("id", conversationId)
              .single(),
          ]);

          if (!active) return;
          if (messagesResult.error) {
            setError(`Gagal memuat pesan: ${messagesResult.error.message}`);
          } else {
            setMessages((current) => {
              const byId = new Map(
                [...current, ...(messagesResult.data ?? [])].map(
                  (message) => [message.id, message],
                ),
              );
              return [...byId.values()].sort(
                (a, b) =>
                  new Date(a.created_at).getTime() -
                  new Date(b.created_at).getTime(),
              ).filter((message) => !isExpiredReadMessage(message));
            });
          }
          if (conversationResult.error) {
            setError(
              `Gagal memuat status hapus chat: ${conversationResult.error.message}`,
            );
          } else {
            lastClearAt.current = conversationResult.data.messages_cleared_at;
          }
          setLoading(false);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnected(false);
          setLoading(false);
          console.error("Supabase message subscription failed", channelError);
          setError(
            `Koneksi realtime pesan gagal (${channelError?.message || status}). Periksa publication tabel messages dan policy SELECT RLS.`,
          );
        } else if (status === "CLOSED") {
          setConnected(false);
        }
      });

    const conversationChannel = supabase
      .channel(`chat-clear-${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversations",
          filter: `id=eq.${conversationId}`,
        },
        ({ new: conversation }) => {
          const clearAt = conversation.messages_cleared_at;
          if (!active || !clearAt || clearAt === lastClearAt.current) return;
          lastClearAt.current = clearAt;
          setMessages([]);
        },
      )
      .subscribe((status, channelError) => {
        if (!active) return;
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.error("Supabase clear-chat subscription failed", channelError);
          setError(
            `Sinkronisasi Clear chat realtime gagal (${channelError?.message || status}). Aktifkan tabel conversations di publication supabase_realtime.`,
          );
        }
      });

    return () => {
      active = false;
      void supabase.removeChannel(messagesChannel);
      void supabase.removeChannel(conversationChannel);
    };
  }, [conversationId, user.id]);

  useEffect(() => {
    const expiryTimes = messages
      .filter((message) => message.read_at)
      .map(
        (message) =>
          new Date(message.read_at).getTime() + READ_MESSAGE_RETENTION_MS,
      )
      .filter(Number.isFinite);
    if (expiryTimes.length === 0) return;

    const timeout = window.setTimeout(() => {
      const now = Date.now();
      setMessages((current) =>
        current.filter(
          (message) =>
            !message.read_at ||
            new Date(message.read_at).getTime() + READ_MESSAGE_RETENTION_MS >
              now,
        ),
      );
    }, Math.max(0, Math.min(...expiryTimes) - Date.now()));

    return () => window.clearTimeout(timeout);
  }, [messages]);

  useEffect(() => {
    if (loading || document.visibilityState !== "visible") return;

    let active = true;
    const unreadIncoming = messages.filter(
      (message) => message.sender_id !== user.id && !message.read_at,
    );

    if (unreadIncoming.length === 0) return;

    void supabase
      .from("messages")
      .update({ read_at: new Date().toISOString() })
      .eq("conversation_id", conversationId)
      .neq("sender_id", user.id)
      .is("read_at", null)
      .then(({ error: readError }) => {
        if (active && readError) {
          const errorCode = readError.code ? ` (${readError.code})` : "";
          const errorHint = readError.hint ? ` ${readError.hint}` : "";
          setError(
            `Gagal menandai pesan sebagai dibaca${errorCode}: ${readError.message}${errorHint}`,
          );
        }
      })
      .catch((readError) => {
        if (!active) return;
        const message =
          readError instanceof Error ? readError.message : String(readError);
        setError(`Gagal menandai pesan sebagai dibaca: ${message}`);
      });

    return () => {
      active = false;
    };
  }, [conversationId, loading, messages, user.id]);

  async function sendMessage(event) {
    event.preventDefault();
    const body = draft.trim();
    if ((!body && !selectedImage) || sending || clearing) return;

    setSending(true);
    setError("");
    let imagePath = null;

    if (selectedImage) {
      const extension = IMAGE_TYPES[selectedImage.type];
      imagePath = `${conversationId}/${user.id}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from(IMAGE_BUCKET)
        .upload(imagePath, selectedImage, {
          cacheControl: "3600",
          contentType: selectedImage.type,
          upsert: false,
        });

      if (uploadError) {
        setError(`Gagal mengunggah gambar: ${uploadError.message}`);
        setSending(false);
        return;
      }
    }

    const { error: sendError } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      sender_id: user.id,
      body: body || null,
      image_path: imagePath,
    });

    if (sendError) {
      if (imagePath) {
        const { error: cleanupError } = await supabase.storage
          .from(IMAGE_BUCKET)
          .remove([imagePath]);
        setError(
          cleanupError
            ? `Pesan gagal dikirim: ${sendError.message}. Gambar sementara juga gagal dihapus: ${cleanupError.message}`
            : `Pesan gagal dikirim: ${sendError.message}`,
        );
      } else {
        setError(`Pesan gagal dikirim: ${sendError.message}`);
      }
    } else {
      setDraft("");
      setSelectedImage(null);
    }
    setSending(false);
  }

  function selectImage(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    if (!IMAGE_TYPES[file.type]) {
      setError("Pilih gambar JPG, PNG, WebP, atau GIF.");
      return;
    }
    if (file.size > MAX_IMAGE_SIZE) {
      setError("Ukuran gambar maksimal 5 MB.");
      return;
    }

    setError("");
    setSelectedImage(file);
  }

  async function clearChat() {
    const confirmed = window.confirm(
      "Hapus semua pesan di percakapan ini untuk kalian berdua? Tindakan ini tidak dapat dibatalkan.",
    );
    if (!confirmed) return;

    setClearing(true);
    setError("");
    const { data: imageMessages, error: imageLookupError } = await supabase
      .from("messages")
      .select("image_path")
      .eq("conversation_id", conversationId)
      .not("image_path", "is", null);

    if (imageLookupError) {
      setError(`Gagal menyiapkan penghapusan gambar: ${imageLookupError.message}`);
      setClearing(false);
      return;
    }

    const { data: clearAt, error: clearError } = await supabase.rpc(
      "clear_conversation_messages",
      { target_conversation_id: conversationId },
    );

    if (clearError) {
      setError(`Gagal menghapus pesan: ${clearError.message}`);
    } else {
      lastClearAt.current = clearAt;
      setMessages([]);
      const imagePaths = (imageMessages ?? [])
        .map((message) => message.image_path)
        .filter(Boolean);

      if (imagePaths.length > 0) {
        const { error: imageDeleteError } = await supabase.storage
          .from(IMAGE_BUCKET)
          .remove(imagePaths);
        if (imageDeleteError) {
          setError(
            `Pesan terhapus, tetapi sebagian gambar gagal dihapus: ${imageDeleteError.message}`,
          );
        }
      }
    }
    setClearing(false);
  }

  return (
    <section className={styles.chatCard} aria-label="Ruang chat">
      <header className={styles.chatHeader}>
        <button className={styles.backButton} onClick={onBack} type="button">
          ← Kembali
        </button>
        <div className={styles.chatContact}>
          <div className={styles.avatar}>B</div>
          <div>
            <h2>Anonymous Blue</h2>
            <p>
              <span
                className={`${styles.connectionDot} ${connected ? styles.online : ""
                  }`}
              />
              {connected ? "Terhubung" : "Menghubungkan..."}
            </p>
          </div>
        </div>
        <div className={styles.chatActions}>
          <span className={styles.chatId}>RANDOM PERSON</span>
          <button
            aria-label="Hapus semua pesan"
            className={styles.clearButton}
            disabled={clearing || loading || messages.length === 0}
            onClick={clearChat}
            title="Hapus semua pesan untuk Anda berdua"
            type="button"
          >
            <svg
              aria-hidden="true"
              fill="none"
              height="14"
              viewBox="0 0 16 16"
              width="14"
            >
              <path
                d="M2.5 4.5h11m-9.5 0 .7 9h5.6l.7-9M6 4.5V2.8h4v1.7m-3 2v4m2-4v4"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.3"
              />
            </svg>
            <span>{clearing ? "Menghapus..." : "Clear chat"}</span>
          </button>
        </div>
      </header>

      <div className={styles.messageList} aria-live="polite">
        <div className={styles.chatIntro}>
          <div className={styles.introSparkle}>✳</div>
          <strong>Awal percakapan</strong>
          <span>Kirim pesan pertama untuk memulai.</span>
        </div>

        {loading && <p className={styles.emptyState}>Memuat pesan...</p>}
        {!loading && messages.length === 0 && (
          <p className={styles.emptyState}>Belum ada pesan di sini.</p>
        )}

        {messages.map((message) => {
          const ownMessage = message.sender_id === user.id;
          return (
            <article
              className={`${styles.messageRow} ${ownMessage ? styles.ownMessageRow : ""
                }`}
              key={message.id}
            >
              <div
                className={`${styles.messageBubble} ${ownMessage ? styles.ownMessage : styles.theirMessage
                  }`}
              >
                {message.image_path && <ChatImage path={message.image_path} />}
                {message.body && <p>{message.body}</p>}
                <time dateTime={message.created_at}>
                  {new Date(message.created_at).toLocaleTimeString("id-ID", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
                {ownMessage && (
                  <span className={styles.readStatus}>
                    {message.read_at ? "Dibaca" : "Terkirim"}
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {error && <p className={styles.errorBanner}>{error}</p>}

      {selectedImage && (
        <div className={styles.attachmentPreview}>
          <span className={styles.attachmentBadge}>IMG</span>
          <span className={styles.attachmentName}>{selectedImage.name}</span>
          <button
            aria-label="Batalkan gambar"
            className={styles.removeAttachment}
            onClick={() => setSelectedImage(null)}
            type="button"
          >
            ×
          </button>
        </div>
      )}

      <form className={styles.composer} onSubmit={sendMessage}>
        <label
          aria-label="Pilih gambar"
          className={styles.attachButton}
          htmlFor="chat-image"
          title="Pilih gambar (maks. 5 MB)"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="19"
            viewBox="0 0 20 20"
            width="19"
          >
            <rect
              height="13"
              rx="2.5"
              stroke="currentColor"
              strokeWidth="1.4"
              width="15"
              x="2.5"
              y="3.5"
            />
            <circle cx="7" cy="8" r="1.4" fill="currentColor" />
            <path
              d="m4 14 4-4 2.5 2.5 2-2L16 14"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.4"
            />
          </svg>
          <span>Foto</span>
        </label>
        <input
          accept={Object.keys(IMAGE_TYPES).join(",")}
          className={styles.hiddenFileInput}
          disabled={sending || clearing}
          id="chat-image"
          onChange={selectImage}
          type="file"
        />
        <input
          aria-label="Tulis pesan"
          autoComplete="off"
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Tulis pesan..."
          value={draft}
        />
        <button
          disabled={(!draft.trim() && !selectedImage) || sending || clearing}
          type="submit"
        >
          {sending ? "Mengirim..." : "Kirim"}
          <span aria-hidden="true">↗</span>
        </button>
      </form>
      <p className={styles.encryptionNote}>
        Pesan dan gambar disimpan secara privat di Supabase dan hanya dapat
        diakses peserta percakapan.
      </p>
    </section>
  );
}

export default function Home() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [conversationResolvedFor, setConversationResolvedFor] = useState(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (_event === "SIGNED_OUT") {
        setConversationId("");
        setConversationResolvedFor(null);
      }
    });

    supabase.auth
      .getSession()
      .then(({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError) setError(sessionError.message);
        setUser(data.session?.user ?? null);
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;

    let active = true;

    async function restoreConversation() {
      const { data, error: lookupError } = await supabase
        .rpc("get_or_create_private_conversation");

      if (!active) return;

      if (lookupError) {
        setError(`Gagal memulihkan percakapan: ${lookupError.message}`);
        setConversationId("");
      } else if (data) {
        setConversationId(data);
      } else {
        setConversationId("");
        setError("Supabase tidak mengembalikan ID percakapan.");
      }

      setConversationResolvedFor(userId);
    }

    void restoreConversation().catch((restoreError) => {
      if (!active) return;
      const message =
        restoreError instanceof Error
          ? restoreError.message
          : String(restoreError);
      setError(`Gagal memulihkan percakapan: ${message}`);
      setConversationId("");
      setConversationResolvedFor(userId);
    });

    return () => {
      active = false;
    };
  }, [userId, restoreAttempt]);

  async function handleAuth(event) {
    event.preventDefault();
    setWorking(true);
    setError("");

    const authEmail = AUTH_EMAILS[username.trim().toLowerCase()];
    if (!authEmail) {
      setError("Username atau kata sandi salah.");
      setWorking(false);
      return;
    }

    const { error: authError } = await supabase.auth.signInWithPassword({
      email: authEmail,
      password,
    });
    if (authError) setError("Username atau kata sandi salah.");
    setWorking(false);
  }

  async function signOut() {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(signOutError.message);
  }

  if (checkingSession || (user && conversationResolvedFor !== user.id)) {
    return (
      <main className={styles.page}>
        <p className={styles.loadingPage}>Menyiapkan chat...</p>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <div className={styles.ambientGlow} />
      <div className={styles.shell}>
        <header className={styles.siteHeader}>
          <Link className={styles.brand} href="/" aria-label="Beloved Blue">
            <span className={styles.brandMark}>B.</span>
            <span>Anonymous Blue</span>
          </Link>
          <div className={styles.headerCaption}>
            <span className={styles.headerDot} />
            RUANG ACAK UNTUK BERBAGI CERITA
          </div>
          {user ? (
            <div className={styles.headerUserActions}>
              <NotificationControl />
              <button className={styles.signOutButton} onClick={signOut}>
                Keluar
              </button>
            </div>
          ) : (
            <span className={styles.headerLock}>PRIBADI · REALTIME</span>
          )}
        </header>

        {!conversationId && (
          <section className={styles.hero}>
            <div className={styles.eyebrow}>
              <span>✳</span> SATU RUANG, PERTEMUAN BARU
            </div>
            <h1>
              Sapa orang baru,
              <br />
              <em>mulai cerita baru.</em>
            </h1>
            <p>
              Terhubung secara acak dan anonim dengan seseorang di luar sana. Tanpa profil rumit, pesan hadir langsung secara real-time.
            </p>
          </section>
        )}

        {error && !conversationId && (
          <p className={styles.errorBanner} role="alert">
            {error}
          </p>
        )}
        {!user ? (
          <section className={styles.authCard}>
            <div className={styles.cardHeading}>
              <div>
                <span className={styles.stepLabel}>LANGKAH 01</span>
                <h2>Masuk ke ruangmu</h2>
              </div>
              <span className={styles.headingIcon}>↗</span>
            </div>
            <form className={styles.authForm} onSubmit={handleAuth}>
              <label>
                Username
                <input
                  autoCapitalize="none"
                  autoComplete="username"
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="Masukkan username"
                  required
                  type="text"
                  value={username}
                />
              </label>
              <label>
                Kata sandi
                <input
                  autoComplete="current-password"
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Masukkan kata sandi"
                  required
                  type="password"
                  value={password}
                />
              </label>
              <button className={styles.primaryButton} disabled={working}>
                {working ? "Memeriksa..." : "Masuk"}
                <span aria-hidden="true">↗</span>
              </button>
            </form>
            <p className={styles.privateNote}>
              Akses khusus untuk dua akun yang telah diundang.
            </p>
            <div className={styles.cardFoot}>
              <span>01 — AKUN</span>
              <span>02 — CARI RUANG</span>
              <span>03 — MULAI CHAT</span>
            </div>
          </section>
        ) : conversationId ? (
          <ChatRoom
            conversationId={conversationId}
            key={conversationId}
            onBack={() => {
              setConversationId("");
              setError("");
            }}
            user={user}
          />
        ) : (
          <section className={styles.startCard}>
            <div className={styles.cardHeading}>
              <div>
                <span className={styles.stepLabel}>RUANG ACAK</span>
                <h2>Temukan teman bicara</h2>
              </div>
              <span className={styles.headingIcon}>♡</span>
            </div>
            <p className={styles.startDescription}>
              Kamu akan dipasangkan secara acak dengan pengguna lain yang sedang online. Percakapan bersifat sementara dan anonim.
            </p>
            <button
              className={styles.primaryButton}
              disabled={conversationResolvedFor !== user.id}
              onClick={() => {
                setError("");
                setRestoreAttempt((attempt) => attempt + 1);
              }}
              type="button"
            >
              {conversationResolvedFor === user.id
                ? "Mulai obrolan acak"
                : "Membuka chat..."}
              <span aria-hidden="true">↗</span>
            </button>
            <div className={styles.accountFoot}>
              <span className={styles.accountAvatar}>
                {getUsername(user)[0].toUpperCase()}
              </span>
              <span className={styles.accountEmail}>{getUsername(user)}</span>
              <span className={styles.signedIn}>AKUN AKTIF</span>
            </div>
          </section>
        )}

        <footer className={styles.siteFooter}>
          <span>Anonymous Blue © 2026</span>
          <span>Temukan Orang Random Disini</span>
          <span>SUPABASE REALTIME</span>
        </footer>
      </div>
    </main>
  );
}

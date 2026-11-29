"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import styles from "./page.module.css";
import { supabase } from "../lib/supabase";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function ChatRoom({ conversationId, user, partnerId, onBack }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const lastClearAt = useRef(null);

  useEffect(() => {
    let active = true;

    const channel = supabase
      .channel(`chat-${conversationId}`)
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
          setMessages((current) => {
            if (current.some((item) => item.id === message.id)) return current;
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
      .subscribe(async (status) => {
        if (!active) return;

        if (status === "SUBSCRIBED") {
          setConnected(true);
          const [messagesResult, conversationResult] = await Promise.all([
            supabase
              .from("messages")
              .select("id, conversation_id, sender_id, body, created_at")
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
              );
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
          setError(
            "Koneksi realtime gagal. Periksa pengaturan Realtime dan policy RLS Supabase.",
          );
        } else if (status === "CLOSED") {
          setConnected(false);
        }
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [conversationId]);

  async function sendMessage(event) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || sending || clearing) return;

    setSending(true);
    setError("");
    const { error: sendError } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      sender_id: user.id,
      body,
    });

    if (sendError) {
      setError(`Pesan gagal dikirim: ${sendError.message}`);
    } else {
      setDraft("");
    }
    setSending(false);
  }

  async function clearChat() {
    const confirmed = window.confirm(
      "Hapus semua pesan di percakapan ini untuk kalian berdua? Tindakan ini tidak dapat dibatalkan.",
    );
    if (!confirmed) return;

    setClearing(true);
    setError("");
    const { data: clearAt, error: clearError } = await supabase.rpc(
      "clear_conversation_messages",
      { target_conversation_id: conversationId },
    );

    if (clearError) {
      setError(`Gagal menghapus pesan: ${clearError.message}`);
    } else {
      lastClearAt.current = clearAt;
      setMessages([]);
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
            <h2>Beloved Blue</h2>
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
          <span className={styles.chatId}>ID: {partnerId.slice(0, 8)}…</span>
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
                <p>{message.body}</p>
                <time dateTime={message.created_at}>
                  {new Date(message.created_at).toLocaleTimeString("id-ID", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
              </div>
            </article>
          );
        })}
      </div>

      {error && <p className={styles.errorBanner}>{error}</p>}

      <form className={styles.composer} onSubmit={sendMessage}>
        <input
          aria-label="Tulis pesan"
          autoComplete="off"
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Tulis pesan..."
          value={draft}
        />
        <button disabled={!draft.trim() || sending || clearing} type="submit">
          {sending ? "Mengirim..." : "Kirim"}
          <span aria-hidden="true">↗</span>
        </button>
      </form>
      <p className={styles.encryptionNote}>
        Pesan tersimpan di database Supabase dan hanya dapat diakses peserta
        percakapan sesuai policy RLS.
      </p>
    </section>
  );
}

export default function Home() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (_event === "SIGNED_OUT") setConversationId("");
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

  async function handleAuth(event) {
    event.preventDefault();
    setWorking(true);
    setError("");
    setNotice("");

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

  async function startConversation(event) {
    event.preventDefault();
    const otherUserId = partnerId.trim();
    if (!UUID_PATTERN.test(otherUserId)) {
      setError("Masukkan UUID pengguna yang valid.");
      return;
    }
    if (otherUserId === user.id) {
      setError("Masukkan UUID pengguna lain, bukan UUID akun Anda sendiri.");
      return;
    }

    setWorking(true);
    setError("");
    setNotice("");

    const firstLookup = await supabase
      .from("conversations")
      .select("id")
      .eq("user_1_id", user.id)
      .eq("user_2_id", otherUserId)
      .maybeSingle();

    if (firstLookup.error) {
      setError(`Gagal mencari percakapan: ${firstLookup.error.message}`);
      setWorking(false);
      return;
    }

    let foundConversation = firstLookup.data;
    if (!foundConversation) {
      const reverseLookup = await supabase
        .from("conversations")
        .select("id")
        .eq("user_1_id", otherUserId)
        .eq("user_2_id", user.id)
        .maybeSingle();

      if (reverseLookup.error) {
        setError(`Gagal mencari percakapan: ${reverseLookup.error.message}`);
        setWorking(false);
        return;
      }
      foundConversation = reverseLookup.data;
    }

    if (!foundConversation) {
      const created = await supabase
        .from("conversations")
        .insert({ user_1_id: user.id, user_2_id: otherUserId })
        .select("id")
        .single();

      if (created.error) {
        setError(`Gagal membuat percakapan: ${created.error.message}`);
        setWorking(false);
        return;
      }
      foundConversation = created.data;
    }

    setConversationId(foundConversation.id);
    setWorking(false);
  }

  async function copyUserId() {
    try {
      await navigator.clipboard.writeText(user.id);
      setNotice("UUID berhasil disalin. Bagikan kepada teman chat Anda.");
    } catch {
      setError("Tidak dapat menyalin UUID. Silakan salin secara manual.");
    }
  }

  async function signOut() {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(signOutError.message);
  }

  if (checkingSession) {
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
            <span>Beloved Blue</span>
          </Link>
          <div className={styles.headerCaption}>
            <span className={styles.headerDot} />
            RUANG KECIL UNTUK BERBAGI CERITA
          </div>
          {user ? (
            <button className={styles.signOutButton} onClick={signOut}>
              Keluar
            </button>
          ) : (
            <span className={styles.headerLock}>PRIBADI · REALTIME</span>
          )}
        </header>

        <section className={styles.hero}>
          <div className={styles.eyebrow}>
            <span>✳</span> SATU RUANG, DUA ORANG
          </div>
          <h1>
            Obrolan yang
            <br />
            terasa <em>lebih dekat.</em>
          </h1>
          <p>
            Ruang sederhana untuk bercakap berdua, kapan saja. Pesan baru hadir
            langsung tanpa perlu memuat ulang.
          </p>
        </section>

        {error && !conversationId && (
          <p className={styles.errorBanner} role="alert">
            {error}
          </p>
        )}
        {notice && !conversationId && (
          <p className={styles.noticeBanner} role="status">
            {notice}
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
              <span>02 — TEMAN</span>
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
            partnerId={partnerId.trim()}
            user={user}
          />
        ) : (
          <section className={styles.startCard}>
            <div className={styles.cardHeading}>
              <div>
                <span className={styles.stepLabel}>LANGKAH 02</span>
                <h2>Undang satu orang</h2>
              </div>
              <span className={styles.headingIcon}>02</span>
            </div>
            <p className={styles.startDescription}>
              Bagikan ID Anda kepada teman. Minta ID mereka, lalu masukkan di
              bawah untuk membuka ruang chat.
            </p>

            <div className={styles.idBox}>
              <div>
                <span>ID ANDA</span>
                <code>{user.id}</code>
              </div>
              <button onClick={copyUserId} type="button">
                Salin ID
              </button>
            </div>

            <form className={styles.partnerForm} onSubmit={startConversation}>
              <label htmlFor="partner-id">ID teman (UUID)</label>
              <div className={styles.partnerInputRow}>
                <input
                  autoCapitalize="off"
                  autoComplete="off"
                  id="partner-id"
                  onChange={(event) => setPartnerId(event.target.value)}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  spellCheck="false"
                  value={partnerId}
                />
                <button
                  className={styles.primaryButton}
                  disabled={working || !partnerId.trim()}
                  type="submit"
                >
                  {working ? "Membuka..." : "Buka chat"}
                  <span aria-hidden="true">↗</span>
                </button>
              </div>
            </form>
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
          <span>Beloved Blue © 2026</span>
          <span>DIBUAT UNTUK PERCAKAPAN YANG BERARTI</span>
          <span>SUPABASE REALTIME</span>
        </footer>
      </div>
    </main>
  );
}

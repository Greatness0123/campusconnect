"use client";

import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellRing,
  Check,
  Download,
  FileText,
  Lock,
  Megaphone,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppHeader } from "@/components/app-header";
import { PwaInstallBanner } from "@/components/pwa-install-banner";
import { MAX_ANNOUNCEMENT_LENGTH, parseAnnouncementMessages } from "@/lib/announcement";
import { DEMO_ORDERS_KEY, type DemoOrder, type DemoOrderDocument, readDemoOrders } from "@/lib/demo-orders";
import { getPlacedOrderDraft } from "@/lib/order-draft";
import {
  supabase,
  isSupabaseConfigured,
  getDocumentSignedUrl,
  type OrderRecord,
  type OrderDocumentRecord,
} from "@/lib/supabase";

type OrderFilter = "Active" | "Ready" | "Completed";
type AnnouncementMode = "static" | "motion";

const TOKEN_KEY = "campusprints:ccadmin-token";

function formatNaira(amount: number) {
  return `₦${Number(amount).toLocaleString("en-NG")}`;
}

// Simple browser audio chime for new incoming orders
function playAlertChime() {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15); // A5
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
  } catch {
    // Audio context may require interaction first
  }
}

async function notifyNewOrder(title: string, body: string) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const options = {
      body,
      icon: "/icononly.png",
      badge: "/pwa-192.png",
      tag: "campusprints-new-order",
      data: { url: "/ccadmin" },
    };

    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.showNotification(title, options);
      return;
    }

    new Notification(title, options);
  } catch {
    // Notifications unavailable
  }
}

function enrichOrderDocuments(order: DemoOrder): DemoOrder {
  const placedDraft = getPlacedOrderDraft(order.id);
  const enrichedDocs = order.documents.map((doc, idx) => {
    const draftFile =
      placedDraft?.files.find((f) => f.file?.name === doc.name) ||
      placedDraft?.files[idx];

    const colorMode =
      doc.colorMode ||
      (draftFile?.colorMode
        ? draftFile.colorMode === "keep"
          ? "Colour"
          : "Black & white"
        : undefined);

    const sides =
      doc.sides ||
      (draftFile?.sides
        ? draftFile.sides === "duplex"
          ? "Front & back"
          : "Single-sided"
        : undefined);

    const stapling =
      doc.stapling ||
      (draftFile?.stapled !== undefined
        ? draftFile.stapled
          ? "Stapled"
          : "No stapling"
        : undefined);

    const binding =
      doc.binding ||
      (draftFile?.bound !== undefined
        ? draftFile.bound
          ? "Binding added"
          : "No binding"
        : undefined);

    const pageSelection =
      doc.pageSelection ||
      (draftFile?.pageSelection && draftFile.pageSelection !== "all"
        ? draftFile.pageSelection
        : undefined);

    const copies = doc.copies || draftFile?.copies || 1;

    return {
      ...doc,
      colorMode,
      sides,
      stapling,
      binding,
      pageSelection,
      copies,
    };
  });

  return { ...order, documents: enrichedDocs };
}

function ExpressDeliveryTimer({ createdAt }: { createdAt: string }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const createdTime = new Date(createdAt).getTime();
  if (Number.isNaN(createdTime)) return null;

  const deadline = createdTime + 30 * 60 * 1000;
  const diffMs = deadline - now;
  const isOverdue = diffMs < 0;

  const totalSeconds = Math.floor(Math.abs(diffMs) / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  const formatted = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

  return (
    <div
      className={`admin-express-timer ${isOverdue ? "is-overdue" : ""}`}
      title={isOverdue ? "Express delivery deadline exceeded (overdue)" : "30-minute express countdown"}
    >
      <span className="timer-countdown">
        {isOverdue ? `-${formatted}` : formatted}
      </span>
    </div>
  );
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function AdminPage() {
  // --- Access gate (verified server-side; passphrase never in this bundle) ---
  const [authState, setAuthState] = useState<"checking" | "locked" | "unlocked">("checking");
  const [passphrase, setPassphrase] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  // --- Notifications ---
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | "unsupported">("default");
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushLoading, setPushLoading] = useState(false);
  const [testPushStatus, setTestPushStatus] = useState<string | null>(null);

  const [orders, setOrders] = useState<DemoOrder[]>([]);
  const [totalOrderCount, setTotalOrderCount] = useState<number | null>(null);
  const [orderLoadError, setOrderLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<OrderFilter>("Active");
  const [newOrderAlert, setNewOrderAlert] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [announcementEnabled, setAnnouncementEnabled] = useState(false);
  const [announcementMessages, setAnnouncementMessages] = useState<string[]>([""]);
  const [announcementMode, setAnnouncementMode] = useState<AnnouncementMode>("static");
  const [announcementLoading, setAnnouncementLoading] = useState(false);
  const [announcementSaving, setAnnouncementSaving] = useState(false);
  const [announcementStatus, setAnnouncementStatus] = useState<string | null>(null);
  const [announcementModalOpen, setAnnouncementModalOpen] = useState(false);
  const [promoEnabled, setPromoEnabled] = useState(false);
  const [promoCode, setPromoCode] = useState("");
  const [promoDiscountPercent, setPromoDiscountPercent] = useState("50");
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoSaving, setPromoSaving] = useState(false);
  const [promoStatus, setPromoStatus] = useState<string | null>(null);
  const [promoModalOpen, setPromoModalOpen] = useState(false);

  // Verify an existing session token against the server on mount.
  useEffect(() => {
    let cancelled = false;
    async function verify() {
      let token: string | null = null;
      try {
        token = sessionStorage.getItem(TOKEN_KEY);
      } catch {
        token = null;
      }
      if (!token) {
        if (!cancelled) setAuthState("locked");
        return;
      }
      try {
        const res = await fetch(`/api/ccadmin-auth?token=${encodeURIComponent(token)}`);
        const data = (await res.json()) as { valid?: boolean };
        if (cancelled) return;
        if (data.valid) {
          setAuthState("unlocked");
        } else {
          sessionStorage.removeItem(TOKEN_KEY);
          setAuthState("locked");
        }
      } catch {
        if (!cancelled) setAuthState("locked");
      }
    }
    void verify();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (authState !== "unlocked") return;
    let active = true;

    fetch("/api/student-announcement", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load announcement settings.");
        return (await response.json()) as {
          enabled: boolean;
          message: string;
          messages?: string[];
          mode: AnnouncementMode;
        };
      })
      .then((settings) => {
        if (!active) return;
        const msgs =
          Array.isArray(settings.messages) && settings.messages.length > 0
            ? settings.messages
            : parseAnnouncementMessages(settings.message);
        setAnnouncementEnabled(settings.enabled);
        setAnnouncementMessages(msgs.length > 0 ? msgs : [""]);
        setAnnouncementMode(settings.mode);
      })
      .catch((error: unknown) => {
        if (active) {
          setAnnouncementStatus(
            error instanceof Error ? error.message : "Could not load announcement settings."
          );
        }
      })
      .finally(() => {
        if (active) setAnnouncementLoading(false);
      });

    setAnnouncementLoading(true);
    return () => {
      active = false;
    };
  }, [authState]);

  useEffect(() => {
    if (authState !== "unlocked") return;
    let active = true;

    async function loadPromoSettings() {
      setPromoLoading(true);
      try {
        const token = sessionStorage.getItem(TOKEN_KEY);
        if (!token) throw new Error("Admin session expired. Unlock the console again.");
        const response = await fetch("/api/promo-settings?admin=1", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        const settings = (await response.json()) as {
          enabled?: boolean;
          code?: string;
          discountPercent?: number;
          error?: string;
        };
        if (!response.ok) throw new Error(settings.error || "Could not load promo settings.");
        if (!active) return;
        setPromoEnabled(settings.enabled === true);
        setPromoCode(settings.code ?? "");
        setPromoDiscountPercent(String(settings.discountPercent ?? 50));
      } catch (error) {
        if (active) {
          setPromoStatus(error instanceof Error ? error.message : "Could not load promo settings.");
        }
      } finally {
        if (active) setPromoLoading(false);
      }
    }

    void loadPromoSettings();
    return () => {
      active = false;
    };
  }, [authState]);

  useEffect(() => {
    if (!announcementModalOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAnnouncementModalOpen(false);
        setPromoModalOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [announcementModalOpen, promoModalOpen]);

  // Track notification permission and Web Push subscription once unlocked.
  useEffect(() => {
    if (authState !== "unlocked") return;
    if (typeof Notification === "undefined") {
      setNotifPermission("unsupported");
      return;
    }
    setNotifPermission(Notification.permission);

    async function checkExistingPush() {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (!sub) return;

        // Verify the browser's subscription uses the server's current VAPID key
        const keyRes = await fetch("/api/push/vapid-public-key");
        const { publicKey } = (await keyRes.json()) as { publicKey: string };
        const expectedKey = urlBase64ToUint8Array(publicKey);
        const existingKeyBuf = sub.options?.applicationServerKey;
        let keyMatches = true;
        if (existingKeyBuf) {
          const existingKey = new Uint8Array(existingKeyBuf);
          keyMatches =
            existingKey.length === expectedKey.length &&
            existingKey.every((byte, idx) => byte === expectedKey[idx]);
        }

        if (!keyMatches) {
          await sub.unsubscribe();
          setPushSubscribed(false);
          return;
        }

        const saveRes = await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscription: sub.toJSON() }),
        });
        const saveData = (await saveRes.json()) as { ok?: boolean };
        if (saveData.ok) {
          setPushSubscribed(true);
        }
      } catch {
        // ignore
      }
    }
    void checkExistingPush();
  }, [authState]);

  // Swap the page manifest so "Add to Home Screen" installs to /ccadmin, not /.
  useEffect(() => {
    const existing = document.querySelector<HTMLLinkElement>("link[rel='manifest']");
    const prev = existing?.href ?? null;
    if (existing) {
      existing.href = "/api/manifest-admin";
    } else {
      const link = document.createElement("link");
      link.rel = "manifest";
      link.href = "/api/manifest-admin";
      document.head.appendChild(link);
    }
    return () => {
      // Restore original manifest when navigating away
      const el = document.querySelector<HTMLLinkElement>("link[rel='manifest']");
      if (el && prev) el.href = prev;
    };
  }, []);

  async function submitPassphrase(event: React.FormEvent) {
    event.preventDefault();
    if (verifying) return;
    setVerifying(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/ccadmin-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: passphrase }),
      });
      const data = (await res.json()) as { ok?: boolean; token?: string; error?: string };
      if (data.ok && data.token) {
        sessionStorage.setItem(TOKEN_KEY, data.token);
        setPassphrase("");
        setAuthState("unlocked");
      } else {
        setAuthError(data.error || "Incorrect passphrase.");
      }
    } catch {
      setAuthError("Could not verify passphrase. Check your connection.");
    } finally {
      setVerifying(false);
    }
  }

  async function saveStudentAnnouncement() {
    if (announcementSaving) return;
    setAnnouncementSaving(true);
    setAnnouncementStatus(null);
    try {
      const token = sessionStorage.getItem(TOKEN_KEY);
      if (!token) throw new Error("Admin session expired. Unlock the console again.");
      const messages = announcementMessages
        .map((msg) => msg.trim())
        .filter(Boolean);
      const response = await fetch("/api/student-announcement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          enabled: announcementEnabled,
          messages,
          mode: announcementMode,
        }),
      });
      const result = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Could not save announcement settings.");
      }
      setAnnouncementStatus("Saved. Student pages will show the update shortly.");
    } catch (error) {
      setAnnouncementStatus(
        error instanceof Error ? error.message : "Could not save announcement settings."
      );
    } finally {
      setAnnouncementSaving(false);
    }
  }

  async function savePromoSettings() {
    if (promoSaving) return;
    setPromoSaving(true);
    setPromoStatus(null);
    try {
      const token = sessionStorage.getItem(TOKEN_KEY);
      if (!token) throw new Error("Admin session expired. Unlock the console again.");
      const response = await fetch("/api/promo-settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          enabled: true,
          code: promoCode,
          discountPercent: Number(promoDiscountPercent),
        }),
      });
      const result = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Could not save promo settings.");
      }
      setPromoEnabled(true);
      setPromoCode(promoCode.trim().toUpperCase());
      setPromoStatus("Promo settings saved.");
    } catch (error) {
      setPromoStatus(error instanceof Error ? error.message : "Could not save promo settings.");
    } finally {
      setPromoSaving(false);
    }
  }

  async function enablePushNotifications() {
    if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) {
      setTestPushStatus("❌ Push notifications are not supported on this browser.");
      return;
    }
    setPushLoading(true);
    setTestPushStatus(null);
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
      if (result !== "granted") {
        setTestPushStatus("⚠️ Notification permission was not granted. Please enable notifications in browser settings.");
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      const existingSub = await reg.pushManager.getSubscription();
      if (existingSub) {
        // Always unsubscribe stale browser subscription so we bind to the current VAPID key
        await existingSub.unsubscribe();
      }

      const keyRes = await fetch("/api/push/vapid-public-key");
      const { publicKey } = (await keyRes.json()) as { publicKey: string };
      const appKey = urlBase64ToUint8Array(publicKey);

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appKey,
      });

      const saveRes = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
      const saveData = (await saveRes.json()) as { ok?: boolean; error?: string };
      if (!saveData.ok) {
        console.warn("[push] Server could not save subscription:", saveData.error);
        setPushSubscribed(false);
        setTestPushStatus(`❌ Could not register device in database: ${saveData.error ?? "unknown error"}`);
        return;
      }

      setPushSubscribed(true);
      setTestPushStatus("✅ Device registered for background alerts!");
      setTimeout(() => setTestPushStatus(null), 4000);
      playAlertChime();
    } catch (err) {
      console.error("Push subscribe error:", err);
      const msg = err instanceof Error ? err.message : "Failed to activate push notifications.";
      setPushSubscribed(false);
      setTestPushStatus(`❌ ${msg}`);
    } finally {
      setPushLoading(false);
    }
  }

  async function sendTestPush() {
    setTestPushStatus("Sending test alert…");
    try {
      const res = await fetch("/api/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Test Alert 🔔",
          body: "Persistent Web Push is active! Orders will alert your phone even when this site is closed.",
          url: "/ccadmin",
        }),
      });
      const data = await res.json() as {
        ok?: boolean;
        delivered?: number;
        failed?: number;
        total?: number;
        error?: string;
        errors?: { endpoint: string; statusCode?: number; message?: string }[];
      };
      if (data.ok) {
        if (data.total === 0) {
          setTestPushStatus("⚠️ 0 devices in DBrun the SQL migration in Supabase & add SUPABASE_SERVICE_ROLE_KEY to Vercel env vars, then re-enable alerts.");
        } else if ((data.delivered ?? 0) === 0 && (data.total ?? 0) > 0) {
          // All sends failedlikely VAPID key mismatch (401/403) or stale subscriptions
          const firstErr = data.errors?.[0];
          const code = firstErr?.statusCode;
          const isVapid = code === 401 || code === 403;
          const isGone = code === 404 || code === 410;
          if (isVapid || isGone) {
            if ("serviceWorker" in navigator) {
              try {
                const reg = await navigator.serviceWorker.ready;
                const staleSub = await reg.pushManager.getSubscription();
                if (staleSub) await staleSub.unsubscribe();
              } catch {
                // ignore
              }
            }
            setPushSubscribed(false);
            setTestPushStatus(
              `⚠️ All ${data.total} subscription(s) rejected (HTTP ${code}${isVapid ? "VAPID key mismatch" : "subscriptions expired"}). Stale entries purged. Please click "Enable Alerts" again to re-subscribe.`
            );
          } else {
            setTestPushStatus(
              `❌ Sent to 0/${data.total}error ${code ?? "unknown"}: ${firstErr?.message?.slice(0, 120) ?? "check Vercel logs"}`
            );
          }
        } else {
          setTestPushStatus(`✅ Sent to ${data.delivered}/${data.total} device(s)! Check your screen.`);
          setTimeout(() => setTestPushStatus(null), 6000);
        }
      } else {
        setTestPushStatus(`❌ Failed: ${data.error ?? "unknown error"}`);
      }
    } catch {
      setTestPushStatus("Network error sending test alert.");
    }
  }

  const fetchOrders = useCallback(async () => {
    // 1. If Supabase is connected, fetch live orders from database
    if (supabase && isSupabaseConfigured) {
      try {
        const { data: dbOrders, error, count } = await supabase
          .from("orders")
          .select("*, order_documents(*)", { count: "exact" })
          .order("created_at", { ascending: false });

        if (error) throw error;
        if (dbOrders) {
          const mapped: DemoOrder[] = dbOrders.map((o) => {
            const rawDocs = (o.order_documents || []).map((d: OrderDocumentRecord) => {
              let parsedSpec: Partial<DemoOrderDocument> = {};
              if (d.selected_pages && d.selected_pages.startsWith("{")) {
                try {
                  const parsed = JSON.parse(d.selected_pages);
                  parsedSpec = {
                    colorMode: parsed.colorMode,
                    sides: parsed.sides,
                    stapling: parsed.stapling,
                    binding: parsed.binding,
                    pageSelection: parsed.selection,
                    copies: parsed.copies,
                  };
                } catch {
                  // ignore
                }
              }

              return {
                name: d.file_name,
                pages: d.total_pages,
                selectedPages: d.selected_pages === "all" ? [] : [1],
                copies: parsedSpec.copies || o.copies || 1,
                filePath: d.file_path,
                colorMode: parsedSpec.colorMode || (d.color_pages > 0 ? "Colour" : "Black & white"),
                sides: parsedSpec.sides || o.sides,
                stapling: parsedSpec.stapling || o.stapling,
                binding: parsedSpec.binding || o.binding,
                pageSelection: parsedSpec.pageSelection || (d.selected_pages !== "all" ? d.selected_pages : undefined),
              };
            });

            return enrichOrderDocuments({
              id: o.id,
              customer: o.customer_name,
              createdAt: o.created_at,
              status: o.status as DemoOrder["status"],
              total: o.total_amount,
              promoCode: o.promo_code ?? undefined,
              promoDiscountPercent: o.promo_discount_percent ?? undefined,
              area: o.pickup_area,
              location: o.pickup_location,
              fulfilment:
                o.delivery_option === "standard" || o.delivery_option === "express"
                  ? o.delivery_option
                  : "collection",
              printMode: o.print_mode,
              sides: o.sides,
              stapling: o.stapling,
              binding: o.binding,
              paymentReceiptPath: o.payment_receipt_path ?? undefined,
              documents: rawDocs,
            });
          });
          setOrders(mapped);
          setTotalOrderCount(count ?? dbOrders.length);
          setOrderLoadError(null);
          return;
        }
      } catch (err) {
        console.warn("Failed to fetch from Supabase:", err);
        setOrders([]);
        setTotalOrderCount(null);
        setOrderLoadError("Could not load orders from the database. Check the connection and try again.");
        return;
      }
    }

    // 2. Fallback to localStorage orders
    const demoOrders = readDemoOrders().map(enrichOrderDocuments);
    setOrders(demoOrders);
    setTotalOrderCount(demoOrders.length);
    setOrderLoadError(null);
  }, []);

  // Load + subscribe to live orders only after the gate is unlocked.
  useEffect(() => {
    if (authState !== "unlocked") return;

    void fetchOrders();

    // Setup Supabase Realtime subscription
    let channel: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;
    if (supabase && isSupabaseConfigured) {
      channel = supabase
        .channel("admin-orders-stream")
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "orders" },
          (payload) => {
            playAlertChime();
            const newOrder = payload.new as OrderRecord;
            notifyNewOrder(
              "New print order",
              `Order ${newOrder.id} from ${newOrder.customer_name} just came in.`
            );
            setNewOrderAlert(`New order ${newOrder.id} from ${newOrder.customer_name}!`);
            void fetchOrders();
          }
        )
        .subscribe();
    }

    // Fallback polling every 4 seconds for local/demo storage
    const interval = window.setInterval(fetchOrders, 4000);
    window.addEventListener("storage", fetchOrders);

    return () => {
      if (channel && supabase) {
        void supabase.removeChannel(channel);
      }
      window.clearInterval(interval);
      window.removeEventListener("storage", fetchOrders);
    };
  }, [authState, fetchOrders]);

  async function changeStatus(id: string, status: DemoOrder["status"]) {
    if (pendingId) return; // prevent double-fire
    setPendingId(id);
    setStatusError(null);
    try {
      if (supabase && isSupabaseConfigured) {
        const { data, error } = await supabase
          .from("orders")
          .update({ status })
          .eq("id", id)
          .select("id")
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("The order was not found in the database.");
        setOrders((current) =>
          current.map((order) => (order.id === id ? { ...order, status } : order))
        );
        return;
      }

      // Fallback: localStorage
      const updated = orders.map((order) => (order.id === id ? { ...order, status } : order));
      setOrders(updated);
      localStorage.setItem(DEMO_ORDERS_KEY, JSON.stringify(updated));
    } catch (err) {
      console.warn("Failed to update status in Supabase:", err);
      setStatusError(
        err instanceof Error ? `Status update failed: ${err.message}` : "Status update failed. Check the connection and try again."
      );
    } finally {
      setPendingId(null);
    }
  }

  async function fetchDocument(docName: string, filePath?: string) {
    if (!filePath || !supabase || !isSupabaseConfigured) {
      alert(`Document "${docName}" preview/download is available when Supabase Storage is configured.`);
      return;
    }

    setDownloadingId(filePath);
    const signedUrl = await getDocumentSignedUrl(filePath);
    setDownloadingId(null);

    if (signedUrl) {
      window.open(signedUrl, "_blank");
    } else {
      alert("Could not generate download URL for this document. It may have expired or not yet uploaded.");
    }
  }

  // --- Locked: password screen (no admin data is loaded or rendered) ---
  if (authState === "checking") {
    return (
      <main className="admin-shell">
        <AppHeader compact />
        <div className="auth-gate">
          <p className="setting-desc">Verifying access…</p>
        </div>
      </main>
    );
  }

  if (authState === "locked") {
    return (
      <main className="admin-shell">
        <AppHeader compact />
        <div className="auth-gate">
          <form className="auth-card" onSubmit={submitPassphrase}>
            <div className="auth-icon">
              <Lock size={20} />
            </div>
            <p className="welcome-eyebrow">RESTRICTED</p>
            <h1 className="auth-title">Operator Console</h1>
            <p className="auth-subtitle">Enter the operator passphrase to continue.</p>
            <input
              className="pill-input auth-input"
              type="password"
              autoComplete="current-password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              placeholder="Passphrase"
              autoFocus
            />
            {authError && <p className="auth-error">{authError}</p>}
            <button className="pill-button" type="submit" disabled={verifying || !passphrase}>
              {verifying ? "Verifying…" : "Unlock console"}
            </button>
            <Link className="auth-back" href="/">
              <ArrowLeft size={13} /> Back to student view
            </Link>
          </form>
        </div>
      </main>
    );
  }

  const activeOrders = orders.filter((order) => order.status !== "Completed");
  const visibleOrders =
    filter === "Active"
      ? activeOrders
      : orders.filter((o) => o.status === filter);
  const newCount = orders.filter((o) => o.status === "New").length;
  const printingCount = orders.filter((o) => o.status === "Printing").length;
  const readyCount = orders.filter((o) => o.status === "Ready").length;
  const unpaidCount = orders.filter((o) => o.status === "Payment Not Received" || o.paymentNotReceived).length;
  const totalRevenue = activeOrders.reduce((sum, order) => sum + (order.total || 0), 0);

  return (
    <main className="admin-shell">
      <AppHeader showOrders={false} />
      <PwaInstallBanner variant="admin" />

      <div className="admin-container">
        {/* Header Row */}
        <div className="admin-header-row">
          <div>
            {/* <p className="welcome-eyebrow" style={{ margin: "0 0 6px" }}>
              CAMPUS PRINTS · PRINT OPERATOR CONSOLE
            </p> */}
            <h1>
              Print Queue
              {/* <span className="admin-badge-count">{orders.length}</span> */}
            </h1>
            {/* <p className="setting-desc">
              Real-time incoming print requests and customer document fetching.
            </p> */}
          </div>

          <div style={{ display: "flex", gap: 10 }}>
            <button
              className="admin-icon-button"
              type="button"
              onClick={() => setPromoModalOpen(true)}
              aria-label="Manage promo code"
              title="Manage promo code"
            >
              <Tag size={17} />
            </button>
            <button
              className="admin-icon-button"
              type="button"
              onClick={() => setAnnouncementModalOpen(true)}
              aria-label="Manage student announcement"
              title="Manage student announcement"
            >
              <Megaphone size={17} />
            </button>
            <Link className="admin-action-btn primary" href="/">
              <ArrowLeft size={14} /> Student View
            </Link>
          </div>
        </div>

        {/* Persistent Web Push Notification Card (admin only) */}
        <div className={`admin-push-card${pushSubscribed ? " is-active" : ""}`}>
          <div className="admin-push-card-main">
            <div className="admin-push-card-icon-wrap">
              <BellRing size={18} />
            </div>
            <div className="admin-push-card-content">
              <div className="admin-push-card-header">
                <h3 className="admin-push-card-title">
                  {pushSubscribed ? "Background Alerts Active" : "Background Notifications"}
                </h3>
                <span className={`admin-push-card-badge${pushSubscribed ? " success" : " muted"}`}>
                  {pushSubscribed ? "Live" : "Off"}
                </span>
              </div>
              <p className="admin-push-card-desc">
                {pushSubscribed
                  ? "This device will receive alerts even when this site is fully closed."
                  : notifPermission === "denied"
                  ? "Notifications blockedallow them in browser site settings."
                  : notifPermission === "unsupported"
                  ? "This browser does not support Web Push notifications."
                  : "Get instant alerts on this device when orders arrive even when the site is closed. iPhone/iPad: Add to Home Screen first."}
              </p>
              {testPushStatus && (
                <div className="admin-push-card-status">
                  <Bell size={12} /> {testPushStatus}
                </div>
              )}
            </div>
          </div>
          <div className="admin-push-card-actions">
            {pushSubscribed ? (
              <button
                className="admin-action-btn admin-push-action-btn"
                type="button"
                onClick={sendTestPush}
                title="Send a test notification"
              >
                <Bell size={13} /> Send Test Alert
              </button>
            ) : (
              <button
                className="admin-action-btn primary admin-push-action-btn"
                type="button"
                onClick={enablePushNotifications}
                disabled={pushLoading || notifPermission === "denied"}
              >
                <Bell size={13} /> {pushLoading ? "Activating…" : "Enable Alerts"}
              </button>
            )}
          </div>
        </div>

        {announcementModalOpen && (
          <div
            className="admin-announcement-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setAnnouncementModalOpen(false);
            }}
          >
        <section
          className="admin-announcement-card admin-announcement-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="student-announcement-title"
        >
          <div className="admin-announcement-heading">
            <div className="admin-announcement-icon"><Megaphone size={18} /></div>
            <div>
              <h2 id="student-announcement-title">Student announcement</h2>
              <p>Saving turns this on across student pages.</p>
            </div>
            <button
              className="admin-icon-button admin-announcement-close"
              type="button"
              onClick={() => setAnnouncementModalOpen(false)}
              aria-label="Close announcement settings"
              title="Close"
            >
              <X size={17} />
            </button>
          </div>

          <label className="admin-announcement-toggle">
            <input
              className="admin-toggle-input"
              type="checkbox"
              checked={announcementEnabled}
              onChange={(event) => setAnnouncementEnabled(event.target.checked)}
              disabled={announcementLoading || announcementSaving}
            />
            <span className="admin-toggle-track" aria-hidden="true"><span /></span>
            <span>Show announcement</span>
          </label>

          <div className="admin-announcement-messages">
            {announcementMessages.map((msg, index) => (
              <div key={index} className="admin-announcement-message-item">
                <div className="admin-announcement-message-head">
                  <label
                    className="admin-announcement-label"
                    htmlFor={`student-announcement-message-${index}`}
                  >
                    Message {index + 1}
                  </label>
                  <div className="admin-announcement-message-meta">
                    <span className="admin-announcement-count">
                      {msg.length}/{MAX_ANNOUNCEMENT_LENGTH}
                    </span>
                    {announcementMessages.length > 1 && (
                      <button
                        type="button"
                        className="admin-announcement-remove"
                        onClick={() =>
                          setAnnouncementMessages((prev) => prev.filter((_, i) => i !== index))
                        }
                        disabled={announcementLoading || announcementSaving}
                        aria-label={`Remove message ${index + 1}`}
                        title={`Remove message ${index + 1}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  id={`student-announcement-message-${index}`}
                  className="admin-announcement-input"
                  value={msg}
                  onChange={(event) => {
                    const value = event.target.value;
                    setAnnouncementMessages((prev) =>
                      prev.map((item, i) => (i === index ? value : item))
                    );
                  }}
                  maxLength={MAX_ANNOUNCEMENT_LENGTH}
                  placeholder={
                    index === 0
                      ? "e.g. Print desk closes at 6pm today."
                      : "Enter another announcement message…"
                  }
                  rows={2}
                  disabled={announcementLoading || announcementSaving}
                />
              </div>
            ))}

            <button
              type="button"
              className="admin-announcement-add-btn"
              onClick={() => setAnnouncementMessages((prev) => [...prev, ""])}
              disabled={announcementLoading || announcementSaving}
            >
              <Plus size={14} /> Add message
            </button>
          </div>

          <div className="admin-announcement-mode" role="group" aria-label="Announcement display style">
            <button
              type="button"
              aria-pressed={announcementMode === "static"}
              className={announcementMode === "static" ? "is-selected" : ""}
              onClick={() => setAnnouncementMode("static")}
              disabled={announcementLoading || announcementSaving}
            >
              Static
            </button>
            <button
              type="button"
              aria-pressed={announcementMode === "motion"}
              className={announcementMode === "motion" ? "is-selected" : ""}
              onClick={() => setAnnouncementMode("motion")}
              disabled={announcementLoading || announcementSaving}
            >
              Motion
            </button>
          </div>

          {/* Live Preview Box */}
          {(() => {
            const previewMessages = announcementMessages.map((m) => m.trim()).filter(Boolean);
            return (
              <div className="admin-announcement-preview-box">
                <div className="admin-announcement-preview-head">
                  <span>Live preview</span>
                  <span className={`admin-announcement-preview-pill${announcementEnabled ? "" : " is-off"}`}>
                    {!announcementEnabled
                      ? "Hidden (toggle off)"
                      : announcementMode === "motion"
                      ? `Motion · ${previewMessages.length || 0} message${previewMessages.length === 1 ? "" : "s"}`
                      : `Static · ${previewMessages.length || 0} message${previewMessages.length === 1 ? "" : "s"}`}
                  </span>
                </div>
                <div className="admin-announcement-preview-frame">
                  {previewMessages.length === 0 ? (
                    <p className="admin-announcement-preview-empty">
                      Type a message above to preview how students will see it.
                    </p>
                  ) : (
                    <div
                      className={`student-announcement is-preview${announcementEnabled ? "" : " is-dimmed"}`}
                      aria-hidden="true"
                    >
                      {announcementMode === "motion" ? (
                        <div className="student-announcement-viewport is-moving">
                          <div className="student-announcement-track">
                            {previewMessages.map((m, i) => (
                              <span key={`p-a-${i}`}>{m}</span>
                            ))}
                            {previewMessages.map((m, i) => (
                              <span key={`p-b-${i}`}>{m}</span>
                            ))}
                          </div>
                        </div>
                      ) : previewMessages.length > 1 ? (
                        <div className="student-announcement-static is-multi">
                          {previewMessages.map((m, i) => (
                            <span key={`p-s-${i}`}>{m}</span>
                          ))}
                        </div>
                      ) : (
                        <p className="student-announcement-static">{previewMessages[0]}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          <div className="admin-announcement-footer">
            <p role="status">{announcementStatus ?? "Saving updates the announcement for students."}</p>
            <button
              className="admin-action-btn primary"
              type="button"
              onClick={saveStudentAnnouncement}
              disabled={
                announcementLoading ||
                announcementSaving ||
                (announcementEnabled && announcementMessages.every((m) => !m.trim()))
              }
            >
              <Save size={14} /> {announcementSaving ? "Saving…" : "Save announcement"}
            </button>
          </div>
        </section>
          </div>
        )}

        {promoModalOpen && (
          <div
            className="admin-announcement-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setPromoModalOpen(false);
            }}
          >
            <section
              className="admin-announcement-card admin-announcement-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="promo-settings-title"
            >
              <div className="admin-announcement-heading">
                <div className="admin-announcement-icon"><Tag size={18} /></div>
                <div>
                  <h2 id="promo-settings-title">Promo code</h2>
                  <p>Saving turns this on for students.</p>
                </div>
                <button
                  className="admin-icon-button admin-announcement-close"
                  type="button"
                  onClick={() => setPromoModalOpen(false)}
                  aria-label="Close promo settings"
                  title="Close"
                >
                  <X size={17} />
                </button>
              </div>

              <label className="admin-announcement-toggle">
                <input
                  className="admin-toggle-input"
                  type="checkbox"
                  checked={promoEnabled}
                  onChange={(event) => setPromoEnabled(event.target.checked)}
                  disabled={promoLoading || promoSaving}
                />
                <span className="admin-toggle-track" aria-hidden="true"><span /></span>
                <span>Enable promo code for students</span>
              </label>

              <label className="admin-announcement-label" htmlFor="promo-code-value">
                Promo code
              </label>
              <input
                id="promo-code-value"
                className="admin-announcement-input"
                style={{ minHeight: 42, resize: "none", textTransform: "uppercase" }}
                value={promoCode}
                onChange={(event) => setPromoCode(event.target.value.toUpperCase())}
                placeholder="e.g. CAMPUS50"
                maxLength={32}
                disabled={promoLoading || promoSaving}
              />

              <label className="admin-announcement-label" htmlFor="promo-discount-percent">
                Discount percentage
              </label>
              <input
                id="promo-discount-percent"
                className="admin-announcement-input"
                style={{ minHeight: 42, resize: "none" }}
                type="number"
                min={1}
                max={100}
                step={1}
                value={promoDiscountPercent}
                onChange={(event) => setPromoDiscountPercent(event.target.value)}
                disabled={promoLoading || promoSaving}
              />

              <div className="admin-announcement-footer">
                <p role="status">{promoStatus ?? "Saving enables this promo for students."}</p>
                <button
                  className="admin-action-btn primary"
                  type="button"
                  onClick={savePromoSettings}
                  disabled={
                    promoLoading ||
                    promoSaving ||
                    !Number.isInteger(Number(promoDiscountPercent)) ||
                    Number(promoDiscountPercent) < 1 ||
                    Number(promoDiscountPercent) > 100 ||
                    !/^[A-Z0-9_-]{3,32}$/.test(promoCode.trim())
                  }
                >
                  <Save size={14} /> {promoSaving ? "Saving…" : "Save promo"}
                </button>
              </div>
            </section>
          </div>
        )}

        {/* Quick Stats */}
        <div className="admin-quick-stats">
          <div className="admin-stat-card highlight">
            <span className="stat-label">Total Orders</span>
            <span className="admin-stat-value">{totalOrderCount ?? "—"}</span>
            <span className="admin-stat-sub">
              {orderLoadError ? "Database unavailable" : isSupabaseConfigured ? "All database records" : "All local orders"}
            </span>
          </div>
          <div className="admin-stat-card">
            <span className="stat-label">New</span>
            <span className="admin-stat-value">{newCount}</span>
            <span className="admin-stat-sub">Awaiting action</span>
          </div>
          <div className="admin-stat-card">
            <span className="stat-label">Printing</span>
            <span className="admin-stat-value">{printingCount}</span>
            <span className="admin-stat-sub">In progress</span>
          </div>
          <div className="admin-stat-card accent-success">
            <span className="stat-label">Ready</span>
            <span className="admin-stat-value">{readyCount}</span>
            <span className="admin-stat-sub">Awaiting pickup</span>
          </div>
        </div>

        {/* Real-time Order Alert Banner */}
        {newOrderAlert && (
          <div
            className="admin-alert"
            style={{
              borderColor: "var(--text)",
              background: "var(--surface-raised)",
              marginBottom: 18,
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Bell size={18} />
              <strong style={{ margin: 0 }}>{newOrderAlert}</strong>
            </div>
            <button
              className="doc-close-btn"
              type="button"
              onClick={() => setNewOrderAlert(null)}
            >
              ×
            </button>
          </div>
        )}

        {statusError && (
          <div className="admin-alert" role="alert" style={{ marginBottom: 18 }}>
            <AlertCircle size={16} />
            <p>{statusError}</p>
          </div>
        )}

        {orderLoadError && (
          <div className="admin-alert" role="alert" style={{ marginBottom: 18 }}>
            <AlertCircle size={16} />
            <p>{orderLoadError}</p>
          </div>
        )}

        {/* Supabase status notice */}
        {/* <section className="admin-alert" style={{ marginBottom: 20 }}>
          <AlertCircle size={18} />
          <div>
            <strong>
              {isSupabaseConfigured ? "Supabase Live Synchronization Connected" : "Local Preview Queue Active"}
            </strong>
            <p>
              {isSupabaseConfigured
                ? "Listening for live orders and ready to fetch documents directly from Supabase Storage bucket."
                : "Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local to enable remote database storage and real-time alerts."}
            </p>
          </div>
        </section> */}

        {/* Filters */}
        <div className="admin-filters">
          {(["Active","Ready","Completed"] as const).map((item) => (
            <button
              key={item}
              className={`all-pages-pill ${filter === item ? "active" : ""}`}
              type="button"
              onClick={() => setFilter(item)}
            >
              {item}
              {item === "Active"
                ? ` (${activeOrders.length})`
                : ` (${orders.filter((o) => o.status === item).length})`}
            </button>
          ))}
        </div>

        {/* Orders Table */}
        <div className="admin-table-container">
          {visibleOrders.length === 0 ? (
            <div className="admin-empty">
              <FileText size={32} />
              <h2>No {filter === "Active" ? "active orders" : filter.toLowerCase()} in queue</h2>
              <p>When students submit print requests, they will appear here instantly.</p>
            </div>
          ) : (
            <table className="admin-data-table">
              <thead>
                <tr>
                  <th>Order / Time</th>
                  <th>Student &amp; Pickup</th>
                  <th colSpan={2} style={{ padding: 0 }}>
                    <div style={{ display: "grid", gridTemplateColumns: "minmax(180px, 1fr) 140px", gap: "0 24px", padding: "0 12px" }}>
                      <span>Documents to Print</span>
                      <span>Specifications</span>
                    </div>
                  </th>
                  <th>Estimate</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleOrders.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <strong>{order.id}</strong>
                      <small style={{ display: "block", color: "var(--muted)", marginTop: 4 }}>
                        {new Date(order.createdAt).toLocaleDateString("en-GB", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                        })}
                      </small>
                      <small style={{ display: "block", color: "var(--muted)", marginTop: 2 }}>
                        {new Date(order.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </small>
                      {order.fulfilment === "express" && order.status !== "Completed" && (
                        <ExpressDeliveryTimer createdAt={order.createdAt} />
                      )}
                    </td>
                    <td>
                      <strong>{order.customer}</strong>
                      <small style={{ display: "block", color: "var(--muted)", marginTop: 4 }}>
                        {order.area === "Other" ? order.location : `${order.area} · ${order.location}`}
                        {order.fulfilment && order.fulfilment !== "collection"
                          ? ` · ${order.fulfilment === "express" ? "Express" : "Standard"} delivery`
                          : ""}
                      </small>
                    </td>
                    <td colSpan={2}>
                      <div style={{ display: "grid", gap: 0 }}>
                        {order.documents.map((doc, idx) => {
                          const docColor = doc.colorMode || order.printMode;
                          const docSides = doc.sides || order.sides;
                          const docStapling = doc.stapling || order.stapling;
                          const docBinding = doc.binding || order.binding;
                          const docPages =
                            doc.pageSelection && doc.pageSelection !== "all"
                              ? `Pages: ${doc.pageSelection}`
                              : null;
                          const specs = [docColor, docSides, docStapling, docBinding, docPages].filter(Boolean) as string[];

                          return (
                            <div key={idx}>
                              {idx > 0 && (
                                <div style={{ height: 1, background: "var(--border-color, rgba(255,255,255,0.08))", margin: "8px 0" }} />
                              )}
                              {/* 2-column grid: doc info left, specs rightalways aligned */}
                              <div style={{ display: "grid", gridTemplateColumns: "minmax(180px, 1fr) 140px", gap: "0 24px", alignItems: "start" }}>
                                {/* Left: filename + fetch */}
                                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                  <div style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
                                    {order.documents.length > 1 && (
                                      <span style={{ color: "var(--accent, #6366f1)", fontSize: 11, fontWeight: 700, flexShrink: 0, marginTop: 2 }}>
                                        {idx + 1}.
                                      </span>
                                    )}
                                    <FileText size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                                    <span className="admin-document-name" title={doc.name} style={{ wordBreak: "break-word", lineHeight: 1.4 }}>
                                      {doc.name}
                                    </span>
                                    <small style={{ color: "var(--muted)", whiteSpace: "nowrap", flexShrink: 0, marginTop: 2 }}>
                                      ({doc.pages} {doc.pages === 1 ? "page" : "pages"} × {doc.copies} {doc.copies === 1 ? "copy" : "copies"})
                                    </small>
                                  </div>
                                  <button
                                    className="admin-action-btn"
                                    style={{ height: 26, padding: "0 10px", fontSize: 11, alignSelf: "flex-start" }}
                                    type="button"
                                    onClick={() =>
                                      fetchDocument(
                                        doc.name,
                                        (doc as unknown as { filePath?: string }).filePath
                                      )
                                    }
                                    title="Fetch document file to print"
                                  >
                                    <Download size={12} />
                                    {downloadingId === (doc as unknown as { filePath?: string }).filePath
                                      ? "Fetching…"
                                      : "Fetch"}
                                  </button>
                                </div>
                                {/* Right: specs stacked */}
                                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                                  {specs.map((spec, si) => (
                                    <span key={si} style={{ fontSize: 12, lineHeight: 1.4, whiteSpace: "nowrap" }}>{spec}</span>
                                  ))}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </td>
                    <td>
                      <strong>{formatNaira(order.total)}</strong>
                      {order.promoDiscountPercent ? (
                        <small style={{ display: "block", color: "var(--success)", marginTop: 4, fontWeight: 700 }}>
                          Promo {order.promoCode ? `(${order.promoCode}) ` : ""}· {order.promoDiscountPercent}% off
                        </small>
                      ) : null}
                      <small style={{ display: "block", color: "var(--muted)", marginTop: 4 }}>
                        Cash on pickup
                      </small>
                    </td>
                    <td>
                      <span className={`status-pill ${order.status === "Payment Not Received" ? "payment-unpaid" : order.status}`}>
                        {order.status}
                      </span>
                      {order.paymentReceiptPath && (
                        <button
                          className="admin-action-btn"
                          style={{ marginTop: 6, fontSize: 11, height: 24, padding: "0 8px", display: "flex", alignItems: "center", gap: 4 }}
                          type="button"
                          onClick={() => fetchDocument("Payment Receipt", order.paymentReceiptPath)}
                          title="View uploaded payment receipt"
                        >
                          {downloadingId === order.paymentReceiptPath
                            ? <RefreshCw size={11} className="admin-spin" />
                            : <Download size={11} />}
                          View Receipt
                        </button>
                      )}
                    </td>
                    <td>
                      <div className="admin-actions-cell">
                        {(order.status === "New" || order.status === "Payment Not Received" || order.status === "Printing") && (() => {
                          const isPending = pendingId === order.id;
                          return (
                            <button
                              className="admin-action-btn primary"
                              type="button"
                              disabled={isPending}
                              onClick={() => changeStatus(order.id, "Ready")}
                            >
                              {isPending
                                ? <RefreshCw size={13} className="admin-spin" />
                                : <Printer size={13} />}
                              {isPending ? "Saving…" : "Printed"}
                            </button>
                          );
                        })()}
                        {order.status === "Ready" && (() => {
                          const isPending = pendingId === order.id;
                          return (
                            <button
                              className="admin-action-btn primary"
                              type="button"
                              disabled={isPending}
                              onClick={() => changeStatus(order.id, "Completed")}
                            >
                              {isPending
                                ? <RefreshCw size={13} className="admin-spin" />
                                : <Check size={13} />}
                              {isPending ? "Saving…" : "Delivered"}
                            </button>
                          );
                        })()}
                        {order.status === "Completed" && (
                          <span className="admin-completed-action" style={{ fontSize: 12, color: "var(--success)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <Check size={14} /> Completed
                          </span>
                        )}

                        {/* Payment Not Received signal toggle */}
                        {/* {order.status !== "Completed" && (() => {
                          const isPending = pendingId === order.id;
                          return order.status === "Payment Not Received" ? (
                            <button
                              className="admin-action-btn subtle"
                              type="button"
                              disabled={isPending}
                              onClick={() => changeStatus(order.id, "New")}
                              title="Clear unpaid alert"
                            >
                              {isPending && <RefreshCw size={12} className="admin-spin" />}
                              {isPending ? "Clearing…" : "Clear Unpaid Alert"}
                            </button>
                          ) : (
                            <button
                              className="admin-action-btn admin-danger-btn"
                              type="button"
                              disabled={isPending}
                              onClick={() => changeStatus(order.id, "Payment Not Received")}
                              title="Send 'Payment not received' signal to student"
                            >
                              {isPending
                                ? <RefreshCw size={12} className="admin-spin" />
                                : <AlertTriangle size={12} />}
                              {isPending ? "Sending…" : "Payment Not Received"}
                            </button>
                          );
                        })()} */}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Revenue summary */}
        {orders.length > 0 && (
          <div style={{ marginTop: 16, textAlign: "right", fontSize: 12, color: "var(--muted)" }}>
            Estimated queue value:{" "}
            <strong style={{ color: "var(--text)", fontSize: 14 }}>{formatNaira(totalRevenue)}</strong>
          </div>
        )}
      </div>
    </main>
  );
}

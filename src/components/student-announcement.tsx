"use client";

import { X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseAnnouncementMessages } from "@/lib/announcement";

type Announcement = {
  enabled: boolean;
  message: string;
  messages?: string[];
  mode: "static" | "motion";
  updatedAt: string | null;
};

export function StudentAnnouncement() {
  const pathname = usePathname();
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [staticFitsAll, setStaticFitsAll] = useState(false);

  const asideRef = useRef<HTMLElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (pathname.startsWith("/ccadmin")) return;
    let active = true;

    async function refreshAnnouncement() {
      try {
        const response = await fetch("/api/student-announcement", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as Announcement;
        if (active) {
          setAnnouncement(data);
          const version = data.updatedAt ?? `${data.mode}:${data.message}`;
          try {
            setDismissedVersion(
              sessionStorage.getItem("campusprints:dismissed-announcement") === version
                ? version
                : null
            );
          } catch {
            setDismissedVersion(null);
          }
        }
      } catch {
        // Keep the last successfully loaded message during a brief network failure.
      }
    }

    void refreshAnnouncement();
    const refreshTimer = window.setInterval(() => void refreshAnnouncement(), 30_000);

    return () => {
      active = false;
      window.clearInterval(refreshTimer);
    };
  }, [pathname]);

  const messages = useMemo(() => {
    if (!announcement) return [];
    if (Array.isArray(announcement.messages) && announcement.messages.length > 0) {
      return announcement.messages;
    }
    return parseAnnouncementMessages(announcement.message);
  }, [announcement]);

  // In static mode with multiple messages, show all only if they fit on one line inside the banner.
  useEffect(() => {
    if (announcement?.mode !== "static" || messages.length <= 1) {
      setStaticFitsAll(false);
      return;
    }

    const checkFit = () => {
      const asideEl = asideRef.current;
      const measureEl = measureRef.current;
      if (!asideEl || !measureEl) return;
      // Account for left/right padding (20px + 58px for the dismiss button).
      const availableWidth = Math.min(asideEl.clientWidth, 1120) - 78;
      setStaticFitsAll(measureEl.scrollWidth <= availableWidth);
    };

    checkFit();

    if (typeof ResizeObserver !== "undefined" && asideRef.current) {
      const observer = new ResizeObserver(checkFit);
      observer.observe(asideRef.current);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", checkFit);
    return () => window.removeEventListener("resize", checkFit);
  }, [announcement?.mode, messages]);

  if (
    pathname.startsWith("/ccadmin") ||
    !announcement?.enabled ||
    messages.length === 0 ||
    dismissedVersion === (announcement.updatedAt ?? `${announcement.mode}:${announcement.message}`)
  ) {
    return null;
  }

  const currentAnnouncement = announcement;

  function dismissAnnouncement() {
    const version =
      currentAnnouncement.updatedAt ??
      `${currentAnnouncement.mode}:${currentAnnouncement.message}`;
    try {
      sessionStorage.setItem("campusprints:dismissed-announcement", version);
    } catch {
      // Dismissal still applies until the next route change.
    }
    setDismissedVersion(version);
  }

  return (
    <aside ref={asideRef} className="student-announcement" aria-label="Campus announcement">
      {announcement.mode === "motion" ? (
        <div className="student-announcement-viewport is-moving">
          <div className="student-announcement-track">
            {messages.map((msg, index) => (
              <span key={`primary-${index}`}>{msg}</span>
            ))}
            {messages.map((msg, index) => (
              <span key={`loop-${index}`} aria-hidden="true">
                {msg}
              </span>
            ))}
          </div>
        </div>
      ) : messages.length > 1 ? (
        <>
          {/* Hidden single-line probe to check if all messages fit in the current viewport */}
          <div
            ref={measureRef}
            className="student-announcement-measure"
            aria-hidden="true"
          >
            {messages.map((msg, index) => (
              <span key={`measure-${index}`}>{msg}</span>
            ))}
          </div>

          {staticFitsAll ? (
            <div className="student-announcement-static is-multi">
              {messages.map((msg, index) => (
                <span key={`static-${index}`}>{msg}</span>
              ))}
            </div>
          ) : (
            <p className="student-announcement-static">{messages[0]}</p>
          )}
        </>
      ) : (
        <p className="student-announcement-static">{messages[0]}</p>
      )}
      <button
        className="student-announcement-dismiss"
        type="button"
        onClick={dismissAnnouncement}
        aria-label="Dismiss announcement"
        title="Dismiss announcement"
      >
        <X size={16} />
      </button>
    </aside>
  );
}

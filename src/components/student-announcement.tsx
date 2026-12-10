"use client";

import { X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

type Announcement = {
  enabled: boolean;
  message: string;
  mode: "static" | "motion";
  updatedAt: string | null;
};

export function StudentAnnouncement() {
  const pathname = usePathname();
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);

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

  if (
    pathname.startsWith("/ccadmin") ||
    !announcement?.enabled ||
    !announcement.message.trim() ||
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
    <aside className="student-announcement" aria-label="Campus announcement">
      {announcement.mode === "motion" ? (
        <div className="student-announcement-viewport is-moving">
          <div className="student-announcement-track">
            <span>{announcement.message}</span>
            <span aria-hidden="true">{announcement.message}</span>
          </div>
        </div>
      ) : (
        <p className="student-announcement-static">{announcement.message}</p>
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
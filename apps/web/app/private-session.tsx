"use client";

import { useEffect } from "react";
import { request } from "./types";

const resetKey = "tw-session-reset";

function forgetDrafts() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith("tw-guide-") || key.startsWith("tw-request-")) sessionStorage.removeItem(key);
    }
  } catch { /* Storage is disabled. */ }
}

export function SessionBoundary() {
  useEffect(() => {
    function exit() {
      forgetDrafts();
      document.body.hidden = true;
      location.replace("/sign-in");
    }
    function storage(event: StorageEvent) {
      if (event.key === resetKey) exit();
    }
    function restored(event: PageTransitionEvent) {
      if (event.persisted) location.reload();
    }
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(resetKey) : null;
    if (channel) channel.onmessage = exit;
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", restored);
    return () => {
      channel?.close();
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", restored);
    };
  }, []);
  return null;
}

export async function endSession() {
  await request<void>("/auth/logout", "POST");
  forgetDrafts();
  // The worker also handles logout, including requests from older installed clients.
  navigator.serviceWorker?.controller?.postMessage("forget-trips");
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(resetKey) : null;
  channel?.postMessage("logout");
  channel?.close();
  let failed = false;
  try {
    localStorage.setItem(resetKey, crypto.randomUUID());
    for (const key of Object.keys(localStorage)) if (key.startsWith("tw-done-")) localStorage.removeItem(key);
  } catch { failed = true; }
  try {
    if ("caches" in window) await caches.delete("tw-trips-v1");
  } catch { failed = true; }
  if (failed) {
    window.alert("Signed out. Clear this site’s data before sharing this device. Offline storage could not be cleared.");
  }
}

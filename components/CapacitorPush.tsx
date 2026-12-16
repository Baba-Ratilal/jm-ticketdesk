"use client";

import { useEffect } from "react";

/**
 * Wires up real push notifications when this page is running inside the Android app (which wraps
 * this exact site in a native shell via Capacitor) — a complete no-op in an ordinary browser tab,
 * since Capacitor.isNativePlatform() is false there and the imports below never touch anything.
 *
 * Flow: ask once for notification permission, get an FCM device token from Capacitor's native
 * push plugin, and hand it to the server (POST /api/push/register) so task events can push to
 * this device. Retries quietly for a signed-out visitor (the sign-up/login pages also mount the
 * root layout) by checking /api/me first; a session that appears later — e.g. right after
 * signing in — is picked up on next page load, which is normal while navigating a WebView.
 */
export default function CapacitorPush() {
  useEffect(() => {
    let cancelled = false;
    const listeners: Array<{ remove: () => void | Promise<void> }> = [];

    (async () => {
      let Capacitor: typeof import("@capacitor/core").Capacitor;
      try {
        ({ Capacitor } = await import("@capacitor/core"));
      } catch {
        return; // package not present in this build at all — nothing to do
      }
      if (!Capacitor.isNativePlatform() || cancelled) return;

      const meRes = await fetch("/api/me", { cache: "no-store" }).catch(() => null);
      if (!meRes?.ok || cancelled) return; // not signed in yet

      const { PushNotifications } = await import("@capacitor/push-notifications");
      if (cancelled) return;

      listeners.push(
        await PushNotifications.addListener("registration", (token) => {
          fetch("/api/push/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: token.value, platform: "android" }),
          }).catch(() => {});
        }),
        await PushNotifications.addListener("registrationError", (e) => {
          console.error("Push registration failed:", e);
        })
      );

      const perm = await PushNotifications.checkPermissions();
      let granted = perm.receive === "granted";
      if (!granted && perm.receive !== "denied") {
        granted = (await PushNotifications.requestPermissions()).receive === "granted";
      }
      if (granted && !cancelled) await PushNotifications.register();
    })();

    return () => {
      cancelled = true;
      for (const l of listeners) l.remove();
    };
  }, []);

  return null;
}

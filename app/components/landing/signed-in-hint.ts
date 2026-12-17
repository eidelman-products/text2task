"use client";

import { useSyncExternalStore } from "react";

// Supabase keeps the session in `sb-<project>-auth-token` (or `.0`, `.1` chunks).
// Only the cookie's presence is read, never its value. This is a display hint:
// /dashboard still verifies the session and sends signed-out visitors to Log in.
const SESSION_COOKIE = /(?:^|;\s*)sb-[^=;\s]+-auth-token(?:\.\d+)?=/;

function subscribe() {
  return () => {};
}

function getSnapshot() {
  return SESSION_COOKIE.test(document.cookie);
}

function getServerSnapshot() {
  return false;
}

export function useSignedInHint() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export const WORKSPACE_PATH = "/dashboard";
export const WORKSPACE_LABEL = "Go to your workspace";

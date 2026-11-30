"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { consumeLoginLink, requestLoginLink } from "@/lib/login";

async function baseUrl() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function requestLoginLinkAction(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const next = String(formData.get("next") ?? "/");
  try {
    await requestLoginLink(email, await baseUrl(), next);
  } catch (e) {
    console.error("[agent-studio] login link", e);
    redirect(`/login?error=${encodeURIComponent("The sign-in e-mail could not be sent. Please try again in a moment.")}`);
  }
  // same answer whether or not the address is on the list
  redirect(`/login?sent=${encodeURIComponent(email.trim().toLowerCase())}`);
}

export async function confirmLoginAction(token: string) {
  const p = await consumeLoginLink(token);
  if (!p) redirect(`/login?error=${encodeURIComponent("This sign-in link has expired or was already used. Request a new one.")}`);
  (await cookies()).set(SESSION_COOKIE, await createSession(p.email, p.email), sessionCookieOptions);
  redirect(p.next);
}

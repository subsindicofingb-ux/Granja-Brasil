import type { EmailOtpType, User } from "@supabase/supabase-js";
import { after } from "next/server";
import { NextResponse } from "next/server";
import { sendFirstAppLoginNotification } from "@/lib/email/registration-notifications";
import { ensureProfile } from "@/lib/auth/session";
import { resolveSafeAppRedirect } from "@/lib/auth/condo-access-guard";
import { buildTabSessionRedirect } from "@/lib/auth/session-tab";
import { linkExistingResidentAccess } from "@/lib/auth/link-existing-resident";
import { cleanupOrphanResidentMemberships } from "@/lib/auth/membership-cleanup";
import { applyPendingPasswordResetCookie } from "@/lib/auth/password-reset";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

function resolveNextPath(value: string | null, type: string | null) {
  if (type === "recovery") {
    return "/reset-password";
  }

  if (!value || !value.startsWith("/") || value.startsWith("//")) {
    return "/app";
  }

  return value;
}

function redirectWithOptionalPasswordReset(
  requestUrl: URL,
  destination: string,
): NextResponse {
  const response = NextResponse.redirect(new URL(destination, requestUrl.origin));

  if (destination === "/reset-password") {
    return applyPendingPasswordResetCookie(response);
  }

  return response;
}

function isFirstAuthSession(user: User): boolean {
  if (user.user_metadata?.first_app_login_notified_at) {
    return false;
  }

  const createdAt = Date.parse(user.created_at);
  const signedAt = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : createdAt;
  if (!Number.isFinite(createdAt) || !Number.isFinite(signedAt)) {
    return false;
  }

  return Math.abs(signedAt - createdAt) < 15 * 60 * 1000;
}

async function finalizeAuthRedirect(
  requestUrl: URL,
  supabase: Awaited<ReturnType<typeof createClient>>,
  next: string,
  authType: string | null,
) {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    try {
      await ensureProfile(user);
      await linkExistingResidentAccess(supabase);
      await cleanupOrphanResidentMemberships(user.id);
    } catch {
      // Sessão já foi criada; profile pode ser garantido depois.
    }

    if (authType !== "recovery" && isFirstAuthSession(user)) {
      const profileId = user.id;
      after(async () => {
        try {
          await sendFirstAppLoginNotification(profileId);
        } catch (notificationError) {
          console.error("[email:first-login]", notificationError);
        }
      });
    }
  }

  const destination = await resolveSafeAppRedirect(supabase, next);
  const redirectTarget =
    destination === "/reset-password" ? destination : buildTabSessionRedirect(destination);
  return redirectWithOptionalPasswordReset(requestUrl, redirectTarget);
}

export async function GET(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL("/login?error=config", request.url));
  }

  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const tokenHash =
    requestUrl.searchParams.get("token_hash") ?? requestUrl.searchParams.get("token");
  const type = requestUrl.searchParams.get("type");
  const next = resolveNextPath(requestUrl.searchParams.get("next"), type);
  const supabase = await createClient();

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as EmailOtpType,
    });

    if (error) {
      return NextResponse.redirect(
        new URL("/forgot-password?error=recovery", requestUrl.origin),
      );
    }

    return finalizeAuthRedirect(requestUrl, supabase, next, type);
  }

  if (!code) {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      return finalizeAuthRedirect(requestUrl, supabase, next, type);
    }

    const oauthError = requestUrl.searchParams.get("error");
    if (oauthError) {
      return NextResponse.redirect(new URL("/login?error=callback", requestUrl.origin));
    }

    return NextResponse.redirect(new URL("/login", requestUrl.origin));
  }

  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(
      new URL("/forgot-password?error=recovery", requestUrl.origin),
    );
  }

  return finalizeAuthRedirect(requestUrl, supabase, next, type);
}

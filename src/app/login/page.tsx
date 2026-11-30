import Link from "next/link";
import { redirect } from "next/navigation";
import { requestLoginLinkAction } from "./actions";
import { Submit } from "@/components/submit";
import { btn, Card, PageHeader } from "@/components/ui";
import { authEnabled, emailLoginAvailable, microsoftConfigured } from "@/lib/auth";
import { getSession } from "@/lib/session";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, error, sent } = await searchParams;
  const target = typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const enabled = authEnabled();
  if (enabled && !error && !sent && (await getSession())) redirect(target);

  return (
    <>
      <PageHeader title="Sign in to Valuemize Agent Studio" subtitle="Valuemize Agent Studio is limited to the team members on the list." />
      <Card className="max-w-lg">
        <div className="space-y-4 p-5 text-sm">
          {typeof error === "string" && <div className="rounded-lg border border-bad/30 bg-bad-soft px-3 py-2 text-bad">{error}</div>}
          {!enabled ? (
            <>
              <p className="text-muted">
                Sign-in is not turned on, so the app is open to anyone with the link. It switches on when{" "}
                <code className="font-mono">AUTH_ALLOWED_EMAILS</code> lists the team&apos;s e-mail addresses in the Vercel project.
              </p>
              <Link href="/" className={btn.ghost}>Go to the dashboard</Link>
            </>
          ) : typeof sent === "string" ? (
            <>
              <div className="rounded-lg border border-brand/30 bg-brand-soft px-3 py-2 text-brand-strong">
                If <strong>{sent}</strong> is on the team list, a sign-in link is on its way. It works once and expires in 15 minutes.
              </div>
              <p className="text-muted">Nothing arrived after a few minutes? Check the spam folder, or request a new link.</p>
              <Link href={`/login?next=${encodeURIComponent(target)}`} className={btn.ghost}>Request a new link</Link>
            </>
          ) : (
            <>
              {emailLoginAvailable() && (
                <form action={requestLoginLinkAction} className="space-y-3">
                  <input type="hidden" name="next" value={target} />
                  <label className="block text-xs text-muted">
                    Your e-mail address
                    <input
                      name="email"
                      type="email"
                      required
                      autoComplete="email"
                      autoFocus
                      className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink"
                    />
                  </label>
                  <Submit className={btn.primary} pendingText="Sending…">E-mail me a sign-in link</Submit>
                </form>
              )}
              {microsoftConfigured() && (
                <a href={`/api/auth/login?next=${encodeURIComponent(target)}`} className={btn.ghost}>
                  Sign in with Microsoft
                </a>
              )}
            </>
          )}
        </div>
      </Card>
    </>
  );
}

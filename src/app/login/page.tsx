import Link from "next/link";
import { redirect } from "next/navigation";
import { btn, Card, PageHeader } from "@/components/ui";
import { authEnabled } from "@/lib/auth";
import { getSession } from "@/lib/session";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, error } = await searchParams;
  const target = typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const enabled = authEnabled();
  if (enabled && !error && (await getSession())) redirect(target);

  return (
    <>
      <PageHeader title="Sign in" subtitle="Valuemax is limited to the team members on the list." />
      <Card className="max-w-lg">
        <div className="space-y-4 p-5 text-sm">
          {error && (
            <div className="rounded-lg border border-bad/30 bg-bad-soft px-3 py-2 text-bad">{String(error)}</div>
          )}
          {enabled ? (
            <>
              <p className="text-muted">Use the Microsoft account your e-mail address is registered with.</p>
              <a href={`/api/auth/login?next=${encodeURIComponent(target)}`} className={btn.primary}>
                Sign in with Microsoft
              </a>
            </>
          ) : (
            <>
              <p className="text-muted">
                Team sign-in is not configured, so Valuemax is open to anyone with the link. It switches on when{" "}
                <code className="font-mono">MS_CLIENT_ID</code>, <code className="font-mono">MS_CLIENT_SECRET</code> and{" "}
                <code className="font-mono">AUTH_ALLOWED_EMAILS</code> are set in the Vercel project.
              </p>
              <Link href="/" className={btn.ghost}>Go to the dashboard</Link>
            </>
          )}
        </div>
      </Card>
    </>
  );
}

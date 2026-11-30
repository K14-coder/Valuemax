import Link from "next/link";
import { confirmLoginAction } from "../actions";
import { Submit } from "@/components/submit";
import { btn, Card, PageHeader } from "@/components/ui";
import { peekLoginLink } from "@/lib/login";

// The link from the sign-in e-mail lands here. Opening the page does not sign in; the button
// does. Mail scanners that open links therefore cannot use the one-time link up.
export default async function VerifyLoginPage({ searchParams }: PageProps<"/login/verify">) {
  const { token } = await searchParams;
  const t = typeof token === "string" ? token : "";
  const pending = await peekLoginLink(t);

  return (
    <>
      <PageHeader title="Sign in to Valuemize Agent Studio" />
      <Card className="max-w-lg">
        <div className="space-y-4 p-5 text-sm">
          {pending ? (
            <form action={confirmLoginAction.bind(null, t)} className="space-y-3">
              <p>
                Sign in as <strong>{pending.email}</strong>?
              </p>
              <Submit className={btn.primary} pendingText="Signing in…">Sign in</Submit>
            </form>
          ) : (
            <>
              <div className="rounded-lg border border-bad/30 bg-bad-soft px-3 py-2 text-bad">
                This sign-in link has expired or was already used.
              </div>
              <Link href="/login" className={btn.ghost}>Request a new link</Link>
            </>
          )}
        </div>
      </Card>
    </>
  );
}

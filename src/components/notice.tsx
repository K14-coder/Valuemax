/** A one-line message after an action (passed as ?notice=… or ?error=… in the URL). */
export function Notice({ notice, error }: { notice?: string; error?: string }) {
  if (!notice && !error) return null;
  return (
    <div
      role="status"
      className={`mb-6 rounded-lg border px-4 py-2.5 text-sm ${error ? "border-bad/30 bg-bad-soft text-bad" : "border-brand/30 bg-brand-soft text-brand-strong"}`}
    >
      {error ?? notice}
    </div>
  );
}

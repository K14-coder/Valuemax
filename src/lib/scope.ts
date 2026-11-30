import type { Part } from "./types";

// While the real valuemize is connected, the agent works on its parts; otherwise on the demo data.
// VALUEMIZE_PROJECT_IDS (optional, comma-separated) narrows it to some valuemize projects; it also
// hides parts that were loaded from other projects before the filter was set.

export const valuemizeProjectIds = () =>
  (process.env.VALUEMIZE_PROJECT_IDS ?? "").split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite);

const projectAllowed = (projectId: number) => {
  const ids = valuemizeProjectIds();
  return !ids.length || ids.includes(projectId);
};

export const inScope = (p: Pick<Part, "vmz">, connected: boolean) => (connected ? Boolean(p.vmz) && projectAllowed(p.vmz!.projectId) : !p.vmz);

/** A variant row on New parts: mirrored valuemize variants belong to product "vmz-p<project id>". */
export const variantInScope = (v: { variantId: string; productId: string }, connected: boolean) => {
  if (!connected) return !v.variantId.startsWith("vmz-");
  const m = /^vmz-p(\d+)$/.exec(v.productId);
  return Boolean(m) && projectAllowed(Number(m![1]));
};

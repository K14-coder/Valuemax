import type { Part } from "./types";

// While the real valuemize is connected, the agent works on its parts; otherwise on the demo data.
export const inScope = (p: Pick<Part, "vmz">, connected: boolean) => (connected ? Boolean(p.vmz) : !p.vmz);
export const variantInScope = (variantId: string, connected: boolean) => variantId.startsWith("vmz-") === connected;

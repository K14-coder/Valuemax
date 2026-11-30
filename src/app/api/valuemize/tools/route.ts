import { NextResponse } from "next/server";
import { listValuemizeTools, valuemizeConnected } from "@/lib/valuemize-mcp";

// GET /api/valuemize/tools: the tools the connected valuemize MCP server offers (for setup checks).
// Behind the team sign-in like every other page.
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await valuemizeConnected())) return NextResponse.json({ error: "valuemize is not connected" }, { status: 409 });
  try {
    const tools = await listValuemizeTools();
    return NextResponse.json({ tools });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}

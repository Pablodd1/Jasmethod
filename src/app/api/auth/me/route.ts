import { onBridge } from "@/lib/nolio-bridge";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ user: null });
  const { passwordHash, ...safe } = user;
  return NextResponse.json({ user: {...safe,nolioBridge:onBridge(user.id)} });
}

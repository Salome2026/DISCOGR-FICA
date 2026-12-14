import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { hasPermission, type SessionUser } from "@/lib/permissions";
import { listContacts, createContact } from "@/lib/db/booking";
import { parseContactBody } from "@/lib/bookingContactInput";

async function sessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.email) return null;
  return session.user as unknown as SessionUser;
}

export async function GET() {
  const user = await sessionUser();
  if (!user || !hasPermission(user, "ver_booking")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const contacts = await listContacts();
  return NextResponse.json({ contacts });
}

export async function POST(req: NextRequest) {
  const user = await sessionUser();
  if (!user || !hasPermission(user, "editar_booking")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const parsed = parseContactBody(await req.json(), user.email);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const contact = await createContact(parsed.input);
  return NextResponse.json({ contact });
}

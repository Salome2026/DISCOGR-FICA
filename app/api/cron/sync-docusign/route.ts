import { NextRequest, NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/cronAuth";
import { docusignConfigured } from "@/lib/docusign";
import { syncNewSignedDocuments } from "@/lib/legalDocusignSync";

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

  if (!docusignConfigured()) {
    return NextResponse.json(
      { status: "pending", message: "DocuSign no está configurado todavía — sync no ejecutado." },
      { status: 200 }
    );
  }

  try {
    const result = await syncNewSignedDocuments();
    return NextResponse.json({ status: "ok", ...result });
  } catch (err) {
    return NextResponse.json(
      { status: "error", message: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

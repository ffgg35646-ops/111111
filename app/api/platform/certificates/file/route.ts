import { NextRequest, NextResponse } from "next/server";
import { getClinicalDatabase } from "@/lib/mongodb";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const serial = (request.nextUrl.searchParams.get("code") || "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{12,60}$/.test(serial)) return NextResponse.json({ error: "رمز الشهادة غير صالح." }, { status: 400 });
  try {
    const db = await getClinicalDatabase();
    const certificate = await db.collection("platform_certificates").findOne(
      { serial, status: "issued" },
      { projection: { _id: 0, pdfDataBase64: 1, pdfFileName: 1 } },
    );
    if (!certificate || typeof certificate.pdfDataBase64 !== "string") return NextResponse.json({ error: "ملف PDF الأصلي غير متاح لهذه الشهادة." }, { status: 404 });
    const bytes = Buffer.from(certificate.pdfDataBase64, "base64");
    if (!bytes.length || bytes.length > 4 * 1024 * 1024 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return NextResponse.json({ error: "ملف الشهادة المخزن غير صالح." }, { status: 415 });
    const safeName = typeof certificate.pdfFileName === "string" ? certificate.pdfFileName.replace(/[^\p{L}\p{N}._-]/gu, "_").slice(0, 100) : "certificate.pdf";
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(bytes.length),
        "Content-Disposition": 'attachment; filename="ETZAN-' + serial + '.pdf"; filename*=UTF-8\'\'' + encodeURIComponent(safeName || "certificate.pdf"),
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    console.error("Certificate PDF download failed", error);
    return NextResponse.json({ error: "تعذر تنزيل ملف الشهادة." }, { status: 503 });
  }
}

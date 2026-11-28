import { createPlatformCertificateSerial } from "@/lib/platform-certificates";
import { NextRequest, NextResponse } from "next/server";
import { getClinicalDatabase } from "@/lib/mongodb";
import { requirePlatformRole } from "@/lib/platform-auth";

export const runtime = "nodejs";
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const clean = (value: FormDataEntryValue | null, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: "مصدر الطلب غير صالح." }, { status: 403 });
  const actor = await requirePlatformRole(request, ["admin", "platform_manager"]);
  if (!actor) return NextResponse.json({ error: "رفع الشهادات متاح لمدير النظام فقط." }, { status: 403 });

  let form: FormData;
  try { form = await request.formData(); }
  catch { return NextResponse.json({ error: "تعذر قراءة نموذج الشهادة." }, { status: 400 }); }

  const learnerName = clean(form.get("learnerName"), 100);
  const courseTitle = clean(form.get("courseTitle"), 180);
  const email = clean(form.get("email"), 180).toLowerCase();
  const certificateType = clean(form.get("certificateType"), 40) || "completion";
  const completionVerified = form.get("completionVerified") === "true";
  const file = form.get("pdf");
  if (!["completion", "participation", "appreciation"].includes(certificateType)) return NextResponse.json({ error: "نوع الشهادة غير صالح." }, { status: 400 });
  if (!learnerName || learnerName.length < 2 || !courseTitle || courseTitle.length < 3 || !completionVerified) return NextResponse.json({ error: "أكمل اسم المستفيد والبرنامج وأكد مراجعة استحقاق الشهادة." }, { status: 400 });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "البريد الإلكتروني للمستفيد غير صالح." }, { status: 400 });
  if (!(file instanceof File) || file.size < 8 || file.size > MAX_PDF_BYTES || file.type !== "application/pdf") return NextResponse.json({ error: "ارفع ملف PDF صالحاً لا يتجاوز حجمه 4 ميجابايت." }, { status: 400 });

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return NextResponse.json({ error: "محتوى الملف لا يطابق صيغة PDF." }, { status: 415 });
    const issuedAt = new Date();
    const serial = createPlatformCertificateSerial(issuedAt);
    const pdfFileName = file.name.replace(/[^\p{L}\p{N}._-]/gu, "_").slice(0, 100) || "certificate.pdf";
    const document = {
      serial, learnerName, courseTitle, ...(email ? { email } : {}), certificateType, issuedAt,
      status: "issued", source: "manual_pdf", issuedBy: actor.userId, completionVerified: true,
      pdfDataBase64: bytes.toString("base64"), pdfAvailable: true, pdfFileName, pdfSizeBytes: bytes.length, createdAt: issuedAt,
    };
    const db = await getClinicalDatabase();
    const certificates = db.collection("platform_certificates");
    await certificates.createIndex({ serial: 1 }, { unique: true });
    await certificates.insertOne(document);
    await db.collection("platform_audit_logs").insertOne({
      action: "certificate_pdf_uploaded", actorUserId: actor.userId, serial, learnerName,
      courseTitle, recipientEmail: email, pdfSizeBytes: bytes.length, createdAt: issuedAt,
    });
    return NextResponse.json({ success: true, certificate: { serial, learnerName, courseTitle, certificateType, issuedAt, pdfAvailable: true } }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Certificate PDF upload failed", error);
    return NextResponse.json({ error: "تعذر حفظ ملف الشهادة. حاول مرة أخرى." }, { status: 503 });
  }
}

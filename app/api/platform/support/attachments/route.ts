import { Readable } from "node:stream";
import { GridFSBucket, ObjectId } from "mongodb";
import { NextRequest, NextResponse } from "next/server";
import { getClinicalDatabase } from "@/lib/mongodb";
import { PLATFORM_ROLES, requirePlatformRole } from "@/lib/platform-auth";
import { recordSecurityEvent } from "@/lib/platform-security";

export const runtime = "nodejs";

const STAFF_ROLES = ["admin", "platform_manager", "support"] as const;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function isStaff(role: string) {
  return (STAFF_ROLES as readonly string[]).includes(role);
}
function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  return !origin || origin === request.nextUrl.origin;
}
function safeFileName(value: string) {
  return value.replace(/[\\/\r\n"]/g, "_").slice(0, 180) || "support-attachment";
}
function matchesFileSignature(type: string, bytes: Buffer) {
  if (type === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  if (type === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (type === "application/pdf") return bytes.length >= 5 && bytes.toString("ascii", 0, 5) === "%PDF-";
  return false;
}
async function canAccessTicket(db: Awaited<ReturnType<typeof getClinicalDatabase>>, ticketId: string, userId: string, role: string) {
  const ticket = await db.collection("platform_support_tickets").findOne(
    isStaff(role) ? { ticketId } : { ticketId, createdByUserId: userId },
    { projection: { _id: 0, ticketId: 1, createdByUserId: 1 } },
  );
  return Boolean(ticket);
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "مصدر الطلب غير صالح." }, { status: 403 });
  const actor = await requirePlatformRole(request, [...PLATFORM_ROLES]);
  if (!actor) return NextResponse.json({ error: "سجّل الدخول أولاً." }, { status: 401 });

  try {
    const form = await request.formData();
    const ticketId = clean(form.get("ticketId"), 60);
    const file = form.get("file");
    if (!/^[0-9a-f-]{36}$/i.test(ticketId)) return NextResponse.json({ error: "رقم التذكرة غير صالح." }, { status: 400 });
    if (!(file instanceof File)) return NextResponse.json({ error: "لم يتم اختيار ملف." }, { status: 400 });
    const contentType = clean(file.type, 80).toLowerCase();
    if (!ALLOWED_TYPES.has(contentType)) return NextResponse.json({ error: "صيغة المرفق غير مدعومة. استخدم صورة JPG أو PNG أو WEBP أو PDF." }, { status: 400 });
    if (file.size <= 0 || file.size > MAX_FILE_BYTES) return NextResponse.json({ error: "حجم مرفق الدعم يجب ألا يتجاوز 20 ميجابايت." }, { status: 400 });

    const db = await getClinicalDatabase();
    if (!await canAccessTicket(db, ticketId, actor.userId, actor.role)) {
      return NextResponse.json({ error: "لا تملك صلاحية إرفاق ملف بهذه التذكرة." }, { status: 403 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (!matchesFileSignature(contentType, bytes)) return NextResponse.json({ error: "محتوى الملف لا يطابق نوعه." }, { status: 400 });
    const fileName = safeFileName(file.name);
    const bucket = new GridFSBucket(db, { bucketName: "platform_support_attachments" });
    const upload = bucket.openUploadStream(fileName, {
      metadata: {
        ticketId,
        uploadedByUserId: actor.userId,
        contentType,
        originalName: fileName,
        createdAt: new Date(),
      },
    });

    await new Promise<void>((resolve, reject) => {
      upload.once("finish", () => resolve());
      upload.once("error", reject);
      Readable.from([bytes]).pipe(upload);
    });

    await recordSecurityEvent(db, {
      action: "support_attachment_uploaded",
      actorUserId: actor.userId,
      targetId: String(upload.id),
      request,
      metadata: { ticketId, contentType, sizeBytes: bytes.byteLength },
    }).catch((error) => console.warn("Unable to record support attachment upload", error));

    return NextResponse.json({
      success: true,
      attachment: {
        fileId: String(upload.id),
        fileName,
        fileType: contentType,
      },
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Unable to upload support attachment", error);
    return NextResponse.json({ error: "تعذر رفع المرفق حالياً." }, { status: 503 });
  }
}

export async function GET(request: NextRequest) {
  const actor = await requirePlatformRole(request, [...PLATFORM_ROLES]);
  if (!actor) return NextResponse.json({ error: "سجّل الدخول لعرض المرفق." }, { status: 401 });
  const fileId = clean(request.nextUrl.searchParams.get("fileId"), 40);
  if (!ObjectId.isValid(fileId)) return NextResponse.json({ error: "الملف غير موجود." }, { status: 404 });

  try {
    const db = await getClinicalDatabase();
    const bucket = new GridFSBucket(db, { bucketName: "platform_support_attachments" });
    const files = await bucket.find({ _id: new ObjectId(fileId) }).limit(1).toArray();
    const stored = files[0];
    if (!stored) return NextResponse.json({ error: "الملف غير موجود." }, { status: 404 });
    const metadata = (stored.metadata || {}) as Record<string, unknown>;
    const ticketId = clean(metadata.ticketId, 60);
    if (!ticketId || !await canAccessTicket(db, ticketId, actor.userId, actor.role)) {
      await recordSecurityEvent(db, {
        action: "support_attachment_access_denied",
        actorUserId: actor.userId,
        targetId: fileId,
        request,
      }).catch(() => {});
      return NextResponse.json({ error: "لا تملك صلاحية الوصول إلى هذا المرفق." }, { status: 403 });
    }

    const chunks: Buffer[] = [];
    const download = bucket.openDownloadStream(new ObjectId(fileId));
    for await (const chunk of download) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const bytes = Buffer.concat(chunks);
    const contentType = clean(metadata.contentType, 80).toLowerCase();
    if (!ALLOWED_TYPES.has(contentType)) return NextResponse.json({ error: "نوع الملف غير مسموح." }, { status: 415 });
    const fileName = safeFileName(clean(metadata.originalName, 180) || stored.filename || "support-attachment");

    await recordSecurityEvent(db, {
      action: "support_attachment_downloaded",
      actorUserId: actor.userId,
      targetId: fileId,
      request,
      metadata: { ticketId, contentType, sizeBytes: bytes.byteLength },
    }).catch(() => {});

    return new NextResponse(bytes, {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": "inline; filename*=UTF-8''" + encodeURIComponent(fileName),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
      },
    });
  } catch (error) {
    console.error("Unable to read support attachment", error);
    return NextResponse.json({ error: "تعذر قراءة المرفق حالياً." }, { status: 503 });
  }
}

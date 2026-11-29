import { Readable } from "node:stream";
import { GridFSBucket } from "mongodb";
import { NextRequest, NextResponse } from "next/server";
import { getClinicalDatabase } from "@/lib/mongodb";
import { PLATFORM_ROLES, requirePlatformRole } from "@/lib/platform-auth";
import { recordSecurityEvent } from "@/lib/platform-security";

export const runtime = "nodejs";

const STAFF_ROLES = ["admin", "platform_manager", "support"] as const;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const CHUNK_BYTES = 3 * 1024 * 1024;
const MAX_CHUNKS = Math.ceil(MAX_FILE_BYTES / CHUNK_BYTES);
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
function attachmentPayload(file: Record<string, unknown>) {
  return {
    fileId: String(file.attachmentId || ""),
    fileName: String(file.fileName || "support-attachment"),
    fileType: String(file.contentType || "application/octet-stream"),
  };
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "مصدر الطلب غير صالح." }, { status: 403 });
  const actor = await requirePlatformRole(request, [...PLATFORM_ROLES]);
  if (!actor) return NextResponse.json({ error: "سجّل الدخول أولاً." }, { status: 401 });

  try {
    const form = await request.formData();
    const ticketId = clean(form.get("ticketId"), 60);
    const uploadId = clean(form.get("uploadId"), 40);
    const fileName = safeFileName(clean(form.get("fileName"), 180));
    const contentType = clean(form.get("contentType"), 80).toLowerCase();
    const totalSize = Number(form.get("totalSize"));
    const chunkIndex = Number(form.get("chunkIndex"));
    const chunkCount = Number(form.get("chunkCount"));
    const chunk = form.get("chunk");

    if (!/^[0-9a-f-]{36}$/i.test(ticketId) || !/^[0-9a-f-]{36}$/i.test(uploadId)) {
      return NextResponse.json({ error: "بيانات رفع الملف غير صالحة." }, { status: 400 });
    }
    if (!(chunk instanceof File)) return NextResponse.json({ error: "جزء الملف غير موجود." }, { status: 400 });
    if (!ALLOWED_TYPES.has(contentType)) return NextResponse.json({ error: "صيغة المرفق غير مدعومة. استخدم صورة JPG أو PNG أو WEBP أو PDF." }, { status: 400 });
    if (!Number.isInteger(totalSize) || totalSize <= 0 || totalSize > MAX_FILE_BYTES) {
      return NextResponse.json({ error: "حجم مرفق الدعم يجب ألا يتجاوز 20 ميجابايت." }, { status: 400 });
    }
    const expectedCount = Math.ceil(totalSize / CHUNK_BYTES);
    if (!Number.isInteger(chunkCount) || chunkCount !== expectedCount || chunkCount > MAX_CHUNKS || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= chunkCount) {
      return NextResponse.json({ error: "ترتيب أجزاء الملف غير صالح." }, { status: 400 });
    }
    const expectedChunkSize = chunkIndex === chunkCount - 1 ? totalSize - (chunkCount - 1) * CHUNK_BYTES : CHUNK_BYTES;
    if (chunk.size !== expectedChunkSize || chunk.size <= 0 || chunk.size > CHUNK_BYTES) {
      return NextResponse.json({ error: "حجم جزء الملف غير صالح." }, { status: 400 });
    }

    const db = await getClinicalDatabase();
    if (!await canAccessTicket(db, ticketId, actor.userId, actor.role)) {
      return NextResponse.json({ error: "لا تملك صلاحية إرفاق ملف بهذه التذكرة." }, { status: 403 });
    }

    const manifests = db.collection("platform_support_attachments");
    await manifests.createIndex({ attachmentId: 1 }, { unique: true });
    const existingManifest = await manifests.findOne({ attachmentId: uploadId });
    if (existingManifest) {
      if (String(existingManifest.ticketId) !== ticketId || String(existingManifest.uploadedByUserId) !== actor.userId) {
        return NextResponse.json({ error: "معرّف رفع الملف مستخدم مسبقاً." }, { status: 409 });
      }
      return NextResponse.json({ success: true, attachment: attachmentPayload(existingManifest) }, { headers: { "Cache-Control": "no-store" } });
    }

    const bucket = new GridFSBucket(db, { bucketName: "platform_support_attachment_chunks" });
    const existingChunk = await bucket.find({
      "metadata.uploadId": uploadId,
      "metadata.chunkIndex": chunkIndex,
    }).limit(1).toArray();

    const bytes = Buffer.from(await chunk.arrayBuffer());
    if (chunkIndex === 0 && !matchesFileSignature(contentType, bytes)) {
      return NextResponse.json({ error: "محتوى الملف لا يطابق نوعه." }, { status: 400 });
    }

    if (existingChunk.length) {
      const metadata = (existingChunk[0].metadata || {}) as Record<string, unknown>;
      if (
        String(metadata.ticketId) !== ticketId ||
        String(metadata.uploadedByUserId) !== actor.userId ||
        Number(metadata.chunkCount) !== chunkCount ||
        Number(metadata.totalSize) !== totalSize ||
        String(metadata.contentType) !== contentType ||
        String(metadata.originalName) !== fileName
      ) {
        return NextResponse.json({ error: "جزء الملف لا يطابق جلسة الرفع الحالية." }, { status: 409 });
      }
    } else {
      const upload = bucket.openUploadStream(fileName + ".part-" + chunkIndex, {
        metadata: {
          uploadId,
          ticketId,
          uploadedByUserId: actor.userId,
          chunkIndex,
          chunkCount,
          totalSize,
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
    }

    const uploadedChunks = await bucket.find({
      "metadata.uploadId": uploadId,
      "metadata.ticketId": ticketId,
      "metadata.uploadedByUserId": actor.userId,
    }).toArray();
    if (uploadedChunks.length > chunkCount) {
      return NextResponse.json({ error: "تحتوي جلسة الرفع على أجزاء مكررة." }, { status: 409 });
    }
    if (uploadedChunks.length < chunkCount) {
      return NextResponse.json({ success: true, receivedChunks: uploadedChunks.length, chunkCount }, { headers: { "Cache-Control": "no-store" } });
    }

    const ordered = uploadedChunks.sort((left, right) =>
      Number((left.metadata as Record<string, unknown>)?.chunkIndex) - Number((right.metadata as Record<string, unknown>)?.chunkIndex)
    );
    if (ordered.some((item, index) => {
      const metadata = (item.metadata || {}) as Record<string, unknown>;
      return Number(metadata.chunkIndex) !== index ||
        Number(metadata.chunkCount) !== chunkCount ||
        Number(metadata.totalSize) !== totalSize ||
        String(metadata.contentType) !== contentType ||
        String(metadata.originalName) !== fileName;
    })) {
      return NextResponse.json({ error: "هناك جزء مفقود أو لا يطابق بيانات الملف." }, { status: 409 });
    }

    const manifest = {
      attachmentId: uploadId,
      ticketId,
      uploadedByUserId: actor.userId,
      fileName,
      contentType,
      chunkCount,
      sizeBytes: totalSize,
      status: "complete",
      createdAt: new Date(),
    };
    await manifests.updateOne({ attachmentId: uploadId }, { $setOnInsert: manifest }, { upsert: true });
    const savedManifest = await manifests.findOne({ attachmentId: uploadId });
    if (!savedManifest || String(savedManifest.ticketId) !== ticketId || String(savedManifest.uploadedByUserId) !== actor.userId) {
      return NextResponse.json({ error: "تعذر اعتماد الملف المرفوع." }, { status: 409 });
    }

    await recordSecurityEvent(db, {
      action: "support_attachment_uploaded",
      actorUserId: actor.userId,
      targetId: uploadId,
      request,
      metadata: { ticketId, contentType, sizeBytes: totalSize, chunkCount },
    }).catch((error) => console.warn("Unable to record support attachment upload", error));

    return NextResponse.json({ success: true, attachment: attachmentPayload(savedManifest) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Unable to upload support attachment", error);
    return NextResponse.json({ error: "تعذر رفع المرفق حالياً." }, { status: 503 });
  }
}

export async function GET(request: NextRequest) {
  const actor = await requirePlatformRole(request, [...PLATFORM_ROLES]);
  if (!actor) return NextResponse.json({ error: "سجّل الدخول لعرض المرفق." }, { status: 401 });
  const fileId = clean(request.nextUrl.searchParams.get("fileId"), 40);
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return NextResponse.json({ error: "الملف غير موجود." }, { status: 404 });

  try {
    const db = await getClinicalDatabase();
    const manifest = await db.collection("platform_support_attachments").findOne({ attachmentId: fileId, status: "complete" });
    if (!manifest) return NextResponse.json({ error: "الملف غير موجود." }, { status: 404 });
    const ticketId = clean(manifest.ticketId, 60);
    if (!ticketId || !await canAccessTicket(db, ticketId, actor.userId, actor.role)) {
      await recordSecurityEvent(db, {
        action: "support_attachment_access_denied",
        actorUserId: actor.userId,
        targetId: fileId,
        request,
      }).catch(() => {});
      return NextResponse.json({ error: "لا تملك صلاحية الوصول إلى هذا المرفق." }, { status: 403 });
    }

    const bucket = new GridFSBucket(db, { bucketName: "platform_support_attachment_chunks" });
    const storedChunks = await bucket.find({
      "metadata.uploadId": fileId,
      "metadata.ticketId": ticketId,
      "metadata.uploadedByUserId": String(manifest.uploadedByUserId),
    }).toArray();
    const ordered = storedChunks.sort((left, right) =>
      Number((left.metadata as Record<string, unknown>)?.chunkIndex) - Number((right.metadata as Record<string, unknown>)?.chunkIndex)
    );
    if (ordered.length !== Number(manifest.chunkCount)) return NextResponse.json({ error: "ملف المرفق غير مكتمل." }, { status: 500 });

    if (ordered.some((part, index) => {
      const metadata = (part.metadata || {}) as Record<string, unknown>;
      return Number(metadata.chunkIndex) !== index ||
        Number(metadata.chunkCount) !== Number(manifest.chunkCount) ||
        Number(metadata.totalSize) !== Number(manifest.sizeBytes) ||
        String(metadata.contentType) !== String(manifest.contentType) ||
        String(metadata.originalName) !== String(manifest.fileName);
    })) {
      return NextResponse.json({ error: "ترتيب أو بيانات أجزاء الملف غير صالحة." }, { status: 500 });
    }
    const contentType = clean(manifest.contentType, 80).toLowerCase();
    if (!ALLOWED_TYPES.has(contentType)) return NextResponse.json({ error: "نوع الملف غير مسموح." }, { status: 415 });
    const fileName = safeFileName(clean(manifest.fileName, 180) || "support-attachment");

    await recordSecurityEvent(db, {
      action: "support_attachment_downloaded",
      actorUserId: actor.userId,
      targetId: fileId,
      request,
      metadata: { ticketId, contentType, sizeBytes: Number(manifest.sizeBytes) },
    }).catch(() => {});

    const fileStream = Readable.from((async function* () {
      for (const part of ordered) {
        const stream = bucket.openDownloadStream(part._id);
        for await (const block of stream) yield Buffer.isBuffer(block) ? block : Buffer.from(block);
      }
    })());
    const responseStream = Readable.toWeb(fileStream) as ReadableStream<Uint8Array>;
    return new NextResponse(responseStream, {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(manifest.sizeBytes),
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

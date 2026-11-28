import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getClinicalDatabase } from "@/lib/mongodb";
import { requirePlatformRole } from "@/lib/platform-auth";

export const runtime = "nodejs";
const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
const roles = ["admin", "platform_manager", "supervisor", "content_manager"] as const;
const imageMaxBytes = 2 * 1024 * 1024;

function parseArticleImage(value: unknown) {
  if (typeof value !== "string" || !value) return { image: null, error: "" };
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return { image: null, error: "الصورة غير صالحة. استخدم JPG أو PNG أو WebP." };
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > imageMaxBytes) {
    return { image: null, error: "حجم الصورة يجب ألا يتجاوز 2 ميجابايت." };
  }
  return { image: { mimeType: "image/" + match[1], dataBase64: match[2], byteLength: bytes.length }, error: "" };
}

function withImageUrl<T extends Record<string, unknown>>(article: T, moderation = false) {
  return {
    ...article,
    imageUrl: article.hasImage === true
      ? "/api/content/articles/" + encodeURIComponent(String(article.articleId)) + "/image" + (moderation ? "?moderation=1" : "")
      : "",
  };
}

export async function GET(request: NextRequest) {
  try {
    const db = await getClinicalDatabase();
    const moderation = request.nextUrl.searchParams.get("moderation") === "1";
    const articleId = clean(request.nextUrl.searchParams.get("articleId"), 80);

    if (moderation) {
      const actor = await requirePlatformRole(request, [...roles]);
      if (!actor) return NextResponse.json({ error: "غير مصرح." }, { status: 403 });
    }

    const collection = db.collection("etzan_articles");
    if (articleId) {
      const filter: Record<string, unknown> = moderation ? { articleId } : { articleId, status: "published" };
      const article = await collection.findOne(filter, { projection: { _id: 0 } });
      if (!article) return NextResponse.json({ error: "المقال غير موجود أو غير منشور." }, { status: 404 });
      return NextResponse.json({ article: withImageUrl(article as Record<string, unknown>, moderation) }, {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const filter: Record<string, unknown> = moderation ? {} : { status: "published" };
    const projection = moderation
      ? { _id: 0 }
      : { _id: 0, content: 0, createdBy: 0, updatedBy: 0 };
    const articles = await collection.find(filter, { projection })
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(200)
      .toArray();

    return NextResponse.json({ articles: articles.map(article => withImageUrl(article as Record<string, unknown>, moderation)) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("articles GET", error);
    return NextResponse.json({ error: "تعذر تحميل المقالات. تحقق من إعداد قاعدة البيانات." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: "مصدر الطلب غير صالح." }, { status: 403 });
  const actor = await requirePlatformRole(request, [...roles]);
  if (!actor) return NextResponse.json({ error: "إدارة المقالات متاحة لمسؤول المحتوى أو الإدارة." }, { status: 403 });

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "بيانات غير صالحة." }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "بيانات المقال مطلوبة." }, { status: 400 });
  }

  const data = body as Record<string, unknown>;
  const title = clean(data.title, 180);
  const content = clean(data.content, 12000);
  const summaryInput = clean(data.summary, 500);
  const category = clean(data.category, 80) || "معرفة مهنية";
  const parsedImage = parseArticleImage(data.imageDataUrl);
  if (parsedImage.error) return NextResponse.json({ error: parsedImage.error }, { status: 400 });
  if (title.length < 2) return NextResponse.json({ error: "اكتب عنوان المقال." }, { status: 400 });
  if (content.length < 20 && !parsedImage.image) {
    return NextResponse.json({ error: "اكتب محتوى المقال أو أرفق صورة." }, { status: 400 });
  }

  const now = new Date();
  const articleId = randomUUID();
  const summary = summaryInput || (content ? content.slice(0, 220) : "مقال مصور");
  const article = {
    articleId, title, summary, content, category,
    hasImage: Boolean(parsedImage.image),
    authorName: clean(actor.name, 100) || "فريق اتزان",
    status: data.publish === true ? "published" : "draft",
    createdBy: actor.userId, createdAt: now, updatedAt: now,
  };

  try {
    const db = await getClinicalDatabase();
    if (parsedImage.image) {
      await db.collection("etzan_article_media").insertOne({
        articleId, ...parsedImage.image, createdAt: now, updatedAt: now,
      });
    }
    await db.collection("etzan_articles").insertOne(article);
    try {
      await db.collection("platform_audit_logs").insertOne({
        action: "article_created", actorUserId: actor.userId, articleId, status: article.status, createdAt: now,
      });
    } catch (auditError) {
      console.error("Article created but audit event could not be stored", auditError);
    }
    return NextResponse.json({ success: true, article: withImageUrl(article) }, { status: 201 });
  } catch (error) {
    console.error("articles POST", error);
    try {
      const db = await getClinicalDatabase();
      await db.collection("etzan_article_media").deleteOne({ articleId });
    } catch { /* Keep the original save error as the primary result. */ }
    return NextResponse.json({ error: "تعذر حفظ المقال." }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: "مصدر الطلب غير صالح." }, { status: 403 });
  const actor = await requirePlatformRole(request, [...roles]);
  if (!actor) return NextResponse.json({ error: "غير مصرح." }, { status: 403 });

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "بيانات غير صالحة." }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "بيانات غير مكتملة." }, { status: 400 });
  }

  const data = body as Record<string, unknown>;
  const articleId = clean(data.articleId, 80);
  const status = clean(data.status, 20);
  if (!articleId) return NextResponse.json({ error: "معرّف المقال مطلوب." }, { status: 400 });
  if (status && !["draft", "published", "archived"].includes(status)) {
    return NextResponse.json({ error: "حالة المقال غير صالحة." }, { status: 400 });
  }

  const parsedImage = parseArticleImage(data.imageDataUrl);
  if (parsedImage.error) return NextResponse.json({ error: parsedImage.error }, { status: 400 });
  const removeImage = data.removeImage === true && !parsedImage.image;
  const contentChanged = ["title", "summary", "content", "category"].some(key => key in data);
  if (!status && !contentChanged && !parsedImage.image && !removeImage) {
    return NextResponse.json({ error: "لا توجد تغييرات للحفظ." }, { status: 400 });
  }

  try {
    const db = await getClinicalDatabase();
    const articles = db.collection("etzan_articles");
    const existing = await articles.findOne({ articleId });
    if (!existing) return NextResponse.json({ error: "المقال غير موجود." }, { status: 404 });

    const set: Record<string, unknown> = { updatedAt: new Date(), updatedBy: actor.userId };
    if (status) set.status = status;

    if (contentChanged) {
      const title = "title" in data ? clean(data.title, 180) : clean(existing.title, 180);
      const content = "content" in data ? clean(data.content, 12000) : clean(existing.content, 12000);
      const summary = "summary" in data ? clean(data.summary, 500) : clean(existing.summary, 500);
      const category = "category" in data ? clean(data.category, 80) : clean(existing.category, 80) || "معرفة مهنية";
      const retainsImage = parsedImage.image ? true : removeImage ? false : existing.hasImage === true;
      if (title.length < 2) return NextResponse.json({ error: "اكتب عنوان المقال." }, { status: 400 });
      if (content.length < 20 && !retainsImage) {
        return NextResponse.json({ error: "اكتب محتوى المقال أو أرفق صورة." }, { status: 400 });
      }
      Object.assign(set, {
        title, content, category,
        summary: summary || (content ? content.slice(0, 220) : "مقال مصور"),
        hasImage: retainsImage,
      });
    } else if (parsedImage.image || removeImage) {
      set.hasImage = parsedImage.image ? true : false;
    }

    if (parsedImage.image) {
      await db.collection("etzan_article_media").updateOne(
        { articleId },
        { $set: { articleId, ...parsedImage.image, updatedAt: new Date(), updatedBy: actor.userId }, $setOnInsert: { createdAt: new Date() } },
        { upsert: true },
      );
    }

    const result = await articles.updateOne({ articleId }, { $set: set });
    if (!result.matchedCount) return NextResponse.json({ error: "المقال غير موجود." }, { status: 404 });

    if (removeImage) await db.collection("etzan_article_media").deleteOne({ articleId });
    try {
      await db.collection("platform_audit_logs").insertOne({
        action: "article_updated", actorUserId: actor.userId, articleId,
        status: status || "content_edited", createdAt: new Date(),
      });
    } catch (auditError) {
      console.error("Article updated but audit event could not be stored", auditError);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("articles PATCH", error);
    return NextResponse.json({ error: "تعذر تحديث المقال." }, { status: 503 });
  }
}

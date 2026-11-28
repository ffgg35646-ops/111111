import { NextRequest, NextResponse } from "next/server";
import { getClinicalDatabase } from "@/lib/mongodb";
import { requirePlatformRole } from "@/lib/platform-auth";

export const runtime = "nodejs";
const editorRoles = ["admin", "platform_manager", "supervisor", "content_manager"] as const;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ articleId: string }> },
) {
  const { articleId } = await context.params;
  const moderation = request.nextUrl.searchParams.get("moderation") === "1";
  if (moderation) {
    const actor = await requirePlatformRole(request, [...editorRoles]);
    if (!actor) return NextResponse.json({ error: "غير مصرح." }, { status: 403 });
  }

  try {
    const db = await getClinicalDatabase();
    const articleFilter: Record<string, unknown> = moderation
      ? { articleId, hasImage: true }
      : { articleId, status: "published", hasImage: true };
    const article = await db.collection("etzan_articles").findOne(articleFilter, {
      projection: { _id: 0, articleId: 1 },
    });
    if (!article) return new NextResponse("Not found", { status: 404 });

    const media = await db.collection("etzan_article_media").findOne({ articleId }, {
      projection: { _id: 0, mimeType: 1, dataBase64: 1 },
    });
    if (!media || typeof media.dataBase64 !== "string" || !["image/jpeg", "image/png", "image/webp"].includes(String(media.mimeType))) {
      return new NextResponse("Not found", { status: 404 });
    }

    const bytes = Buffer.from(media.dataBase64, "base64");
    if (!bytes.length || bytes.length > 2 * 1024 * 1024) return new NextResponse("Invalid image", { status: 415 });
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": String(media.mimeType),
        "Content-Length": String(bytes.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": moderation ? "private, no-store" : "public, max-age=3600, stale-while-revalidate=86400",
      },
    });
  } catch (error) {
    console.error("Article image GET", error);
    return new NextResponse("Unable to load image", { status: 503 });
  }
}

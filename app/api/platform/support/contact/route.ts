import { NextRequest, NextResponse } from "next/server";
import { getClinicalDatabase } from "@/lib/mongodb";
import { requirePlatformRole } from "@/lib/platform-auth";

export const runtime = "nodejs";
const ADMIN_ROLES = ["admin", "platform_manager"] as const;

function normalizePhone(value: unknown) {
  return typeof value === "string" ? value.replace(/[^0-9]/g, "").slice(0, 20) : "";
}
function normalizeName(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 100) : "";
}
function makeWhatsAppUrl(phone: string) {
  return "https://wa.me/" + phone;
}

export async function GET(request: NextRequest) {
  const actor = await requirePlatformRole(request, ["admin", "platform_manager"]);
  const user = actor || await requirePlatformRole(request, ["support", "student", "trainee", "trainer", "consultant", "accountant", "content_manager", "quality_manager"]);
  if (!user) return NextResponse.json({ error: "سجّل الدخول أولاً." }, { status: 401 });
  try {
    const db = await getClinicalDatabase();
    const saved = await db.collection("platform_settings").findOne({ settingKey: "support_contact" }, { projection: { _id: 0, name: 1, phone: 1 } });
    const phone = normalizePhone(saved?.phone);
    return NextResponse.json({ contact: { name: normalizeName(saved?.name), phone, whatsappUrl: phone ? makeWhatsAppUrl(phone) : "" } }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "تعذر تحميل بيانات الدعم." }, { status: 503 });
  }
}

export async function PUT(request: NextRequest) {
  const actor = await requirePlatformRole(request, [...ADMIN_ROLES]);
  if (!actor) return NextResponse.json({ error: "ليست لديك صلاحية تعديل بيانات الدعم." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: "مصدر الطلب غير صالح." }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "بيانات غير صالحة." }, { status: 400 }); }
  const data = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const name = normalizeName(data.name);
  const phone = normalizePhone(data.phone);
  if (!name || phone.length < 8 || phone.length > 20) return NextResponse.json({ error: "أدخل اسم الدعم ورقم واتساب صحيحاً مع مفتاح الدولة، دون علامة + أو أصفار أو مسافات." }, { status: 400 });
  try {
    const db = await getClinicalDatabase();
    await db.collection("platform_settings").updateOne(
      { settingKey: "support_contact" },
      { $set: { settingKey: "support_contact", name, phone, updatedAt: new Date(), updatedByUserId: actor.userId } },
      { upsert: true },
    );
    return NextResponse.json({ ok: true, contact: { name, phone, whatsappUrl: makeWhatsAppUrl(phone) } });
  } catch {
    return NextResponse.json({ error: "تعذر حفظ بيانات الدعم." }, { status: 503 });
  }
}

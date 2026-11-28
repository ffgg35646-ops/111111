import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getClinicalDatabase } from "@/lib/mongodb";
import { requirePlatformRole } from "@/lib/platform-auth";
import { courses } from "@/lib/platform-catalog";
import { approvedCourseEnrollmentFilter } from "@/lib/platform-course-access";
import { calculateCommercePrice, consumeOrderCoupon } from "@/lib/platform-commerce";

export const runtime = "nodejs";

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "مصدر الطلب غير صالح." }, { status: 403 });
  }
  const learner = await requirePlatformRole(request, ["trainee"]);
  if (!learner) return NextResponse.json({ error: "سجّل الدخول بحساب المتدرب لحفظ طلب الكورس." }, { status: 401 });

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "بيانات الكورس غير صالحة." }, { status: 400 }); }
  const requestData = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const courseId = cleanText(requestData.courseId, 80);
  const couponCode = cleanText(requestData.couponCode, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (!courseId) return NextResponse.json({ error: "اختر كورسًا صالحًا." }, { status: 400 });

  try {
    const db = await getClinicalDatabase();
    const email = learner.email.toLowerCase();
    const orders = db.collection("platform_requests");
    const enrollment = await orders.findOne(approvedCourseEnrollmentFilter(courseId, email), { projection: { _id: 1 } });
    if (enrollment) return NextResponse.json({ success: true, alreadyEnrolled: true, email, courseId });

    const staticCourse = courses.find((item) => item.id === courseId);
    const storedCourse = staticCourse ? null : await db.collection("platform_course_content").findOne(
      { courseId, status: "published" },
      { projection: { _id: 0, courseId: 1, title: 1, mode: 1 } },
    );
    const course = staticCourse || (storedCourse ? {
      id: String(storedCourse.courseId),
      title: String(storedCourse.title || "دورة تدريبية"),
      mode: storedCourse.mode === "live" || storedCourse.mode === "hybrid" ? storedCourse.mode : "recorded" as const,
    } : null);
    if (!course) return NextResponse.json({ error: "الكورس غير موجود أو غير منشور." }, { status: 404 });

    const coursePrice = await db.collection("etzan_course_prices").findOne(
      { courseId, active: true }, { projection: { _id: 0, price: 1, currency: 1 } },
    );
    const existing = await orders.findOne(
      { email, courseId, kind: "course_enrollment", status: { $in: ["pending_review", "awaiting_payment"] } },
      { sort: { createdAt: -1 } },
    );
    if (existing) {
      if (existing.status === "pending_review" && coursePrice && typeof coursePrice.price === "number" && Number.isFinite(coursePrice.price) && coursePrice.price >= 0) {
        let pricing: Record<string, unknown>;
        if (coursePrice.price === 0) {
          const now = new Date();
          pricing = { status: "approved", paymentStatus: "paid", paymentProvider: "free", quotedAmount: 0, subtotalAmount: 0, discountAmount: 0, taxAmount: 0, vatRateBps: 0, pricesIncludeVat: true, currency: "SAR", couponCode: "", paidAt: now, approvedAt: now };
        } else {
          try {
            const breakdown = await calculateCommercePrice(db, coursePrice.price, "course", couponCode, true);
            const freeByCoupon = breakdown.totalAmount === 0 && Boolean(breakdown.couponCode);
            const now = new Date();
            pricing = {
              status: freeByCoupon ? "approved" : "awaiting_payment",
              paymentStatus: freeByCoupon ? "coupon_redeemed" : "payment_due",
              quotedAmount: breakdown.totalAmount, subtotalAmount: breakdown.subtotalAmount,
              discountAmount: breakdown.discountAmount, taxAmount: breakdown.taxAmount,
              vatRateBps: breakdown.vatRateBps, pricesIncludeVat: breakdown.pricesIncludeVat,
              currency: "SAR", couponCode: breakdown.couponCode || "",
              ...(freeByCoupon ? { paymentProvider: "coupon", couponRedeemedAt: now, approvedAt: now } : {}),
            };
          } catch (error) {
            return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر حساب سعر الدورة." }, { status: 400 });
          }
        }
        await orders.updateOne(
          { requestId: existing.requestId, status: "pending_review" },
          { $set: { ...pricing, courseTitle: course.title, deliveryMode: course.mode, userId: learner.userId, updatedAt: new Date() } },
        );
        const refreshed = await orders.findOne({ requestId: existing.requestId });
        if (!refreshed) return NextResponse.json({ error: "تعذر تحديث طلب الالتحاق القديم." }, { status: 503 });
        if (refreshed.paymentStatus === "coupon_redeemed") await consumeOrderCoupon(db, String(existing.requestId));
        return NextResponse.json({
          success: true, requestId: String(refreshed.requestId), status: String(refreshed.status),
          paymentStatus: String(refreshed.paymentStatus || "unpaid"),
          quotedAmount: typeof refreshed.quotedAmount === "number" ? refreshed.quotedAmount : null,
          email, courseId, courseTitle: course.title, reused: true,
        }, { headers: { "Cache-Control": "no-store" } });
      }
      return NextResponse.json({
        success: true, requestId: String(existing.requestId), status: String(existing.status),
        paymentStatus: String(existing.paymentStatus || "unpaid"),
        quotedAmount: typeof existing.quotedAmount === "number" ? existing.quotedAmount : null,
        email,
        courseId,
        reused: true,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    const record: Record<string, unknown> = {
      requestId: randomUUID(), courseOrderKey: email + ":" + courseId,
      kind: "course_enrollment", name: cleanText(learner.name, 100) || email.split("@")[0],
      userId: learner.userId, email, phone: "", courseId, courseTitle: course.title, deliveryMode: course.mode,
      status: "pending_review", paymentStatus: "unpaid", source: "course-detail-page",
      schemaVersion: 1, couponCode, createdAt: new Date(),
    };
    if (coursePrice && typeof coursePrice.price === "number" && Number.isFinite(coursePrice.price) && coursePrice.price >= 0) {
      if (coursePrice.price === 0) {
        const now = new Date();
        Object.assign(record, { status: "approved", paymentStatus: "paid", paymentProvider: "free", quotedAmount: 0, subtotalAmount: 0, discountAmount: 0, taxAmount: 0, vatRateBps: 0, pricesIncludeVat: true, currency: "SAR", paidAt: now, approvedAt: now });
      } else {
        try {
          const breakdown = await calculateCommercePrice(db, coursePrice.price, "course", couponCode, true);
          const couponFullyCoversOrder = breakdown.totalAmount === 0 && Boolean(breakdown.couponCode);
          const now = new Date();
          Object.assign(record, {
            status: couponFullyCoversOrder ? "approved" : "awaiting_payment",
            paymentStatus: couponFullyCoversOrder ? "coupon_redeemed" : "payment_due",
            quotedAmount: breakdown.totalAmount, subtotalAmount: breakdown.subtotalAmount,
            discountAmount: breakdown.discountAmount, taxAmount: breakdown.taxAmount,
            vatRateBps: breakdown.vatRateBps, pricesIncludeVat: breakdown.pricesIncludeVat,
            couponCode: breakdown.couponCode || "", currency: "SAR",
            ...(couponFullyCoversOrder ? { paymentProvider: "coupon", couponRedeemedAt: now, approvedAt: now } : {}),
          });
        } catch (error) {
          return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر حساب سعر الدورة." }, { status: 400 });
        }
      }
    } else if (couponCode) {
      return NextResponse.json({ error: "لا يمكن استخدام كود خصم قبل تفعيل سعر الدورة من الإدارة." }, { status: 409 });
    }
    await orders.insertOne(record);
    if (record.paymentStatus === "coupon_redeemed" && typeof record.couponCode === "string" && record.couponCode) await consumeOrderCoupon(db, String(record.requestId));
    return NextResponse.json({
      success: true, requestId: String(record.requestId), status: String(record.status),
      paymentStatus: String(record.paymentStatus),
      quotedAmount: typeof record.quotedAmount === "number" ? record.quotedAmount : null,
      email, courseId, courseTitle: course.title, reused: false,
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Automatic course order creation failed", error);
    return NextResponse.json({ error: "تعذر حفظ طلب الكورس. حاول تحديث الصفحة." }, { status: 503 });
  }
}

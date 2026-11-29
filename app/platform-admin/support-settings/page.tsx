"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle, Save } from "lucide-react";
import { PlatformLayout } from "@/components/platform-layout";

export default function SupportSettingsPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" }).then(async (r) => {
      const d = await r.json();
      if (!r.ok || !d.authenticated) { router.replace("/login?next=/platform-admin/support-settings"); return; }
      if (!["admin", "platform_manager"].includes(String(d.user?.role || ""))) { router.replace("/dashboard"); return; }
      const response = await fetch("/api/platform/support/contact", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر تحميل بيانات الدعم.");
      if (active) { setName(String(data.contact?.name || "")); setPhone(String(data.contact?.phone || "")); }
    }).catch((e) => { if (active) setError(e instanceof Error ? e.message : "تعذر تحميل بيانات الدعم."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [router]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/platform/support/contact", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, phone }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر حفظ بيانات الدعم.");
      setName(data.contact.name); setPhone(data.contact.phone); setNotice("تم حفظ بيانات الدعم وتحديث رابط واتساب للمستخدمين.");
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر حفظ بيانات الدعم."); }
    finally { setSaving(false); }
  }

  return <PlatformLayout title="بيانات الدعم" description="تحديد اسم فريق الدعم ورقم واتساب الذي يظهر للمستخدمين داخل مركز الدعم.">
    <section className="portal-card" style={{ maxWidth: 720, display: "grid", gap: 16 }}>
      {loading ? <p className="portal-empty">جارٍ تحميل بيانات الدعم...</p> : <form onSubmit={save} style={{ display: "grid", gap: 14 }}>
        <label style={{ display: "grid", gap: 7 }}>اسم الدعم<input required maxLength={100} value={name} onChange={e => setName(e.target.value)} placeholder="مثال: فريق دعم اتزان" className="portal-input"/></label>
        <label style={{ display: "grid", gap: 7 }}>رقم واتساب مع مفتاح الدولة<input required inputMode="numeric" maxLength={24} value={phone} onChange={e => setPhone(e.target.value)} placeholder="9665XXXXXXXX" className="portal-input"/></label>
        <small style={{ color: "#71828c", lineHeight: 1.8 }}>اكتب الرقم بالأرقام فقط مع مفتاح الدولة، من دون + أو مسافات. بعد الحفظ يتحول تلقائياً إلى رابط واتساب مباشر.</small>
        {phone.replace(/[^0-9]/g, "").length >= 8 && <a href={"https://wa.me/" + phone.replace(/[^0-9]/g, "")} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><MessageCircle size={18}/> معاينة رابط واتساب</a>}
        {error && <p role="alert" style={{ color: "#b42318" }}>{error}</p>}
        {notice && <p role="status" style={{ color: "#16805d" }}>{notice}</p>}
        <button type="submit" className="portal-button" disabled={saving}><Save size={16}/>{saving ? "جارٍ الحفظ..." : "حفظ بيانات الدعم"}</button>
      </form>}
    </section>
  </PlatformLayout>;
}

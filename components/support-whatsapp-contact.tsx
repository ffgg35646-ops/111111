"use client";

import { useEffect, useState } from "react";
import { MessageCircle, Headphones } from "lucide-react";

type Contact = { name: string; phone: string; whatsappUrl: string };

export function SupportWhatsAppContact() {
  const [contact, setContact] = useState<Contact | null>(null);
  useEffect(() => {
    let active = true;
    fetch("/api/platform/support/contact", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (response.ok && active && data.contact?.whatsappUrl) setContact(data.contact);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  return (
    <section className="support-contact-options" aria-label="خيارات التواصل مع الدعم">
      <a className="support-contact-whatsapp" href={contact?.whatsappUrl || undefined} target="_blank" rel="noopener noreferrer" aria-label="التواصل مع الدعم عبر واتساب">
        <MessageCircle size={22}/>
        <span><strong>تواصل عبر واتساب</strong><small>{contact?.name ? "الدعم: " + contact.name : "راسل فريق الدعم مباشرة"}</small></span>
      </a>
      <div className="support-contact-ticket"><Headphones size={20}/><span><strong>نظام التذاكر</strong><small>افتح تذكرة وتابع الردود من نفس الصفحة</small></span></div>
    </section>
  );
}

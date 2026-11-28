"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowRight, BookOpen, Share2, X } from "lucide-react";
import { PlatformLayout } from "@/components/platform-layout";
import styles from "../articles.module.css";

type Article = {
  articleId: string;
  title: string;
  summary: string;
  content: string;
  category: string;
  authorName: string;
  createdAt: string;
  hasImage?: boolean;
  imageUrl?: string;
};

export default function ArticleDetailPage() {
  const params = useParams<{ articleId: string }>();
  const articleId = typeof params.articleId === "string" ? params.articleId : "";
  const [article, setArticle] = useState<Article | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lightbox, setLightbox] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!articleId) return;
    let active = true;
    fetch("/api/content/articles?articleId=" + encodeURIComponent(articleId), { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "تعذر فتح المقال.");
        if (active) setArticle(data.article || null);
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "تعذر فتح المقال."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [articleId]);

  async function shareArticle() {
    if (!article || typeof window === "undefined") return;
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: article.title, text: article.summary || article.title, url });
      } else {
        await navigator.clipboard.writeText(url);
        setNotice("تم نسخ رابط المقال.");
      }
    } catch (reason) {
      if (reason instanceof Error && reason.name !== "AbortError") setNotice("تعذرت المشاركة من هذا المتصفح.");
    }
  }

  useEffect(() => {
    if (!lightbox) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setLightbox(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightbox]);

  return (
    <PlatformLayout
      title={article?.title || "المقال العلمي"}
      eyebrow="مركز المقالات والمعرفة"
      description={article?.summary || "قراءة المحتوى العلمي والمهني المنشور على منصة اتزان."}
    >
      {loading && <div className={styles.emptyState}>جارٍ فتح المقال...</div>}
      {error && <div className={styles.emptyState}>{error}<div style={{ marginTop: 14 }}><Link className={styles.readMore} href="/articles">العودة إلى المقالات</Link></div></div>}
      {article && !error && (
        <article className={styles.detailWrap}>
          <div className={styles.detailTop}>
            <Link href="/articles" className={styles.secondaryAction}><ArrowRight size={14}/> كل المقالات</Link>
            <div className={styles.actionRow}>
              <button type="button" className={styles.secondaryAction} onClick={() => void shareArticle()}><Share2 size={14}/> مشاركة</button>
            </div>
          </div>

          <span className={styles.cardKicker}>{article.category || (article.hasImage ? "محتوى مصور" : "مقال علمي")}</span>
          <h1 className={styles.detailTitle}>{article.title}</h1>
          {article.summary && <p className={styles.detailSummary}>{article.summary}</p>}
          <div className={styles.detailMeta}>
            {article.authorName || "فريق اتزان"} · {article.createdAt ? new Date(article.createdAt).toLocaleDateString("ar-SA") : ""}
          </div>

          {article.hasImage && article.imageUrl && (
            <button type="button" className={styles.detailImageButton} onClick={() => setLightbox(true)} aria-label="عرض الصورة بملء الشاشة">
              <img className={styles.detailImage} src={article.imageUrl} alt={article.title}/>
            </button>
          )}

          {article.content?.trim()
            ? <div className={styles.detailBody}>{article.content}</div>
            : article.hasImage
              ? <p className={styles.imageOnlyNote}><BookOpen size={14}/> محتوى مصور — اضغط على الصورة لعرضها بملء الشاشة.</p>
              : <div className={styles.emptyState}>لا يوجد نص مرفق بهذا المقال.</div>}

          {notice && <p role="status" className="portal-callout" style={{ marginTop: 16 }}>{notice}</p>}
        </article>
      )}

      {lightbox && article?.imageUrl && (
        <div className={styles.lightbox} role="dialog" aria-modal="true" aria-label="عرض صورة المقال" onClick={() => setLightbox(false)}>
          <button type="button" className={styles.lightboxClose} onClick={() => setLightbox(false)} aria-label="إغلاق الصورة"><X size={22}/></button>
          <img className={styles.lightboxImage} src={article.imageUrl} alt={article.title} onClick={event => event.stopPropagation()}/>
        </div>
      )}
    </PlatformLayout>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, BookOpen, Image as ImageIcon, Newspaper, Search } from "lucide-react";
import { PlatformLayout } from "@/components/platform-layout";
import styles from "./articles.module.css";

type Article = {
  articleId: string;
  title: string;
  summary: string;
  category: string;
  authorName: string;
  createdAt: string;
  hasImage?: boolean;
  imageUrl?: string;
};

export default function ArticlesPage() {
  const router = useRouter();
  const [items, setItems] = useState<Article[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("الكل");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/content/articles", { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "تعذر تحميل المقالات.");
        if (active) setItems(data.articles || []);
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "تعذر تحميل المقالات."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const legacyId = new URLSearchParams(window.location.search).get("article");
    if (legacyId) router.replace("/articles/" + encodeURIComponent(legacyId));
  }, [router]);

  const categories = useMemo(
    () => ["الكل", ...Array.from(new Set(items.map(article => article.category).filter(Boolean))).sort((a, b) => a.localeCompare(b, "ar"))],
    [items],
  );
  const filtered = items.filter(article => {
    const matchesCategory = category === "الكل" || article.category === category;
    const searchText = [article.title, article.summary, article.category, article.authorName].join(" ").toLocaleLowerCase("ar");
    return matchesCategory && searchText.includes(query.trim().toLocaleLowerCase("ar"));
  });

  return (
    <PlatformLayout title="المقالات العلمية" description="مقالات ومحتوى بصري علمي ومهني. افتح أي بطاقة لقراءة المقال كاملاً أو مشاهدة الصورة بحجمها الكامل.">
      <div className={styles.toolbar}>
        <Search size={18} color="#6e8b92"/>
        <input
          className={styles.searchInput}
          aria-label="البحث في المقالات"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="ابحث بعنوان المقال أو موضوعه..."
        />
      </div>

      <div className={styles.filters}>
        {categories.map(item => (
          <button
            type="button"
            key={item}
            className={styles.filterButton + (category === item ? " " + styles.filterActive : "")}
            onClick={() => setCategory(item)}
          >
            {item}
          </button>
        ))}
      </div>

      {loading && <div className={styles.emptyState}>جارٍ تحميل المقالات العلمية...</div>}
      {error && <div className={styles.emptyState}>{error}</div>}
      {!loading && !error && filtered.length === 0 && (
        <div className={styles.emptyState}>لا توجد مقالات مطابقة للبحث حالياً.</div>
      )}

      <div className={styles.cardGrid}>
        {filtered.map(article => (
          <Link className={styles.articleCard} href={"/articles/" + encodeURIComponent(article.articleId)} key={article.articleId}>
            {article.hasImage && article.imageUrl
              ? <img className={styles.cardImage} src={article.imageUrl} alt={article.title}/>
              : <div className={styles.cardImageEmpty}><BookOpen size={30}/></div>}
            <div className={styles.cardBody}>
              <span className={styles.cardKicker}>{article.category || (article.hasImage ? "محتوى مصور" : "مقال علمي")}</span>
              <h2 className={styles.cardTitle}>{article.title}</h2>
              {article.summary && <p className={styles.cardExcerpt}>{article.summary}</p>}
              <div className={styles.cardMeta}>
                <span>{article.authorName || "فريق اتزان"}</span>
                <span className={styles.readMore}>{article.hasImage && !article.summary ? <ImageIcon size={13}/> : <ArrowLeft size={13}/>} فتح المحتوى</span>
              </div>
            </div>
          </Link>
        ))}
      </div>

      <div className="portal-callout" style={{ marginTop: 20 }}>
        <Newspaper size={16}/> المحتوى المنشور هنا لأغراض المعرفة والتدريب المهني، ولا يمثل تشخيصاً أو بديلاً عن التقييم المختص.
      </div>
    </PlatformLayout>
  );
}

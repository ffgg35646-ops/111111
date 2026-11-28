"use client";

import type { FormEvent, ChangeEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Archive, FileImage, ImagePlus, Newspaper, RefreshCw, Send, Trash2, X, Edit3 } from "lucide-react";
import { PlatformLayout } from "@/components/platform-layout";
import styles from "../../articles/articles.module.css";

type Article = {
  articleId: string;
  title: string;
  summary: string;
  content: string;
  category: string;
  status: string;
  authorName: string;
  createdAt: string;
  hasImage?: boolean;
  imageUrl?: string;
};
type ArticleForm = { title: string; content: string };
const emptyForm: ArticleForm = { title: "", content: "" };
const maxImageBytes = 2 * 1024 * 1024;

export default function ContentAdminPage() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [form, setForm] = useState<ArticleForm>(emptyForm);
  const [editing, setEditing] = useState("");
  const [publish, setPublish] = useState(false);
  const [imageDataUrl, setImageDataUrl] = useState("");
  const [existingImage, setExistingImage] = useState("");
  const [removeImage, setRemoveImage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function load() {
    const response = await fetch("/api/content/articles?moderation=1", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "تعذر تحميل المقالات.");
    setArticles(data.articles || []);
  }

  useEffect(() => {
    let active = true;
    fetch("/api/content/articles?moderation=1", { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "تعذر تحميل المقالات.");
        if (active) setArticles(data.articles || []);
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "تعذر تحميل المقالات."); });
    return () => { active = false; };
  }, []);

  function reset() {
    setEditing("");
    setForm(emptyForm);
    setPublish(false);
    setImageDataUrl("");
    setExistingImage("");
    setRemoveImage(false);
    setError("");
    if (fileRef.current) fileRef.current.value = "";
  }

  function edit(article: Article) {
    setEditing(article.articleId);
    setForm({ title: article.title || "", content: article.content || "" });
    setPublish(article.status === "published");
    setImageDataUrl("");
    setExistingImage(article.hasImage ? article.imageUrl || "" : "");
    setRemoveImage(false);
    setError("");
    setNotice("");
    if (fileRef.current) fileRef.current.value = "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function chooseImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("اختر صورة JPG أو PNG أو WebP.");
      event.target.value = "";
      return;
    }
    if (file.size > maxImageBytes) {
      setError("حجم الصورة يجب ألا يتجاوز 2 ميجابايت.");
      event.target.value = "";
      return;
    }
    setError("");
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageDataUrl(reader.result);
        setRemoveImage(false);
      } else {
        setError("تعذرت قراءة الصورة. جرّب ملفاً آخر.");
      }
    };
    reader.onerror = () => setError("تعذرت قراءة الصورة. جرّب ملفاً آخر.");
    reader.readAsDataURL(file);
  }

  function clearImage() {
    if (imageDataUrl) {
      setImageDataUrl("");
    } else if (existingImage) {
      setExistingImage("");
      setRemoveImage(true);
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (form.title.trim().length < 2) {
      setError("اكتب عنوان المقال.");
      return;
    }
    if (form.content.trim().length < 20 && !imageDataUrl && !existingImage) {
      setError("اكتب محتوى المقال أو أرفق صورة.");
      return;
    }

    setBusy(true);
    try {
      const payload = editing
        ? { articleId: editing, ...form, imageDataUrl, removeImage, status: publish ? "published" : "draft" }
        : { ...form, imageDataUrl, publish };
      const response = await fetch("/api/content/articles", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر حفظ المقال.");
      reset();
      setNotice(editing ? "تم تحديث المقال بنجاح." : "تم حفظ المقال.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر الحفظ. تحقق من صلاحية الحساب.");
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(articleId: string, status: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/content/articles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ articleId, status }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر تحديث المقال.");
      setNotice(status === "published" ? "تم نشر المقال." : status === "archived" ? "تمت أرشفة المقال." : "تمت استعادة المقال كمسودة.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر تحديث المقال.");
    } finally {
      setBusy(false);
    }
  }

  const preview = imageDataUrl || existingImage;

  return (
    <PlatformLayout title="إدارة المقالات العلمية" description="اكتب مقالاً أو ارفع صورة مستقلة، ثم انشره ليظهر للمتدربين في مركز المقالات.">
      <div className={styles.adminPage}>
        <section className={styles.editorPanel}>
          <div className={styles.editorHeading}>
            <div>
              <h2>{editing ? "تحرير المقال" : "إضافة محتوى علمي جديد"}</h2>
              <p>يكفي عنوان مع نص المقال أو صورة. ويمكن نشر صورة فقط دون كتابة نص.</p>
            </div>
            {editing && <button type="button" className={styles.secondaryAction} onClick={reset}><X size={14}/> إلغاء التحرير</button>}
          </div>

          <form className={styles.editorForm} onSubmit={save}>
            <label className={styles.field}>
              عنوان المقال
              <input
                className={styles.textInput}
                required
                minLength={2}
                maxLength={180}
                value={form.title}
                onChange={event => setForm(current => ({ ...current, title: event.target.value }))}
                placeholder="اكتب عنواناً واضحاً للمقال"
              />
            </label>

            <label className={styles.field}>
              نص المقال
              <textarea
                className={styles.textArea}
                maxLength={12000}
                rows={12}
                value={form.content}
                onChange={event => setForm(current => ({ ...current, content: event.target.value }))}
                placeholder="اكتب المقال هنا... ويمكن ترك الحقل فارغاً عند نشر صورة فقط."
              />
              <span className={styles.helper}>النص اختياري عند إرفاق صورة. اترك سطراً فارغاً بين الفقرات لتنظيم القراءة.</span>
            </label>

            <div className={styles.field}>
              صورة المقال
              <div className={styles.uploadBox}>
                <div>
                  <div className={styles.uploadTitle}><span className={styles.uploadIcon}><ImagePlus size={20}/></span><span>أرفق صورة داخل المقال أو انشر الصورة وحدها</span></div>
                  <p className={styles.helper}>JPG أو PNG أو WebP · بحد أقصى 2 ميجابايت للصورة الواحدة.</p>
                </div>
                <label className={styles.uploadButton}>
                  <ImagePlus size={15}/> اختيار صورة
                  <input ref={fileRef} className={styles.hiddenFile} type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseImage}/>
                </label>
              </div>
              {preview && (
                <div className={styles.previewWrap}>
                  <img className={styles.previewImage} src={preview} alt="معاينة صورة المقال"/>
                  <button type="button" className={styles.removeImage} onClick={clearImage} aria-label="إزالة الصورة"><Trash2 size={16}/></button>
                </div>
              )}
              {removeImage && <span className={styles.helper}>ستتم إزالة الصورة الحالية عند حفظ التعديلات.</span>}
            </div>

            <div className={styles.formFooter}>
              <label className={styles.publishToggle}>
                <input type="checkbox" checked={publish} onChange={event => setPublish(event.target.checked)}/>
                نشر المقال فور الحفظ
              </label>
              <div className={styles.actionRow}>
                {editing && <button type="button" className={styles.secondaryAction} onClick={reset} disabled={busy}>إلغاء</button>}
                <button type="submit" className={styles.primaryAction} disabled={busy}>
                  <Send size={14}/>{busy ? "جارٍ الحفظ..." : editing ? "حفظ التعديلات" : "حفظ المقال"}
                </button>
              </div>
            </div>
          </form>
          {error && <p role="alert" className={styles.notice + " " + styles.error}>{error}</p>}
          {notice && <p role="status" className={styles.notice + " " + styles.success}>{notice}</p>}
        </section>

        <div className={styles.listHeading}>
          <div><h2><Newspaper size={17}/> المقالات المسجلة</h2><p>{articles.length} مقالاً</p></div>
          <button type="button" className={styles.secondaryAction} onClick={() => load().catch(reason => setError(reason.message))} disabled={busy}><RefreshCw size={13}/> تحديث</button>
        </div>

        <div className={styles.adminList}>
          {articles.map(article => (
            <article className={styles.adminItem} key={article.articleId}>
              {article.hasImage && article.imageUrl
                ? <img className={styles.adminThumb} src={article.imageUrl} alt=""/>
                : <span className={styles.adminThumbEmpty}><FileImage size={22}/></span>}
              <div className={styles.adminItemInfo}>
                <span className={styles.pill}>{article.status === "published" ? "منشور" : article.status === "archived" ? "مؤرشف" : "مسودة"}{article.hasImage ? " · يحتوي على صورة" : ""}</span>
                <h3>{article.title}</h3>
                <p>{article.summary || article.content || "مقال مصور"}</p>
                <div className={styles.adminMeta}>{article.authorName || "فريق اتزان"} · {new Date(article.createdAt).toLocaleDateString("ar-SA")}</div>
              </div>
              <div className={styles.adminItemActions}>
                <button type="button" className={styles.secondaryAction} onClick={() => edit(article)}><Edit3 size={13}/> تحرير</button>
                {article.status !== "published" && <button type="button" className={styles.primaryAction} onClick={() => void changeStatus(article.articleId, "published")} disabled={busy}><Send size={13}/> نشر</button>}
                {article.status !== "archived" && <button type="button" className={styles.secondaryAction} onClick={() => void changeStatus(article.articleId, "archived")} disabled={busy}><Archive size={13}/> أرشفة</button>}
                {article.status === "archived" && <button type="button" className={styles.secondaryAction} onClick={() => void changeStatus(article.articleId, "draft")} disabled={busy}>استعادة</button>}
              </div>
            </article>
          ))}
          {!articles.length && <div className={styles.emptyState}>لا توجد مقالات حتى الآن. أضف أول مقال أو صورة من النموذج أعلاه.</div>}
        </div>
      </div>
    </PlatformLayout>
  );
}

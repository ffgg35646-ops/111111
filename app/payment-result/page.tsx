"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {PlatformLayout} from "@/components/platform-layout";
export default function PaymentResultPage(){
 const [state,setState]=useState("checking"),[message,setMessage]=useState("جارٍ التحقق من العملية لدى الخادم."),[kind,setKind]=useState(""),[courseId,setCourseId]=useState(""),[joinUrl,setJoinUrl]=useState(""),[invoiceId,setInvoiceId]=useState(""),[returnTo,setReturnTo]=useState("/wallet");
 useEffect(()=>{const q=new URLSearchParams(window.location.search),id=q.get("id")||"",requestId=q.get("requestId")||"",walletRequestId=q.get("walletRequestId")||"",topupId=q.get("walletTopupId")||"";let active=true;
 const complete=(d:Record<string,unknown>)=>{if(!active)return;setState("paid");setMessage("تم تأكيد العملية بنجاح.");setKind(typeof d.kind==="string"?d.kind:"");setCourseId(typeof d.courseId==="string"?d.courseId:"");setInvoiceId(typeof d.invoiceId==="string"?d.invoiceId:"");if(typeof d.returnTo==="string"&&d.returnTo.startsWith("/")&&!d.returnTo.startsWith("//"))setReturnTo(d.returnTo);const m=d.zoomMeeting&&typeof d.zoomMeeting==="object"?d.zoomMeeting as Record<string,unknown>:{};if(typeof m.joinUrl==="string")setJoinUrl(m.joinUrl);};
 if(walletRequestId){fetch("/api/platform/wallet/purchase?"+new URLSearchParams({requestId:walletRequestId}),{cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||"عملية المحفظة غير مكتملة.");complete({kind:d.order?.kind,courseId:d.order?.courseId,zoomMeeting:d.order?.zoomMeeting,invoiceId:d.order?.invoiceId});}).catch(e=>{if(active){setState("error");setMessage(e.message||"تعذر التحقق من المحفظة.")}});}
 else if(topupId&&id){fetch("/api/payments/moyasar/verify?"+new URLSearchParams({id,walletTopupId:topupId}),{cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر التحقق من الشحن.");if(d.paid)complete(d);else{setState("pending");setMessage(d.message||"لم يتأكد الشحن بعد؛ لن يضاف الرصيد قبل تأكيد Moyasar.");}}).catch(e=>{if(active){setState("error");setMessage(e.message||"تعذر التحقق من الشحن.")}});}
 else if(id&&requestId){fetch("/api/payments/moyasar/verify?"+new URLSearchParams({id,requestId}),{cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error);if(!active)return;if(d.paid){complete(d);if(d.kind==="consultation"&&typeof d.zoomMeeting?.joinUrl==="string")setJoinUrl(d.zoomMeeting.joinUrl)}else{setState("pending");setMessage(d.message||"لم يؤكد مزود الدفع نجاح العملية بعد.");}}).catch(e=>{if(active){setState("error");setMessage(e.message||"تعذر التحقق من الدفع.")}});}
 else Promise.resolve().then(()=>{setState("error");setMessage("بيانات العودة من بوابة الدفع غير مكتملة.");});
 return()=>{active=false};},[]);
 return <PlatformLayout title="نتيجة العملية" description="التحقق من حالة الدفع أو خصم المحفظة لدى الخادم.">
  <section className="portal-card"><strong>{state==="paid"?"تمت العملية":state==="checking"?"جارٍ التحقق":"لم يكتمل التأكيد"}</strong><p>{message}</p>
   {state==="paid"&&invoiceId&&<p><Link className="portal-button secondary" href={"/invoices/"+invoiceId}>عرض الفاتورة</Link></p>}
   {state==="paid"&&kind==="wallet_topup"&&<div style={{display:"grid",gap:10,marginTop:14}}><h2>تم شحن المحفظة</h2><Link className="portal-button" href="/wallet">عرض الرصيد والحركات</Link>{returnTo!=="/wallet"&&<Link className="portal-button secondary" href={returnTo}>العودة لإكمال الشراء</Link>}</div>}
   {state==="paid"&&kind==="course_enrollment"&&courseId&&<div style={{display:"grid",gap:10,marginTop:14}}><p>تم تفعيل الكورس.</p><Link className="portal-button" href={"/academy/"+encodeURIComponent(courseId)}>ابدأ التعلم</Link><Link href="/dashboard">لوحة المتدرب</Link></div>}
   {state==="paid"&&kind==="membership"&&<Link href="/membership">إدارة العضوية</Link>}
   {state==="paid"&&kind==="book_order"&&<Link href="/my-books">الانتقال إلى كتبي</Link>}
   {state==="paid"&&joinUrl&&<a className="portal-button" href={joinUrl} target="_blank" rel="noreferrer">الدخول إلى الاستشارة عبر Zoom</a>}
   {state==="paid"&&!["wallet_topup","course_enrollment","membership","book_order"].includes(kind)&&!joinUrl&&<Link href="/dashboard">العودة إلى حسابك</Link>}
   {state!=="paid"&&<Link href="/wallet">فتح المحفظة</Link>}
  </section>
 </PlatformLayout>;
}
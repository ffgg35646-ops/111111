"use client";
import {useState} from "react";
import type {FormEvent} from "react";
import {useRouter} from "next/navigation";
import {LoaderCircle,Tag,Wallet} from "lucide-react";
type Props={courseId:string;courseTitle:string};
export function CoursePurchaseButton({courseId,courseTitle}:Props){
 const router=useRouter(),[couponCode,setCouponCode]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 async function purchase(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setBusy(true);setError("");setNotice("");
  try{
   const response=await fetch("/api/platform/requests/course-order",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({courseId,couponCode})});
   const data=await response.json();if(!response.ok)throw new Error(data.error||"تعذر إنشاء طلب شراء الكورس.");
   if(data.alreadyEnrolled||(data.status==="approved"&&["paid","coupon_redeemed"].includes(String(data.paymentStatus)))){router.push("/academy/"+encodeURIComponent(courseId));router.refresh();return;}
   if(data.status==="awaiting_payment"&&typeof data.requestId==="string"&&typeof data.email==="string"){
    router.push("/pay-request?"+new URLSearchParams({requestId:data.requestId,email:data.email,courseId}).toString());return;
   }
   if(data.status==="pending_review"){setNotice("تم تسجيل طلبك. بعد اعتماد سعر الكورس ستتمكن من إكمال الشراء من رصيد محفظتك.");return;}
   throw new Error("لم تُجهّز المنصة طلب شراء قابلًا للدفع.");
  }catch(cause){setError(cause instanceof Error?cause.message:"تعذر بدء الشراء.");}finally{setBusy(false);}
 }
 return <form onSubmit={purchase} style={{display:"grid",gap:12,marginTop:14}}>
  <div><strong>شراء {courseTitle}</strong><p style={{color:"#71848a",fontSize:12,margin:"5px 0 0"}}>يُخصم سعر الكورس من محفظتك بالريال السعودي، ولا يفتح المحتوى إلا بعد اعتماد الخصم.</p></div>
  <label style={{display:"grid",gap:6}}><span><Tag size={13} style={{display:"inline",verticalAlign:"middle"}}/> كود خصم (اختياري)</span><input value={couponCode} onChange={e=>setCouponCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g,"").slice(0,40))} maxLength={40} autoComplete="off" placeholder="أدخل كود الخصم" disabled={busy}/></label>
  {error&&<p role="alert" style={{color:"#a33",margin:0}}>{error}</p>}{notice&&<p role="status" className="portal-callout" style={{margin:0}}>{notice}</p>}
  <button className="portal-button" type="submit" disabled={busy}>{busy?<><LoaderCircle size={15}/> جارٍ تجهيز الطلب...</>:<><Wallet size={15}/> شراء من المحفظة</>}</button>
 </form>;
}
"use client";
import {useEffect,useRef,useState} from "react";
import Script from "next/script";
import {useRouter} from "next/navigation";
import {PlatformLayout} from "@/components/platform-layout";
declare global{interface Window{Moyasar?:{init:(options:Record<string,unknown>)=>void}}}
type Intent={id:string;clientSecret:string;amount:number;currency:string;description:string;publishableApiKey:string;callbackUrl:string;saveCard?:boolean};
type Order={kind:string;status:string;quotedAmount?:number;currency?:string;paymentStatus?:string;courseTitle?:string};
type MoyasarPayment={id?:string;source?:{token?:string}};
const apple=process.env.NEXT_PUBLIC_MOYASAR_APPLE_PAY_VALIDATE_MERCHANT_URL||"",walletKinds=new Set(["course_enrollment","classroom_registration","consultation"]);
const money=(v:number)=>new Intl.NumberFormat("ar-SA",{style:"currency",currency:"SAR"}).format(v);
export default function PayRequestPage(){
 const router=useRouter(),[requestId,setRequestId]=useState(""),[email,setEmail]=useState(""),[intent,setIntent]=useState<Intent|null>(null),[ready,setReady]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[order,setOrder]=useState<Order|null>(null),[orderLoading,setOrderLoading]=useState(true),[balance,setBalance]=useState<number|null>(null),[purchaseBusy,setPurchaseBusy]=useState(false),initialized=useRef("");
 useEffect(()=>{const q=new URLSearchParams(window.location.search),id=q.get("requestId")||"",mail=q.get("email")||"";const timer=window.setTimeout(()=>{setRequestId(id);setEmail(mail);},0);return()=>window.clearTimeout(timer);},[]);
 useEffect(()=>{if(!requestId||!email)return;let active=true;
  fetch("/api/platform/requests?"+new URLSearchParams({requestId,email}),{cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر تحميل الطلب.");if(active)setOrder(d)}).catch(e=>{if(active)setError(e instanceof Error?e.message:"تعذر تحميل الطلب.")}).finally(()=>{if(active)setOrderLoading(false)});
  fetch("/api/platform/wallet",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(d=>{if(active&&d?.wallet)setBalance(Number(d.wallet.balance)||0)}).catch(()=>{});return()=>{active=false};
 },[requestId,email]);
 useEffect(()=>{if(!intent||!ready||!window.Moyasar||initialized.current===intent.id)return;const node=document.querySelector(".mysr-form");if(!node)return;node.innerHTML="";
 const opts:Record<string,unknown>={element:".mysr-form",amount:intent.amount,currency:intent.currency,description:intent.description,publishable_api_key:intent.publishableApiKey,callback_url:intent.callbackUrl,methods:apple?["creditcard","applepay"]:["creditcard"],supported_networks:["mada","visa","mastercard","amex","unionpay"],use_payment_intent:true,payment_intent:{id:intent.id,client_secret:intent.clientSecret},credit_card:{save_card:intent.saveCard===true},
 on_completed:async(payment:MoyasarPayment)=>{if(intent.saveCard&&payment.id&&payment.source?.token){try{const r=await fetch("/api/payments/moyasar/save-token",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({requestId,paymentId:payment.id,token:payment.source.token})});const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر حفظ بطاقة التجديد.");setNotice("تم حفظ وسيلة الدفع للتجديد.");}catch(e){setNotice(e instanceof Error?e.message:"تعذر حفظ البطاقة؛ سيبقى التجديد يدوياً.");}}}};
 if(apple)opts.apple_pay={country:"SA",label:"ETZAN | اتزان",validate_merchant_url:apple,save_card:intent.saveCard===true};window.Moyasar.init(opts);initialized.current=intent.id;
 },[intent,ready,requestId]);
 async function prepare(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setLoading(true);setError("");setIntent(null);initialized.current="";try{const r=await fetch("/api/payments/moyasar/intent",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({requestId,email})});const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر تجهيز الدفع.");setIntent(d);}catch(e){setError(e instanceof Error?e.message:"تعذر تجهيز الدفع.")}finally{setLoading(false)}}
 async function payWallet(){setPurchaseBusy(true);setError("");try{const r=await fetch("/api/platform/wallet/purchase",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({requestId})});const d=await r.json();if(!r.ok){if(r.status===402&&d.insufficientBalance){const q=new URLSearchParams({requiredAmount:String(d.requiredAmount||order?.quotedAmount||""),requestId,email,returnTo:"/pay-request?requestId="+encodeURIComponent(requestId)+"&email="+encodeURIComponent(email)});router.push("/wallet?"+q.toString());return;}throw new Error(d.error||"تعذر الخصم من المحفظة.");}router.push("/payment-result?walletRequestId="+encodeURIComponent(requestId));}catch(e){setError(e instanceof Error?e.message:"تعذر الدفع من المحفظة.")}finally{setPurchaseBusy(false)}}
 const walletOrder=Boolean(order&&walletKinds.has(order.kind)&&order.status==="awaiting_payment"&&["payment_due","failed"].includes(String(order.paymentStatus))&&Number(order.quotedAmount)>0&&order.currency==="SAR");
 return <PlatformLayout title="إتمام الدفع" description="ادفع خدمات اتزان المؤهلة من رصيد المحفظة بالريال السعودي.">
  <Script src="https://cdn.moyasar.com/mpf/2.3.0/moyasar.js" strategy="afterInteractive" onLoad={()=>setReady(true)}/><link rel="stylesheet" href="https://cdn.moyasar.com/mpf/2.3.0/moyasar.css"/>
  <div className="portal-callout">الدورات والفصول والاستشارات تُسدد من المحفظة. العضويات والباقات وطلبات الكتب وتأجير القاعات تبقى في بوابة الدفع المباشر حالياً.</div>
  <form className="portal-card" onSubmit={prepare} style={{display:"grid",gap:12,marginTop:14}}>
   <label>رقم الطلب<input required value={requestId} onChange={e=>setRequestId(e.target.value)} placeholder="UUID"/></label>
   <label>البريد الإلكتروني<input required type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label>
   <button type="button" className="portal-button secondary" onClick={()=>router.push("/wallet")}>فتح المحفظة</button>
   {orderLoading&&requestId&&<p>جارٍ تحميل الطلب...</p>}
   {walletOrder&&<div className="portal-callout" style={{margin:0}}><strong>{order?.courseTitle||"الخدمة"} · {money(Number(order?.quotedAmount)||0)}</strong><p>رصيد المحفظة: {balance===null?"جارٍ التحميل":money(balance)}</p><button type="button" className="portal-button" disabled={purchaseBusy||orderLoading} onClick={payWallet}>{purchaseBusy?"جارٍ الخصم...":"تأكيد الدفع من المحفظة"}</button></div>}
   {order&&!walletOrder&&walletKinds.has(order.kind)&&order.status==="awaiting_payment"&&order.paymentStatus==="payment_initiated"&&<p className="portal-callout">توجد محاولة دفع إلكتروني سابقة لم تُحسم بعد. لا تبدأ خصماً جديداً من المحفظة قبل تحديث حالة العملية السابقة.</p>}
   {order&&!walletOrder&&walletKinds.has(order.kind)&&order.paymentStatus!=="payment_initiated"&&<p className="portal-callout">الطلب لم يصل إلى اعتماد السعر أو لا يحتوي على مبلغ مستحق صالح. سيظهر الدفع بالمحفظة بعد اعتماد الإدارة.</p>}
   {(!order||!walletKinds.has(order.kind))&&<button className="portal-button" disabled={loading||!requestId||!email}>{loading?"جارٍ تجهيز بوابة الدفع...":"متابعة إلى الدفع المباشر"}</button>}
  </form>
  {error&&<p role="alert" style={{color:"#a33"}}>{error}</p>}{notice&&<p role="status">{notice}</p>}
  {intent&&<section className="portal-card" style={{marginTop:14}}><h2>المبلغ: {(intent.amount/100).toFixed(2)} SAR</h2><p style={{fontSize:12,color:"#71848a"}}>بيانات البطاقة تُدخل في نموذج Moyasar ولا تحفظ اتزان رقم البطاقة أو رمز الأمان.</p>{ready?<div className="mysr-form"/>:<p>جارٍ تحميل نموذج الدفع...</p>}</section>}
 </PlatformLayout>;
}
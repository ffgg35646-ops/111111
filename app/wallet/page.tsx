"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import Script from "next/script";
import {PlatformLayout} from "@/components/platform-layout";
declare global{interface Window{Moyasar?:{init:(options:Record<string,unknown>)=>void}}}
type Tx={reference:string;type:string;amount:number;balanceAfter:number;description:string;createdAt:string};
type Aft={topupId:string;amount:number;currency:string;description:string;callbackUrl:string;publishableApiKey:string;methods:string[];sender:Record<string,string>;recipient:Record<string,string>;applePayValidationUrl:string};
const money=(v:number)=>new Intl.NumberFormat("ar-SA",{style:"currency",currency:"SAR",minimumFractionDigits:2}).format(v),blank={firstName:"",lastName:"",address:"",idType:"PASN",id:"",phoneNumber:"",locality:"",countryCode:"SA"};
export default function WalletPage(){
 const [balance,setBalance]=useState<number|null>(null),[transactions,setTransactions]=useState<Tx[]>([]),[enabled,setEnabled]=useState(false),[limits,setLimits]=useState({minimumSar:10,maximumSar:10000}),[amount,setAmount]=useState("100"),[sender,setSender]=useState(blank),[checkout,setCheckout]=useState<Aft|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const initialized=useRef("");const returnTo=typeof window==="undefined"?"/wallet":new URLSearchParams(window.location.search).get("returnTo")||"/wallet";
 useEffect(()=>{const requested=new URLSearchParams(window.location.search).get("requiredAmount");if(requested&&Number.isFinite(Number(requested))&&Number(requested)>0){const timer=window.setTimeout(()=>setAmount(String(Math.ceil(Number(requested)*100)/100)),0);return()=>window.clearTimeout(timer);}},[]);
 useEffect(()=>{let active=true;fetch("/api/platform/wallet",{cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر تحميل المحفظة.");if(active){setBalance(Number(d.wallet.balance)||0);setTransactions(d.transactions||[]);setEnabled(d.topupsEnabled===true);if(d.topupLimits)setLimits(d.topupLimits)}}).catch(e=>{if(active)setError(e.message||"تعذر تحميل المحفظة.")});return()=>{active=false}},[]);
 useEffect(()=>{if(!checkout||!ready||!window.Moyasar||initialized.current===checkout.topupId)return;const node=document.querySelector(".wallet-mysr-form");if(!node)return;node.innerHTML="";
 const opts:Record<string,unknown>={element:".wallet-mysr-form",amount:checkout.amount,currency:checkout.currency,description:checkout.description,publishable_api_key:checkout.publishableApiKey,callback_url:checkout.callbackUrl,methods:checkout.methods,sender:checkout.sender,recipient:checkout.recipient};
 if(checkout.applePayValidationUrl)opts.apple_pay={country:"SA",supported_countries:["SA","EG","IQ"],label:"ETZAN | اتزان",validate_merchant_url:checkout.applePayValidationUrl};window.Moyasar.init(opts);initialized.current=checkout.topupId;},[checkout,ready]);
 async function start(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError("");setNotice("");setCheckout(null);initialized.current="";try{const r=await fetch("/api/platform/wallet/topups",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({amountSar:Number(amount),sender,returnTo})});const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر تجهيز الشحن.");setCheckout(d);setNotice("أكمل الدفع في نموذج Moyasar؛ سيضاف الرصيد بعد التحقق الخادمي.");}catch(err){setError(err instanceof Error?err.message:"تعذر بدء الشحن.");}finally{setBusy(false);}}
 return <PlatformLayout title="محفظتي" description="رصيد موحد بالريال السعودي لخدمات اتزان.">
  <Script src="https://cdn.moyasar.com/mpf/2.3.0/moyasar.js" strategy="afterInteractive" onLoad={()=>setReady(true)}/><link rel="stylesheet" href="https://cdn.moyasar.com/mpf/2.3.0/moyasar.css"/>
  <section className="portal-card" style={{marginBottom:16}}><span className="portal-chip">الرصيد المتاح · SAR</span><h2 style={{fontSize:32,color:"#147f76"}}>{balance===null?"جارٍ التحميل":money(balance)}</h2><p>هذا الرصيد مخصص للدورات والخدمات والاستشارات وجلسات المحاكاة ذات الأسعار المعتمدة.</p></section>
  {error&&<p role="alert" style={{color:"#a33"}}>{error}</p>}{notice&&<p role="status" className="portal-callout">{notice}</p>}
  <section className="portal-card" style={{marginBottom:16}}><h2>شحن المحفظة</h2>
  {!enabled?<div className="portal-callout">الشحن الإلكتروني غير مفعّل بعد. يتطلب تفعيل AFT لحساب التاجر لدى Moyasar وتجهيز بيانات المستفيد التجاري. لن يضاف أي رصيد دون تأكيد الدفع من Moyasar.</div>:
  <form onSubmit={start} style={{display:"grid",gap:10}}>
   <label>المبلغ بالريال السعودي<input type="number" min={limits.minimumSar} max={limits.maximumSar} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)} required/><small>من {limits.minimumSar} إلى {limits.maximumSar} ريال</small></label>
   <div className="portal-grid" style={{gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:10}}>
    <label>الاسم الأول<input required maxLength={30} value={sender.firstName} onChange={e=>setSender({...sender,firstName:e.target.value})}/></label><label>اسم العائلة<input required maxLength={35} value={sender.lastName} onChange={e=>setSender({...sender,lastName:e.target.value})}/></label>
    <label>رقم الهاتف مع مفتاح الدولة<input required placeholder="+966..." maxLength={20} value={sender.phoneNumber} onChange={e=>setSender({...sender,phoneNumber:e.target.value})}/></label>
    <label>نوع الهوية<select value={sender.idType} onChange={e=>setSender({...sender,idType:e.target.value})}><option value="PASN">جواز سفر</option><option value="NTID">هوية وطنية</option><option value="ARNB">إقامة</option><option value="DRLN">رخصة قيادة</option></select></label>
    <label>رقم الهوية<input required maxLength={50} value={sender.id} onChange={e=>setSender({...sender,id:e.target.value})}/></label><label>المدينة<input required maxLength={25} value={sender.locality} onChange={e=>setSender({...sender,locality:e.target.value})}/></label>
   </div>
   <label>العنوان<input required maxLength={50} value={sender.address} onChange={e=>setSender({...sender,address:e.target.value})}/></label>
   <label>بلد صاحب البطاقة<select value={sender.countryCode} onChange={e=>setSender({...sender,countryCode:e.target.value})}><option value="SA">السعودية</option><option value="EG">مصر</option><option value="IQ">العراق</option><option value="AE">الإمارات</option><option value="KW">الكويت</option><option value="BH">البحرين</option><option value="QA">قطر</option><option value="JO">الأردن</option></select></label>
   <button className="portal-button" disabled={busy}>{busy?"جارٍ التجهيز...":"متابعة إلى شحن المحفظة"}</button>
  </form>}
  {checkout&&<div style={{marginTop:16}}><h3>قيمة الشحن: {money(checkout.amount/100)}</h3><p>معاملة تمويل AFT. أكمل عملية الدفع ثم ارجع إلى المنصة للتحقق.</p>{ready?<div className="wallet-mysr-form"/>:<p>جارٍ تحميل نموذج الدفع...</p>}</div>}
  </section>
  <section className="portal-card"><h2>سجل الحركات</h2>{!transactions.length?<p>لا توجد حركات حالياً.</p>:transactions.map(t=><div key={t.reference} style={{display:"flex",justifyContent:"space-between",gap:10,padding:"10px 0",borderBottom:"1px solid #edf1f3"}}><div><b>{t.description}</b><small style={{display:"block"}}>{new Date(t.createdAt).toLocaleString("ar-EG")}</small></div><b style={{whiteSpace:"nowrap",color:t.type==="credit"?"#147f76":"#9a4848"}}>{t.type==="credit"?"+":"−"}{money(t.amount)}<small style={{display:"block",fontWeight:400}}>الرصيد {money(t.balanceAfter)}</small></b></div>)}</section>
  <div style={{marginTop:14}}><Link href="/dashboard" className="portal-link-button secondary">العودة إلى حسابي</Link></div>
 </PlatformLayout>;
}
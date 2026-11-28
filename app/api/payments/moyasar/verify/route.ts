import {NextRequest,NextResponse} from "next/server";
import {getClinicalDatabase,getClinicalMongoClient} from "@/lib/mongodb";
import {requirePlatformRole} from "@/lib/platform-auth";
import {ensurePlatformWallet} from "@/lib/platform-wallet";
import {finalizePaidBookInventory} from "@/lib/book-orders";
import {sendConsultationNotice} from "@/lib/consultation-notifications";
import {activatePaidMembership,consumeOrderCoupon,createElectronicInvoice} from "@/lib/platform-commerce";
export const runtime="nodejs";
const clean=(v:unknown,n:number)=>typeof v==="string"?v.trim().slice(0,n):"";

async function verifyWalletTopup(request:NextRequest,db:Awaited<ReturnType<typeof getClinicalDatabase>>,actor:{userId:string;email:string;name:string},paymentId:string,topupId:string,secret:string){
 if(!/^[0-9a-f-]{36}$/i.test(topupId))return NextResponse.json({error:"رقم الشحن غير صالح."},{status:400});
 const topup=await db.collection("platform_wallet_topups").findOne({topupId,userId:actor.userId});if(!topup)return NextResponse.json({error:"عملية الشحن غير موجودة."},{status:404});
 if(topup.status==="credited"&&topup.paymentId===paymentId){const wallet=await ensurePlatformWallet(db,actor);return NextResponse.json({success:true,paid:true,kind:"wallet_topup",balance:wallet.balanceHalalas/100,returnTo:topup.returnTo||"/wallet"},{headers:{"Cache-Control":"no-store"}});}
 if(!["pending","payment_initiated"].includes(String(topup.status)))return NextResponse.json({error:"حالة الشحن لا تسمح بالتحقق."},{status:409});
 const response=await fetch("https://api.moyasar.com/v1/payments/"+encodeURIComponent(paymentId),{headers:{Authorization:"Basic "+Buffer.from(secret+":").toString("base64"),Accept:"application/json"},cache:"no-store"});
 const payment=await response.json().catch(()=>({})) as {id?:string;status?:string;amount?:number;currency?:string;description?:string;source?:{company?:string;type?:string}};
 if(!response.ok||payment.id!==paymentId)return NextResponse.json({error:"تعذر التحقق من الشحن لدى Moyasar."},{status:502});
 if(payment.description!==topup.description||payment.amount!==topup.amountHalalas||payment.currency!=="SAR")return NextResponse.json({error:"بيانات الشحن لا تطابق العملية المعتمدة."},{status:409});
 if(payment.status!=="paid"){await db.collection("platform_wallet_topups").updateOne({topupId,userId:actor.userId,status:{$ne:"credited"}},{$set:{providerStatus:payment.status,paymentId,updatedAt:new Date()}});return NextResponse.json({success:true,paid:false,paymentStatus:payment.status,message:payment.status==="initiated"?"الشحن ينتظر إكمال التحقق البنكي.":"لم يؤكد مزود الدفع نجاح الشحن بعد."});}
 await ensurePlatformWallet(db,actor);const session=(await getClinicalMongoClient()).startSession();let balanceHalalas=0;
 try{await session.withTransaction(async()=>{
  const current=await db.collection("platform_wallet_topups").findOne({topupId,userId:actor.userId},{session});
  if(current?.status==="credited"){if(current.paymentId!==paymentId)throw new Error("تم اعتماد عملية أخرى لهذا الطلب.");const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});balanceHalalas=Number(w?.balanceHalalas)||0;return;}
  if(!current||current.status==="rejected")throw new Error("عملية الشحن لم تعد صالحة.");
  const credit=await db.collection("platform_wallets").updateOne({userId:actor.userId},{$inc:{balanceHalalas:Number(topup.amountHalalas)},$set:{updatedAt:new Date()}},{session});if(!credit.modifiedCount)throw new Error("تعذر إضافة الرصيد.");
  const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});balanceHalalas=Math.max(0,Number(w?.balanceHalalas)||0);
  await db.collection("platform_wallet_transactions").insertOne({transactionId:"topup:"+topupId,reference:"topup:"+topupId,userId:actor.userId,email:actor.email.toLowerCase(),type:"credit",amountHalalas:Number(topup.amountHalalas),balanceAfterHalalas:balanceHalalas,currency:"SAR",description:"شحن المحفظة عبر Moyasar",metadata:{topupId,providerPaymentId:paymentId},status:"completed",createdAt:new Date()},{session});
  await db.collection("platform_wallet_topups").updateOne({topupId,userId:actor.userId,status:{$ne:"credited"}},{$set:{status:"credited",paymentId,providerStatus:"paid",paidAt:new Date(),updatedAt:new Date()}},{session});
 });}finally{await session.endSession();}
 await db.collection("platform_payments").createIndex({providerPaymentId:1},{unique:true});
 await db.collection("platform_payments").updateOne({providerPaymentId:paymentId},{$set:{provider:"moyasar_aft",providerPaymentId:paymentId,requestId:topupId,email:actor.email.toLowerCase(),amount:payment.amount,currency:payment.currency,status:"paid",paymentMethod:payment.source?.company||payment.source?.type||"AFT",paidAt:new Date()},$setOnInsert:{createdAt:new Date()}},{upsert:true});
 await db.collection("platform_audit_logs").insertOne({action:"wallet_topup_credited",actorUserId:actor.userId,topupId,paymentId,amount:payment.amount,currency:"SAR",createdAt:new Date()}).catch(()=>{});
 return NextResponse.json({success:true,paid:true,kind:"wallet_topup",balance:balanceHalalas/100,returnTo:topup.returnTo||"/wallet"},{headers:{"Cache-Control":"no-store"}});
}

export async function GET(request:NextRequest){
 const paymentId=clean(request.nextUrl.searchParams.get("id"),80),requestId=clean(request.nextUrl.searchParams.get("requestId"),60),walletTopupId=clean(request.nextUrl.searchParams.get("walletTopupId"),60);
 if(!/^[0-9a-f-]{36}$/i.test(paymentId)||(!walletTopupId&&!/^[0-9a-f-]{36}$/i.test(requestId)))return NextResponse.json({error:"بيانات التحقق غير مكتملة."},{status:400});
 const secret=process.env.MOYASAR_SECRET_KEY;if(!secret)return NextResponse.json({error:"التحقق من الدفع غير مهيأ."},{status:503});
 try{
  const db=await getClinicalDatabase();
  if(walletTopupId){const actor=await requirePlatformRole(request,["trainee","admin","supervisor","trainer"]);if(!actor)return NextResponse.json({error:"سجّل الدخول للتحقق من شحن المحفظة."},{status:401});return await verifyWalletTopup(request,db,actor,paymentId,walletTopupId,secret);}
  const order=await db.collection("platform_requests").findOne({requestId});
  if(!order)return NextResponse.json({error:"الطلب غير موجود."},{status:404});
  if(order.paymentStatus==="paid"){if(order.paymentId!==paymentId)return NextResponse.json({error:"الطلب مدفوع بالفعل، لكن رقم العملية لا يطابق السجل."},{status:409});if(order.kind==="book_order")await finalizePaidBookInventory(db,requestId);return NextResponse.json({success:true,paid:true,status:order.status,requestId,kind:order.kind,courseId:typeof order.courseId==="string"?order.courseId:undefined,courseTitle:typeof order.courseTitle==="string"?order.courseTitle:undefined,items:order.kind==="book_order"?order.items:undefined,zoomMeeting:order.kind==="consultation"?order.zoomMeeting:undefined,invoiceId:order.invoiceId},{headers:{"Cache-Control":"no-store"}});}
  const intent=await db.collection("platform_payment_intents").findOne({requestId, ...(typeof order.email==="string"?{email:order.email}:{})},{sort:{createdAt:-1}});
  if(!intent)return NextResponse.json({error:"لا توجد عملية دفع صادرة لهذا الطلب."},{status:404});
  const response=await fetch("https://api.moyasar.com/v1/payments/"+encodeURIComponent(paymentId),{headers:{Authorization:"Basic "+Buffer.from(secret+":").toString("base64"),Accept:"application/json"},cache:"no-store"});
  const payment=await response.json().catch(()=>({})) as {id?:string;status?:string;amount?:number;currency?:string;description?:string;fee?:number;source?:{company?:string;type?:string;number?:string;token?:string}};
  if(!response.ok||payment.id!==paymentId)return NextResponse.json({error:"لم يمكن التحقق من العملية لدى مزود الدفع."},{status:502});
  if(payment.description!==intent.description||payment.amount!==intent.amount||payment.currency!=="SAR")return NextResponse.json({error:"بيانات العملية لا تطابق قيمة الطلب المعتمدة."},{status:409});
  await db.collection("platform_payment_intents").updateOne({intentId:intent.intentId},{$set:{paymentId,paymentStatus:payment.status,status:payment.status==="failed"?"failed":"fulfilled",verifiedAt:new Date()},$unset:{clientSecretEncrypted:""}});
  await db.collection("platform_payments").createIndex({providerPaymentId:1},{unique:true});
  await db.collection("platform_payments").updateOne({providerPaymentId:paymentId},{$set:{provider:"moyasar",providerPaymentId:paymentId,requestId,email:intent.email,amount:payment.amount,currency:payment.currency,status:payment.status,fee:payment.fee??null,paymentMethod:payment.source?.company||payment.source?.type||"unknown",lastVerifiedAt:new Date()},$setOnInsert:{createdAt:new Date()}},{upsert:true});
  if(payment.status!=="paid"){if(payment.status==="failed")await db.collection("platform_requests").updateOne({requestId,email:intent.email,paymentStatus:{$ne:"paid"}},{$set:{paymentStatus:"failed",paymentFailureAt:new Date()}});return NextResponse.json({success:true,paid:false,paymentStatus:payment.status,message:payment.status==="initiated"?"العملية تنتظر إكمال التحقق البنكي.":"لم يتم تأكيد الدفع."});}
  await db.collection("platform_payments").updateOne({providerPaymentId:paymentId},{$set:{status:"paid",paidAt:new Date()} });
  await db.collection("platform_requests").updateOne({requestId,email:intent.email,paymentStatus:{$ne:"paid"}},{$set:{status:"approved",paymentStatus:"paid",paymentId,paidAt:new Date(),paymentProvider:"moyasar"}});
  await db.collection("platform_consultant_slots").updateOne({reservationId:requestId,status:"reserved"},{$set:{status:"booked",bookedAt:new Date(),paymentId}});
  await db.collection("platform_payment_intents").updateOne({intentId:intent.intentId},{$set:{status:"fulfilled"}});
  const paidOrder = await db.collection("platform_requests").findOne({requestId,email:intent.email});
  let invoiceId = typeof paidOrder?.invoiceId === "string" ? paidOrder.invoiceId : "";
  if (paidOrder) {
    await consumeOrderCoupon(db, requestId);
    invoiceId = String(await createElectronicInvoice(db, paidOrder, { providerPaymentId: paymentId, amount: payment.amount, currency: payment.currency, fee: payment.fee, paymentMethod: payment.source?.company || payment.source?.type || "unknown", paidAt: new Date() }) || "");
    if (invoiceId) {
      await db.collection("platform_payments").updateOne({providerPaymentId:paymentId},{$set:{invoiceId}});
      await db.collection("platform_requests").updateOne({requestId},{$set:{invoiceId}});
    }
    if (paidOrder.kind === "membership") await activatePaidMembership(db, paidOrder, paymentId);
  }
  if(order.kind==="book_order") await finalizePaidBookInventory(db,requestId);
  if(order.kind==="consultation") {
   const meetingUrl=typeof order.zoomMeeting?.joinUrl==="string"?order.zoomMeeting.joinUrl:"";
   await sendConsultationNotice(db,{
    requestId,email:intent.email,recipientName:String(order.name||"عميل اتزان"),
    subject:"تم تأكيد حجز الاستشارة والدفع - اتزان",
    message:"تم تأكيد الدفع المسبق وحجز موعدك المرئي بتاريخ "+(order.preferredAt instanceof Date?order.preferredAt.toLocaleString("ar-SA"):"الموعد المحدد")+". "+(meetingUrl?"رابط الدخول إلى الجلسة: "+meetingUrl:"سيظهر رابط الجلسة في صفحة متابعة الموعد بعد استكمال إعداد الاجتماع.")+" رقم الطلب: "+requestId,
    actionUrl:new URL("/my-consultations?requestId="+encodeURIComponent(requestId)+"&email="+encodeURIComponent(intent.email),request.nextUrl.origin).toString(),
   });
  }
  await db.collection("platform_audit_logs").insertOne({action:"moyasar_payment_verified",requestId,paymentId,amount:payment.amount,currency:payment.currency,createdAt:new Date()});
  return NextResponse.json({success:true,paid:true,status:"approved",requestId,kind:order.kind,courseId:typeof order.courseId==="string"?order.courseId:undefined,courseTitle:typeof order.courseTitle==="string"?order.courseTitle:undefined,items:order.kind==="book_order"?order.items:undefined,zoomMeeting:order.kind==="consultation"?order.zoomMeeting:undefined,invoiceId},{headers:{"Cache-Control":"no-store"}});
 }catch(error){console.error("Moyasar payment verification failed",error);return NextResponse.json({error:"تعذر إكمال التحقق من الدفع."},{status:503})}
}
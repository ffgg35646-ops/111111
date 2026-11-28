import type { Db, MongoClient } from "mongodb";
export const WALLET_CURRENCY="SAR" as const;
export type WalletActor={userId:string;email:string;name:string};
export class WalletInsufficientFundsError extends Error{balanceHalalas:number;requiredHalalas:number;constructor(balanceHalalas:number,requiredHalalas:number){super("رصيد غير كافٍ، من فضلك اشحن المحفظة.");this.name="WalletInsufficientFundsError";this.balanceHalalas=balanceHalalas;this.requiredHalalas=requiredHalalas;}}
export function sarToHalalas(value:unknown){const n=typeof value==="number"?value:Number(value);if(!Number.isFinite(n)||n<0||n>10000000)throw new Error("مبلغ الريال السعودي غير صالح.");return Math.round((n+Number.EPSILON)*100);}
export function halalasToSar(value:unknown){const n=Number(value);return Number.isSafeInteger(n)&&n>=0?n/100:0;}
export async function ensurePlatformWallet(db:Db,actor:WalletActor){
 if(!actor.userId||!actor.email)throw new Error("بيانات صاحب المحفظة غير مكتملة.");
 const wallets=db.collection("platform_wallets");await wallets.createIndex({userId:1},{unique:true});await db.collection("platform_wallet_transactions").createIndex({reference:1},{unique:true});await db.collection("platform_wallet_transactions").createIndex({userId:1,createdAt:-1});
 const now=new Date();await wallets.updateOne({userId:actor.userId},{$set:{email:actor.email.toLowerCase(),name:actor.name.slice(0,120),currency:WALLET_CURRENCY,updatedAt:now},$setOnInsert:{balanceHalalas:0,createdAt:now}},{upsert:true});
 const row=await wallets.findOne({userId:actor.userId},{projection:{_id:0,balanceHalalas:1}});return{userId:actor.userId,balanceHalalas:Math.max(0,Number(row?.balanceHalalas)||0),currency:WALLET_CURRENCY};
}
export async function getPlatformServicePriceHalalas(db:Db,key:string){
 const row=await db.collection("etzan_service_prices").findOne({serviceKey:key,active:true,$or:[{currency:"SAR"},{currency:{$exists:false}}]},{projection:{_id:0,price:1,priceHalalas:1}});
 if(!row){const env=key==="simulation_session"?process.env.ETZAN_SIMULATION_SESSION_PRICE_SAR:"";if(!env)throw new Error("لم يتم تحديد سعر جلسة المحاكاة بعد. تواصل مع إدارة المنصة.");return sarToHalalas(env);}
 if(Number.isSafeInteger(row.priceHalalas)&&Number(row.priceHalalas)>=0)return Number(row.priceHalalas);
 if(typeof row.price==="number"&&Number.isFinite(row.price)&&row.price>=0)return sarToHalalas(row.price);throw new Error("سعر الخدمة المحفوظ غير صالح.");
}
export async function debitWalletBalance(db:Db,client:MongoClient,actor:WalletActor,reference:string,amountHalalas:number,description:string,metadata:Record<string,unknown>={}){
 if(!Number.isSafeInteger(amountHalalas)||amountHalalas<=0)throw new Error("قيمة الخصم غير صالحة.");
 const previous=await db.collection("platform_wallet_transactions").findOne({reference,userId:actor.userId});if(previous){const w=await ensurePlatformWallet(db,actor);return{balanceHalalas:w.balanceHalalas,alreadyApplied:true};}
 await ensurePlatformWallet(db,actor);const session=client.startSession();let balanceHalalas=0;
 try{await session.withTransaction(async()=>{
  const ledger=db.collection("platform_wallet_transactions"),duplicate=await ledger.findOne({reference},{session});
  if(duplicate){if(duplicate.userId!==actor.userId)throw new Error("مرجع الحركة مستخدم لحساب آخر.");const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});balanceHalalas=Math.max(0,Number(w?.balanceHalalas)||0);return;}
  const debited=await db.collection("platform_wallets").updateOne({userId:actor.userId,balanceHalalas:{$gte:amountHalalas}},{$inc:{balanceHalalas:-amountHalalas},$set:{updatedAt:new Date()}},{session});
  if(!debited.modifiedCount){const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});throw new WalletInsufficientFundsError(Math.max(0,Number(w?.balanceHalalas)||0),amountHalalas);}
  const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});balanceHalalas=Math.max(0,Number(w?.balanceHalalas)||0);
  await ledger.insertOne({transactionId:reference,reference,userId:actor.userId,email:actor.email.toLowerCase(),type:"debit",amountHalalas,balanceAfterHalalas:balanceHalalas,currency:"SAR",description:description.slice(0,240),metadata,status:"completed",createdAt:new Date()},{session});
 });}finally{await session.endSession();}return{balanceHalalas,alreadyApplied:false};
}
type WalletRequestPurchaseResult={balanceHalalas:number;amountHalalas:number;order:Record<string,unknown>;alreadyPaid:boolean};
export async function completeWalletRequestPurchase(db:Db,client:MongoClient,actor:WalletActor,requestId:string):Promise<WalletRequestPurchaseResult>{
 await ensurePlatformWallet(db,actor);const reference="request:"+requestId,session=client.startSession();let result:WalletRequestPurchaseResult|null=null;
 try{await session.withTransaction(async()=>{
  const ledger=db.collection("platform_wallet_transactions"),previous=await ledger.findOne({reference},{session});
  const order=await db.collection("platform_requests").findOne({requestId,email:actor.email.toLowerCase(),$or:[{userId:actor.userId},{userId:{$exists:false}}]},{session});
  if(!order)throw new Error("طلب الخدمة غير موجود لهذا الحساب.");
  if(!["course_enrollment","classroom_registration","consultation"].includes(String(order.kind)))throw new Error("هذا النوع من الطلبات لا يُدفع من المحفظة.");
  if(previous&&order.paymentStatus==="paid"&&order.paymentProvider==="wallet"){const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});result={balanceHalalas:Number(w?.balanceHalalas)||0,amountHalalas:Number(previous.amountHalalas)||0,order,alreadyPaid:true};return;}
  if(order.status==="approved"&&(order.paymentStatus==="coupon_redeemed"||order.paymentProvider==="free"||order.paymentProvider==="coupon")){const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});result={balanceHalalas:Number(w?.balanceHalalas)||0,amountHalalas:0,order,alreadyPaid:true};return;}
  if(order.status!=="awaiting_payment"||!["payment_due","failed"].includes(String(order.paymentStatus)))throw new Error(order.paymentStatus==="payment_initiated"?"توجد محاولة دفع أخرى لم تُحسم بعد.":"الطلب لم يعتمد بعد أو لا يحتوي على سعر نهائي.");
  if(order.currency!=="SAR"||typeof order.quotedAmount!=="number")throw new Error("سعر الطلب غير محدد بالريال السعودي.");
  const amountHalalas=sarToHalalas(order.quotedAmount);if(amountHalalas<1)throw new Error("سعر الطلب غير صالح.");
  if(order.kind==="consultation"){const slot=await db.collection("platform_consultant_slots").findOne({reservationId:requestId,status:"reserved",reservedUntil:{$gt:new Date()}},{session});if(!slot)throw new Error("انتهت مهلة حجز الموعد. اختر موعداً جديداً.");}
  const debit=await db.collection("platform_wallets").updateOne({userId:actor.userId,balanceHalalas:{$gte:amountHalalas}},{$inc:{balanceHalalas:-amountHalalas},$set:{updatedAt:new Date()}},{session});
  if(!debit.modifiedCount){const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});throw new WalletInsufficientFundsError(Math.max(0,Number(w?.balanceHalalas)||0),amountHalalas);}
  const w=await db.collection("platform_wallets").findOne({userId:actor.userId},{session}),balanceHalalas=Math.max(0,Number(w?.balanceHalalas)||0),paymentId="wallet:"+requestId;
  const updated=await db.collection("platform_requests").updateOne({_id:order._id,status:"awaiting_payment",paymentStatus:{$in:["payment_due","failed"]}},{$set:{status:"approved",paymentStatus:"paid",paymentProvider:"wallet",paymentId,paidAt:new Date(),walletDebitedAt:new Date(),walletAmountHalalas:amountHalalas,userId:actor.userId}},{session});
  if(!updated.modifiedCount)throw new Error("تغيرت حالة الطلب أثناء الخصم.");
  if(order.kind==="consultation"){const booked=await db.collection("platform_consultant_slots").updateOne({reservationId:requestId,status:"reserved",reservedUntil:{$gt:new Date()}},{$set:{status:"booked",bookedAt:new Date(),paymentId}},{session});if(!booked.modifiedCount)throw new Error("تعذر تثبيت الموعد ولم يتم الخصم.");}
  await ledger.insertOne({transactionId:reference,reference,userId:actor.userId,email:actor.email.toLowerCase(),type:"debit",amountHalalas,balanceAfterHalalas:balanceHalalas,currency:"SAR",description:"شراء خدمة: "+String(order.courseTitle||order.serviceId||order.kind),metadata:{requestId,kind:order.kind,courseId:order.courseId||null},status:"completed",createdAt:new Date()},{session});
  result={balanceHalalas,amountHalalas,order,alreadyPaid:false};
 });}finally{await session.endSession();}const completed=result as WalletRequestPurchaseResult|null;if(!completed)throw new Error("تعذر إكمال عملية المحفظة.");return completed;
}

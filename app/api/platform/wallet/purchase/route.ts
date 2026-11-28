import {NextRequest,NextResponse} from "next/server";
import {getClinicalDatabase,getClinicalMongoClient} from "@/lib/mongodb";
import {requirePlatformRole} from "@/lib/platform-auth";
import {completeWalletRequestPurchase,ensurePlatformWallet,halalasToSar,WalletInsufficientFundsError} from "@/lib/platform-wallet";
import {consumeOrderCoupon,createElectronicInvoice} from "@/lib/platform-commerce";
import {sendConsultationNotice} from "@/lib/consultation-notifications";
export const runtime="nodejs";
export async function GET(request:NextRequest){
 const actor=await requirePlatformRole(request,["trainee"]);if(!actor)return NextResponse.json({error:"سجّل الدخول للتحقق من عملية الشراء."},{status:401});
 const requestId=(request.nextUrl.searchParams.get("requestId")||"").trim();if(!/^[0-9a-f-]{36}$/i.test(requestId))return NextResponse.json({error:"رقم الطلب غير صالح."},{status:400});
 try{const db=await getClinicalDatabase(),order=await db.collection("platform_requests").findOne({requestId,email:actor.email.toLowerCase(),paymentStatus:"paid",paymentProvider:"wallet"},{projection:{_id:0,requestId:1,kind:1,courseId:1,courseTitle:1,zoomMeeting:1,invoiceId:1}});
 if(!order)return NextResponse.json({error:"لم يتم العثور على عملية شراء مكتملة."},{status:404});const wallet=await ensurePlatformWallet(db,actor);return NextResponse.json({success:true,paid:true,order,balance:halalasToSar(wallet.balanceHalalas)},{headers:{"Cache-Control":"no-store"}})
 }catch(error){console.error("Wallet purchase verification failed",error);return NextResponse.json({error:"تعذر التحقق من الشراء."},{status:503})}
}
export async function POST(request:NextRequest){
 const origin=request.headers.get("origin");if(origin&&origin!==request.nextUrl.origin)return NextResponse.json({error:"مصدر الطلب غير صالح."},{status:403});
 const actor=await requirePlatformRole(request,["trainee"]);if(!actor)return NextResponse.json({error:"سجّل الدخول للدفع من المحفظة."},{status:401});
 let body:unknown;try{body=await request.json()}catch{return NextResponse.json({error:"بيانات الشراء غير صالحة."},{status:400})}
 const data=body&&typeof body==="object"&&!Array.isArray(body)?body as Record<string,unknown>:{},requestId=typeof data.requestId==="string"?data.requestId.trim():"";
 if(!/^[0-9a-f-]{36}$/i.test(requestId))return NextResponse.json({error:"رقم الطلب غير صالح."},{status:400});
 try{const db=await getClinicalDatabase(),client=await getClinicalMongoClient(),purchase=await completeWalletRequestPurchase(db,client,actor,requestId),order=purchase.order;
 await consumeOrderCoupon(db,requestId).catch(e=>console.warn("Wallet coupon claim failed",e));
 const paymentId="wallet:"+requestId,invoiceId=await createElectronicInvoice(db,order,{providerPaymentId:paymentId,amount:purchase.amountHalalas,currency:"SAR",paymentMethod:"ETZAN Wallet",paidAt:new Date()}).catch(e=>{console.error("Wallet invoice creation failed",e);return null});
 if(invoiceId)await db.collection("platform_requests").updateOne({requestId},{$set:{invoiceId}});
 await db.collection("platform_payments").createIndex({providerPaymentId:1},{unique:true});
 await db.collection("platform_payments").updateOne({providerPaymentId:paymentId},{$set:{provider:"wallet",providerPaymentId:paymentId,requestId,email:actor.email.toLowerCase(),amount:purchase.amountHalalas,currency:"SAR",status:"paid",paymentMethod:"ETZAN Wallet",paidAt:new Date(),invoiceId:invoiceId||null},$setOnInsert:{createdAt:new Date()}},{upsert:true});
 if(order.kind==="consultation"&&!purchase.alreadyPaid){const meeting=order.zoomMeeting&&typeof order.zoomMeeting==="object"?order.zoomMeeting as Record<string,unknown>:{},joinUrl=typeof meeting.joinUrl==="string"?meeting.joinUrl:"";
 await sendConsultationNotice(db,{requestId,email:actor.email.toLowerCase(),recipientName:actor.name,subject:"تم تأكيد حجز الاستشارة من المحفظة - اتزان",message:"تم خصم قيمة الاستشارة وتأكيد الموعد. "+(joinUrl?"رابط الجلسة: "+joinUrl:"تابع موعدك من صفحة الاستشارات.")+" رقم الطلب: "+requestId,actionUrl:new URL("/my-consultations",request.nextUrl.origin).toString()}).catch(e=>console.warn("Wallet consultation notice failed",e));}
 await db.collection("platform_audit_logs").insertOne({action:"wallet_service_purchase",actorUserId:actor.userId,requestId,amountHalalas:purchase.amountHalalas,currency:"SAR",createdAt:new Date()}).catch(()=>{});
 return NextResponse.json({success:true,paid:true,requestId,kind:order.kind,courseId:typeof order.courseId==="string"?order.courseId:undefined,balance:halalasToSar(purchase.balanceHalalas),amount:halalasToSar(purchase.amountHalalas),invoiceId:invoiceId||undefined},{headers:{"Cache-Control":"no-store"}});
 }catch(error){if(error instanceof WalletInsufficientFundsError)return NextResponse.json({error:"رصيد غير كافٍ، من فضلك اشحن المحفظة.",insufficientBalance:true,balance:halalasToSar(error.balanceHalalas),requiredAmount:halalasToSar(error.requiredHalalas)},{status:402});
 const message=error instanceof Error?error.message:"تعذر إتمام الشراء من المحفظة.",status=message.includes("غير موجود")?404:message.includes("لا يمكن")||message.includes("لم يعتمد")||message.includes("انتهت مهلة")||message.includes("توجد محاولة")?409:400;return NextResponse.json({error:message},{status});}
}
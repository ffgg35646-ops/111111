import {NextRequest,NextResponse} from "next/server";
import {getClinicalDatabase,getClinicalMongoClient} from "@/lib/mongodb";
import {requirePlatformRole} from "@/lib/platform-auth";
import {ensurePlatformWallet,getPlatformServicePriceHalalas,halalasToSar,WalletInsufficientFundsError} from "@/lib/platform-wallet";
export const runtime="nodejs";
export async function POST(request:NextRequest){
 const origin=request.headers.get("origin");if(origin&&origin!==request.nextUrl.origin)return NextResponse.json({error:"مصدر الطلب غير صالح."},{status:403});
 const actor=await requirePlatformRole(request,["trainee","admin","supervisor","trainer"]);if(!actor)return NextResponse.json({error:"سجّل الدخول لبدء المحاكاة."},{status:401});
 let body:unknown;try{body=await request.json()}catch{return NextResponse.json({error:"بيانات الجلسة غير صالحة."},{status:400})}
 const data=body&&typeof body==="object"&&!Array.isArray(body)?body as Record<string,unknown>:{},sessionId=typeof data.sessionId==="string"?data.sessionId.trim():"";
 if(!/^[0-9a-f-]{36}$/i.test(sessionId))return NextResponse.json({error:"معرّف الجلسة غير صالح."},{status:400});
 let session:ReturnType<Awaited<ReturnType<typeof getClinicalMongoClient>>["startSession"]>|null=null;
 try{
  const db=await getClinicalDatabase(),client=await getClinicalMongoClient(),amount=await getPlatformServicePriceHalalas(db,"simulation_session"),wallet=await ensurePlatformWallet(db,actor);
  session=client.startSession();let balance=wallet.balanceHalalas;
  await session.withTransaction(async()=>{
   const accesses=db.collection("platform_simulation_access");
   if(await accesses.findOne({sessionId},{session}))throw new Error("معرّف جلسة المحاكاة مستخدم بالفعل.");
   if(amount>0){
    const debit=await db.collection("platform_wallets").updateOne({userId:actor.userId,balanceHalalas:{$gte:amount}},{$inc:{balanceHalalas:-amount},$set:{updatedAt:new Date()}},{session});
    if(!debit.modifiedCount){const current=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});throw new WalletInsufficientFundsError(Math.max(0,Number(current?.balanceHalalas)||0),amount);}
    const current=await db.collection("platform_wallets").findOne({userId:actor.userId},{session});balance=Math.max(0,Number(current?.balanceHalalas)||0);
    const reference="simulation:"+actor.userId+":"+sessionId;
    await db.collection("platform_wallet_transactions").insertOne({transactionId:reference,reference,userId:actor.userId,email:actor.email.toLowerCase(),type:"debit",amountHalalas:amount,balanceAfterHalalas:balance,currency:"SAR",description:"رسوم جلسة محاكاة افتراضية",metadata:{serviceKey:"simulation_session",sessionId},status:"completed",createdAt:new Date()},{session});
   }
   await accesses.insertOne({sessionId,userId:actor.userId,amountHalalas:amount,currency:"SAR",status:"ready",createdAt:new Date(),expiresAt:new Date(Date.now()+6*60*60*1000)},{session});
  });
  return NextResponse.json({success:true,sessionId,charged:amount>0,amount:halalasToSar(amount),balance:halalasToSar(balance)},{headers:{"Cache-Control":"no-store"}});
 }catch(error){
  if(error instanceof WalletInsufficientFundsError)return NextResponse.json({error:"رصيد غير كافٍ، من فضلك اشحن المحفظة.",insufficientBalance:true,balance:halalasToSar(error.balanceHalalas),requiredAmount:halalasToSar(error.requiredHalalas)},{status:402});
  const message=error instanceof Error?error.message:"تعذر فتح المحاكاة.",status=message.includes("مستخدم بالفعل")?409:message.includes("لم يتم تحديد سعر")?409:503;
  console.error("Simulation wallet access failed",error);return NextResponse.json({error:message},{status});
 }finally{if(session)await session.endSession();}
}
import {NextRequest,NextResponse} from "next/server";
import {getClinicalDatabase,getClinicalMongoClient} from "@/lib/mongodb";
import {requirePlatformRole} from "@/lib/platform-auth";
import {debitWalletBalance,ensurePlatformWallet,getPlatformServicePriceHalalas,halalasToSar,WalletInsufficientFundsError} from "@/lib/platform-wallet";
export const runtime="nodejs";
export async function POST(request:NextRequest){
 const origin=request.headers.get("origin");if(origin&&origin!==request.nextUrl.origin)return NextResponse.json({error:"مصدر الطلب غير صالح."},{status:403});
 const actor=await requirePlatformRole(request,["trainee"]);if(!actor)return NextResponse.json({error:"سجّل الدخول لبدء المحاكاة."},{status:401});
 let body:unknown;try{body=await request.json()}catch{return NextResponse.json({error:"بيانات الجلسة غير صالحة."},{status:400})}
 const data=body&&typeof body==="object"&&!Array.isArray(body)?body as Record<string,unknown>:{},sessionId=typeof data.sessionId==="string"?data.sessionId.trim():"";
 if(!/^[0-9a-f-]{36}$/i.test(sessionId))return NextResponse.json({error:"معرّف الجلسة غير صالح."},{status:400});
 try{const db=await getClinicalDatabase(),accesses=db.collection("platform_simulation_access");await accesses.createIndex({sessionId:1},{unique:true});await accesses.createIndex({userId:1,expiresAt:1});
 if(await accesses.findOne({sessionId}))return NextResponse.json({error:"معرّف الجلسة مستخدم بالفعل."},{status:409});
 const amount=await getPlatformServicePriceHalalas(db,"simulation_session");let balance=(await ensurePlatformWallet(db,actor)).balanceHalalas;
 if(amount>0){const client=await getClinicalMongoClient(),d=await debitWalletBalance(db,client,actor,"simulation:"+actor.userId+":"+sessionId,amount,"رسوم جلسة محاكاة افتراضية",{serviceKey:"simulation_session",sessionId});balance=d.balanceHalalas;}
 await accesses.insertOne({sessionId,userId:actor.userId,amountHalalas:amount,currency:"SAR",status:"ready",createdAt:new Date(),expiresAt:new Date(Date.now()+6*60*60*1000)});
 return NextResponse.json({success:true,sessionId,charged:amount>0,amount:halalasToSar(amount),balance:halalasToSar(balance)},{headers:{"Cache-Control":"no-store"}});
 }catch(error){if(error instanceof WalletInsufficientFundsError)return NextResponse.json({error:"رصيد غير كافٍ، من فضلك اشحن المحفظة.",insufficientBalance:true,balance:halalasToSar(error.balanceHalalas),requiredAmount:halalasToSar(error.requiredHalalas)},{status:402});
 console.error("Simulation wallet access failed",error);return NextResponse.json({error:error instanceof Error?error.message:"تعذر فتح المحاكاة."},{status:503});}
}
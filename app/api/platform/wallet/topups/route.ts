import {randomUUID} from "node:crypto";
import {NextRequest,NextResponse} from "next/server";
import {getClinicalDatabase} from "@/lib/mongodb";
import {requirePlatformRole} from "@/lib/platform-auth";
import {ensurePlatformWallet,sarToHalalas} from "@/lib/platform-wallet";
export const runtime="nodejs";
const clean=(v:unknown,n:number)=>typeof v==="string"?v.trim().slice(0,n):"";
const idTypes=new Set(["NTID","PASN","DRLN","BTHD","CUID","SSNB","ARNB","CPNY","EMAL","PHON","PRXY","LAWE","MILI","TRVL"]);
export async function POST(request:NextRequest){
 const origin=request.headers.get("origin");if(origin&&origin!==request.nextUrl.origin)return NextResponse.json({error:"مصدر الطلب غير صالح."},{status:403});
 const actor=await requirePlatformRole(request,["trainee"]);if(!actor)return NextResponse.json({error:"سجّل الدخول لشحن المحفظة."},{status:401});
 let body:unknown;try{body=await request.json()}catch{return NextResponse.json({error:"بيانات الشحن غير صالحة."},{status:400})}
 const data=body&&typeof body==="object"&&!Array.isArray(body)?body as Record<string,unknown>:{},s=data.sender&&typeof data.sender==="object"&&!Array.isArray(data.sender)?data.sender as Record<string,unknown>:{};
 const first=clean(s.firstName,30),last=clean(s.lastName,35),address=clean(s.address,50),idType=clean(s.idType,4).toUpperCase(),id=clean(s.id,50),phone=clean(s.phoneNumber,20),locality=clean(s.locality,25),country=clean(s.countryCode,2).toUpperCase()||"SA";
 if(process.env.ETZAN_WALLET_TOPUPS_ENABLED!=="true"||process.env.MOYASAR_AFT_ENABLED!=="true")return NextResponse.json({error:"شحن المحفظة غير مفعّل بعد. يجب تفعيل AFT لحساب التاجر لدى Moyasar أولاً."},{status:503});
 const rFirst=clean(process.env.ETZAN_AFT_RECIPIENT_FIRST_NAME,30),rLast=clean(process.env.ETZAN_AFT_RECIPIENT_LAST_NAME,35),rAddress=clean(process.env.ETZAN_AFT_RECIPIENT_ADDRESS,50),publishable=process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY||"";
 if(!rFirst||!rLast||!rAddress||!publishable)return NextResponse.json({error:"بيانات المستفيد التجاري ومفتاح Moyasar العام غير مكتملة."},{status:503});
 if(first.length<2||last.length<2||address.length<5||!idTypes.has(idType)||id.length<4||phone.length<7||!/^[A-Z]{2}$/.test(country))return NextResponse.json({error:"أكمل بيانات هوية وعنوان صاحب البطاقة ورقم الهاتف."},{status:400});
 let amount=0;try{amount=sarToHalalas(data.amountSar)}catch{return NextResponse.json({error:"أدخل مبلغاً صالحاً بالريال السعودي."},{status:400})}
 const min=Math.max(1,Number(process.env.ETZAN_WALLET_MIN_TOPUP_SAR||"10")),max=Math.max(min,Math.min(100000,Number(process.env.ETZAN_WALLET_MAX_TOPUP_SAR||"10000")));
 if(amount<min*100||amount>max*100)return NextResponse.json({error:"مبلغ الشحن يجب أن يكون بين "+min+" و"+max+" ريال سعودي."},{status:400});
 try{const db=await getClinicalDatabase();await ensurePlatformWallet(db,actor);
 const topupId=randomUUID(),description="ETZAN Wallet Topup "+topupId,callback=new URL("/payment-result",request.nextUrl.origin);callback.searchParams.set("walletTopupId",topupId);
 const sender={first_name:first,last_name:last,address,id_type:idType,id,phone_number:phone,locality,country_code:country};
 const recipient={first_name:rFirst,last_name:rLast,address:rAddress,locality:clean(process.env.ETZAN_AFT_RECIPIENT_LOCALITY,50),country:clean(process.env.ETZAN_AFT_RECIPIENT_COUNTRY,2)||"SA"};
 const col=db.collection("platform_wallet_topups");await col.createIndex({topupId:1},{unique:true});await col.createIndex({userId:1,createdAt:-1});
 await col.insertOne({topupId,userId:actor.userId,email:actor.email.toLowerCase(),amountHalalas:amount,currency:"SAR",description,callbackUrl:callback.toString(),status:"pending",createdAt:new Date(),returnTo:typeof data.returnTo==="string"&&data.returnTo.startsWith("/")&&!data.returnTo.startsWith("//")?data.returnTo.slice(0,500):"/wallet"});
 const apple=process.env.NEXT_PUBLIC_MOYASAR_APPLE_PAY_VALIDATE_MERCHANT_URL||"";
 return NextResponse.json({success:true,topupId,amount,currency:"SAR",description,callbackUrl:callback.toString(),publishableApiKey:publishable,methods:apple?["creditcard","applepay","samsungpay"]:["creditcard","samsungpay"],sender,recipient,applePayValidationUrl:apple},{headers:{"Cache-Control":"no-store"}});
 }catch(error){console.error("Wallet top-up initialization failed",error);return NextResponse.json({error:"تعذر إنشاء طلب شحن المحفظة."},{status:503})}
}
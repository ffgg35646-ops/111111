import {NextRequest,NextResponse} from "next/server";
import {getClinicalDatabase} from "@/lib/mongodb";
import {requirePlatformRole} from "@/lib/platform-auth";
import {ensurePlatformWallet,halalasToSar} from "@/lib/platform-wallet";
export const runtime="nodejs";
export async function GET(request:NextRequest){
 const actor=await requirePlatformRole(request,["trainee","admin","supervisor","trainer"]);if(!actor)return NextResponse.json({error:"سجّل الدخول لعرض محفظتك."},{status:401});
 try{const db=await getClinicalDatabase(),wallet=await ensurePlatformWallet(db,actor);
 const rows=await db.collection("platform_wallet_transactions").find({userId:actor.userId},{projection:{_id:0,reference:1,type:1,amountHalalas:1,balanceAfterHalalas:1,currency:1,description:1,status:1,createdAt:1}}).sort({createdAt:-1}).limit(100).toArray();
 const recipientReady=Boolean(process.env.ETZAN_AFT_RECIPIENT_FIRST_NAME&&process.env.ETZAN_AFT_RECIPIENT_LAST_NAME&&process.env.ETZAN_AFT_RECIPIENT_ADDRESS);
 const topupsEnabled=process.env.ETZAN_WALLET_TOPUPS_ENABLED==="true"&&process.env.MOYASAR_AFT_ENABLED==="true"&&recipientReady&&Boolean(process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY);
 const minimum=Math.max(1,Number(process.env.ETZAN_WALLET_MIN_TOPUP_SAR||"10")),maximum=Math.max(minimum,Math.min(100000,Number(process.env.ETZAN_WALLET_MAX_TOPUP_SAR||"10000")));
 return NextResponse.json({wallet:{...wallet,balance:halalasToSar(wallet.balanceHalalas)},topupsEnabled,topupLimits:{minimumSar:minimum,maximumSar:maximum},transactions:rows.map(row=>({...row,amount:halalasToSar(row.amountHalalas),balanceAfter:halalasToSar(row.balanceAfterHalalas)}))},{headers:{"Cache-Control":"no-store"}});
 }catch(error){console.error("Wallet summary failed",error);return NextResponse.json({error:"تعذر تحميل المحفظة حالياً."},{status:503});}
}
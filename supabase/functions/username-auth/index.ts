import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const validLoginId=(v:unknown):v is string=>typeof v==="string"&&/^[a-z][a-z0-9]{3,15}$/.test(v);
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
async function hmac(value:string,secret:string){const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return hex(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value)));}
async function listUsers(admin:any,match:(user:any)=>boolean){
  for(let page=1;page<=20;page++){const {data,error}=await admin.auth.admin.listUsers({page,perPage:1000});if(error)throw error;const found=data.users.find(match);if(found)return found;if(data.users.length<1000)break;}
  return null;
}
async function identityHashes(admin:any,email:string,phone:string){
  const {data:settings,error}=await admin.schema("private").from("guardian_trial_settings").select("hash_key").eq("singleton",true).single();
  if(error||!settings?.hash_key)throw error||new Error("Missing trial hash key");
  return {emailHash:await hmac(email,settings.hash_key),phoneHash:await hmac(phone,settings.hash_key)};
}
async function hasTrialHistory(admin:any,emailHash:string,phoneHash:string){
  const [historyEmail,historyPhone,appEmail,appPhone]=await Promise.all([
    admin.schema("private").from("guardian_trial_history").select("id").eq("guardian_email_hash",emailHash).limit(1),
    admin.schema("private").from("guardian_trial_history").select("id").eq("guardian_phone_hash",phoneHash).limit(1),
    admin.schema("private").from("guardian_trial_applications").select("id").eq("guardian_email_hash",emailHash).limit(1),
    admin.schema("private").from("guardian_trial_applications").select("id").eq("guardian_phone_hash",phoneHash).limit(1)
  ]);
  const error=[historyEmail,historyPhone,appEmail,appPhone].find(x=>x.error)?.error;
  if(error)throw error;
  return !!(historyEmail.data?.length||historyPhone.data?.length||appEmail.data?.length||appPhone.data?.length);
}
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(req.method!=="POST")return json({error:"POST 요청만 허용됩니다."},405);
  const url=Deno.env.get("SUPABASE_URL"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),anonKey=Deno.env.get("SUPABASE_ANON_KEY");
  if(!url||!serviceKey||!anonKey)return json({error:"서버 인증 설정이 없습니다."},500);
  let body:Record<string,unknown>;try{body=await req.json();}catch{return json({error:"요청 형식이 올바르지 않습니다."},400);}
  const admin=createClient(url,serviceKey,{auth:{autoRefreshToken:false,persistSession:false}});
  if(body.action==="check_login_id"){
    const loginId=String(body.login_id||"").trim().toLowerCase();
    if(!validLoginId(loginId))return json({available:false,error:"아이디는 영문 소문자로 시작하는 4~16자의 영문 소문자·숫자 조합이어야 합니다."},400);
    try{
      const {data:reserved,error}=await admin.rpc("check_guardian_login_id",{p_login_id:loginId});
      if(error)throw error;
      const authUser=await listUsers(admin,(u:any)=>String(u.user_metadata?.login_id||"").toLowerCase()===loginId);
      return json({available:reserved!==true&&!authUser});
    }catch(error){console.error("Login ID check failed",error);return json({error:"아이디 중복 확인을 처리하지 못했습니다."},500);}
  }
  if(body.action==="reserve_login_id"){
    const loginId=String(body.login_id||"").trim().toLowerCase(),email=String(body.email||"").trim().toLowerCase();
    if(!validLoginId(loginId)||!/^\S+@\S+\.\S+$/.test(email))return json({error:"아이디와 이메일을 정확히 입력해 주세요."},400);
    try{
      const authUser=await listUsers(admin,(u:any)=>String(u.email||"").toLowerCase()===email);
      if(!authUser)return json({error:"가입 계정을 확인하지 못했습니다. 입력한 이메일 주소를 확인해 주세요."},409);
      const storedLoginId=String(authUser.user_metadata?.login_id||"").toLowerCase();
      if(storedLoginId!==loginId){
        const bearer=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
        const {data:verified,error:verifyError}=bearer?await admin.auth.getUser(bearer):{data:{user:null},error:null};
        const isKakao=(authUser.app_metadata?.provider==="kakao" || authUser.identities?.some((identity:any)=>identity.provider==="kakao"));
        if(verifyError || !verified?.user || verified.user.id!==authUser.id || !isKakao){
          return json({error:"이미 가입된 이메일입니다. 해당 카카오 계정으로 먼저 가입을 진행해 주세요."},409);
        }
      }
      const {data:reservation,error}=await admin.rpc("reserve_guardian_login_id",{p_login_id:loginId,p_email:email,p_user_id:authUser.id});
      if(error)throw error;
      if(reservation!=="ok")return json({error:"이미 사용 중인 아이디입니다."},409);
      return json({ok:true});
    }catch(error){console.error("Login ID reservation failed",error);return json({error:"아이디 등록을 처리하지 못했습니다."},500);}
  }
  if(body.action==="trial_check"||body.action==="record_trial_application"){
    return json({error:"무료 체험 중복 확인은 Step20 전용 API를 이용해 주세요."},410);
  }
  if(body.action==="login"){
    const loginId=String(body.login_id||"").trim().toLowerCase(),password=String(body.password||"");
    if(!validLoginId(loginId)||!password)return json({error:"아이디 또는 비밀번호를 확인해 주세요."},400);
    try{
      const authUser=await listUsers(admin,(u:any)=>String(u.user_metadata?.login_id||"").trim().toLowerCase()===loginId);
      if(!authUser?.email)return json({error:"아이디 또는 비밀번호가 올바르지 않습니다."},401);
      const client=createClient(url,anonKey,{auth:{autoRefreshToken:false,persistSession:false}});
      const {data,error}=await client.auth.signInWithPassword({email:authUser.email,password});
      if(error||!data.session)return json({error:"아이디 또는 비밀번호가 올바르지 않습니다."},401);
      return json({session:data.session});
    }catch(error){console.error("Username login failed",error);return json({error:"로그인을 처리하지 못했습니다."},500);}
  }
  return json({error:"지원하지 않는 요청입니다."},400);
});
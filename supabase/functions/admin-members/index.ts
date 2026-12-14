import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST 요청만 허용됩니다." }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token || !anonKey) return json({ error: "로그인이 필요합니다." }, 401);

  const authClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "로그인 세션이 유효하지 않습니다." }, 401);

  const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: admin, error: adminError } = await db.from("admin_users").select("role").eq("user_id", authData.user.id).maybeSingle();
  if (adminError || !admin) return json({ error: "관리자 권한이 없습니다." }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "요청 형식이 올바르지 않습니다." }, 400); }

  if (body.action === "list") {
    const { data: authUsers, error: usersError } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (usersError) return json({ error: usersError.message }, 500);
    const ids = authUsers.users.map((u) => u.id);
    const [{ data: profiles }, { data: subscriptions }] = await Promise.all([
      db.from("member_profiles").select("user_id,display_name,grade,is_test,created_at").in("user_id", ids),
      db.from("subscriptions").select("id,user_id,plan_months,is_trial,starts_at,ends_at,status,payment_status,amount_krw,memo,created_at").in("user_id", ids).order("created_at", { ascending: false }),
    ]);
    const profileMap = new Map((profiles || []).map((p) => [p.user_id, p]));
    const subMap = new Map<string, any>();
    for (const s of subscriptions || []) if (!subMap.has(s.user_id)) subMap.set(s.user_id, s);
    const members = authUsers.users.map((u) => ({
      id: u.id, email: u.email, phone: u.phone, login_id: u.user_metadata?.login_id || null,
      created_at: u.created_at, last_sign_in_at: u.last_sign_in_at,
      email_confirmed: !!u.email_confirmed_at,
      profile: profileMap.get(u.id) || null,
      subscription: subMap.get(u.id) || null,
      is_test: u.app_metadata?.kidsquiz_test_account === true || !!profileMap.get(u.id)?.is_test,
    }));
    const now = Date.now();
    const active = members.filter((m) => m.subscription?.status === "active" && new Date(m.subscription.ends_at).getTime() >= now).length;
    return json({ members, summary: { total: members.length, active, expired: members.filter((m) => m.subscription && new Date(m.subscription.ends_at).getTime() < now).length, no_subscription: members.filter((m) => !m.subscription).length } });
  }



  if (body.action === "create_test_users") {
    const accounts = Array.isArray(body.accounts) ? body.accounts : [];
    if (accounts.length !== 12) return json({ error: "테스트 계정은 12개 묶음으로 생성해야 합니다." }, 400);
    const createdUsers: any[] = [];
    const now = new Date();
    const end = new Date(now);
    end.setMonth(end.getMonth() + 12);
    for (const item of accounts) {
      const loginId = String(item.login_id || "").trim().toLowerCase();
      const email = String(item.email || "").trim().toLowerCase();
      const password = String(item.password || "");
      const displayName = String(item.display_name || "").trim();
      const grade = Number(item.grade);
      if (!/^[a-z][a-z0-9]{3,15}$/.test(loginId) || email !== `${loginId}@step20.test` || password !== `${loginId}!@` || ![1,2,3,4,5,6].includes(grade)) {
        return json({ error: "테스트 계정 정보 형식이 올바르지 않습니다." }, 400);
      }
    }
    const uniqueIds = new Set(accounts.map((item: any) => String(item.login_id).toLowerCase()));
    if (uniqueIds.size !== 12) return json({ error: "중복된 테스트 아이디가 있습니다." }, 400);
    try {
      for (const item of accounts) {
        const loginId = String(item.login_id).toLowerCase();
        const email = String(item.email).toLowerCase();
        const { data: created, error: createError } = await db.auth.admin.createUser({
          email, password: String(item.password), email_confirm: true,
          user_metadata: { login_id: loginId, account_type: "guardian", is_test_account: true, display_name: item.display_name, student_name: item.display_name, grade: Number(item.grade) },
          app_metadata: { kidsquiz_test_account: true },
        });
        if (createError || !created.user) throw new Error(`${loginId}: ${createError?.message || "계정 생성 실패"}`);
        const userId = created.user.id;
        createdUsers.push({ id: userId, login_id: loginId, email, display_name: item.display_name, grade: Number(item.grade) });
        const { data: reservation, error: reservationError } = await db.rpc("reserve_guardian_login_id", {
          p_login_id: loginId, p_email: email, p_user_id: userId,
        });
        if (reservationError || reservation !== "ok") throw new Error(`${loginId}: 로그인 아이디 등록 실패`);
        const { error: profileError } = await db.from("member_profiles").upsert({
          user_id: userId, display_name: item.display_name, grade: Number(item.grade), is_test: true, updated_at: now.toISOString(),
        });
        if (profileError) throw new Error(`${loginId}: 프로필 저장 실패`);
        const { error: subscriptionError } = await db.from("subscriptions").insert({
          user_id: userId, plan_months: 12, is_trial: false, starts_at: now.toISOString(), ends_at: end.toISOString(),
          status: "active", payment_status: "manual", amount_krw: 0, memo: "관리자 일괄 생성 테스트 계정",
        });
        if (subscriptionError) throw new Error(`${loginId}: 테스트 이용권 생성 실패`);
      }
      return json({ created: createdUsers, message: "12개 테스트 계정이 생성되었습니다." });
    } catch (error) {
      for (const user of createdUsers.reverse()) {
        await db.from("subscriptions").delete().eq("user_id", user.id);
        await db.from("member_profiles").delete().eq("user_id", user.id);
        await db.auth.admin.deleteUser(user.id);
      }
      return json({ error: `일괄 생성 실패: ${error instanceof Error ? error.message : "알 수 없는 오류"} · 이번 작업에서 생성한 계정은 정리했습니다.` }, 500);
    }
  }

  if (body.action === "create_test_user") {
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const display_name = String(body.display_name || "").trim();
    const grade = Number(body.grade);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "올바른 이메일 주소를 입력해 주세요." }, 400);
    if (password.length < 8) return json({ error: "비밀번호는 8자 이상이어야 합니다." }, 400);
    if (![1,2,3,4,5,6].includes(grade)) return json({ error: "학년을 선택해 주세요." }, 400);
    const { data: created, error: createError } = await db.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { is_test_account: true, display_name, grade },
      app_metadata: { kidsquiz_test_account: true },
    });
    if (createError || !created.user) return json({ error: createError?.message || "테스트 계정을 생성하지 못했습니다." }, 400);
    const userId = created.user.id;
    const now = new Date();
    const end = new Date(now);
    end.setMonth(end.getMonth() + 12);
    const { error: profileError } = await db.from("member_profiles").upsert({
      user_id: userId, display_name: display_name || null, grade, is_test: true, updated_at: now.toISOString(),
    });
    if (profileError) {
      await db.auth.admin.deleteUser(userId);
      return json({ error: "테스트 계정 프로필 저장 실패: " + profileError.message }, 500);
    }
    const { error: subscriptionError } = await db.from("subscriptions").insert({
      user_id: userId, plan_months: 12, is_trial: false,
      starts_at: now.toISOString(), ends_at: end.toISOString(),
      status: "active", payment_status: "manual", amount_krw: 0,
      memo: "관리자 페이지에서 생성한 테스트 계정",
    });
    if (subscriptionError) {
      await db.from("member_profiles").delete().eq("user_id", userId);
      await db.auth.admin.deleteUser(userId);
      return json({ error: "테스트 계정 이용권 생성 실패: " + subscriptionError.message }, 500);
    }
    return json({ user: { id: userId, email, display_name, grade }, message: "테스트 계정이 생성되었습니다." });
  }

  if (body.action === "set_test_account") {
    const userId = String(body.user_id || "");
    const isTest = body.is_test === true;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
      return json({ error: "회원 식별 정보가 올바르지 않습니다." }, 400);
    }

    const { data: target, error: targetError } = await db.auth.admin.getUserById(userId);
    if (targetError || !target?.user) return json({ error: "회원을 찾을 수 없습니다." }, 404);

    const previousAppMetadata = target.user.app_metadata || {};
    const nextAppMetadata = { ...previousAppMetadata };
    if (isTest) nextAppMetadata.kidsquiz_test_account = true;
    else delete nextAppMetadata.kidsquiz_test_account;

    const { error: metadataError } = await db.auth.admin.updateUserById(userId, {
      app_metadata: nextAppMetadata,
    });
    if (metadataError) return json({ error: "테스트 계정 권한을 변경하지 못했습니다: " + metadataError.message }, 500);

    const now = new Date().toISOString();
    const { data: existingProfile, error: existingProfileError } = await db
      .from("member_profiles").select("user_id").eq("user_id", userId).maybeSingle();
    if (existingProfileError) {
      await db.auth.admin.updateUserById(userId, { app_metadata: previousAppMetadata });
      return json({ error: "회원 프로필을 확인하지 못했습니다." }, 500);
    }

    const profileResult = existingProfile
      ? await db.from("member_profiles").update({ is_test: isTest, updated_at: now }).eq("user_id", userId)
      : await db.from("member_profiles").insert({ user_id: userId, is_test: isTest, created_at: now, updated_at: now });
    if (profileResult.error) {
      await db.auth.admin.updateUserById(userId, { app_metadata: previousAppMetadata });
      return json({ error: "테스트 계정 표시를 저장하지 못했습니다: " + profileResult.error.message }, 500);
    }

    return json({
      user_id: userId,
      is_test: isTest,
      message: isTest ? "운영자 테스트 계정으로 지정되었습니다." : "일반 회원 계정으로 변경되었습니다.",
    });
  }

  if (body.action === "save_subscription") {
    const { user_id, plan_months, is_trial, starts_at, status, payment_status, amount_krw, memo } = body;
    if (typeof user_id !== "string" || (!is_trial && ![3, 6, 12].includes(Number(plan_months)))) return json({ error: "회원 또는 구독 기간 값이 올바르지 않습니다." }, 400);
    if (!["active", "paused", "canceled"].includes(status || "active")) return json({ error: "구독 상태가 올바르지 않습니다." }, 400);
    if (!["paid", "pending", "refunded", "manual"].includes(payment_status || "manual")) return json({ error: "결제 상태가 올바르지 않습니다." }, 400);
    const start = starts_at ? new Date(starts_at) : new Date();
    if (Number.isNaN(start.getTime())) return json({ error: "시작일이 올바르지 않습니다." }, 400);
    const end = new Date(start);
    if (is_trial) end.setDate(end.getDate() + 14);
    else end.setMonth(end.getMonth() + Number(plan_months));
    const payload = { user_id, plan_months: Number(plan_months), is_trial: !!is_trial, starts_at: start.toISOString(), ends_at: end.toISOString(), status: status || "active", payment_status: payment_status || "manual", amount_krw: amount_krw === "" || amount_krw == null ? null : Number(amount_krw), memo: memo || null, updated_at: new Date().toISOString() };
    if (payload.amount_krw !== null && (!Number.isInteger(payload.amount_krw) || payload.amount_krw < 0)) return json({ error: "결제 금액은 0 이상의 정수여야 합니다." }, 400);
    const { data, error } = await db.from("subscriptions").insert(payload).select().single();
    if (error) return json({ error: error.message }, 500);
    return json({ subscription: data });
  }

  if (body.action === "update_profile") {
    const { user_id, display_name, grade } = body;
    if (typeof user_id !== "string" || (grade !== null && grade !== "" && ![1,2,3,4,5,6].includes(Number(grade)))) return json({ error: "회원 정보가 올바르지 않습니다." }, 400);
    const { data, error } = await db.from("member_profiles").upsert({ user_id, display_name: display_name || null, grade: grade === "" || grade == null ? null : Number(grade), updated_at: new Date().toISOString() }).select().single();
    if (error) return json({ error: error.message }, 500);
    return json({ profile: data });
  }

  return json({ error: "지원하지 않는 작업입니다." }, 400);
});

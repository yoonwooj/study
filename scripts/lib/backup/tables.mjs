// Supabase 백업 대상 테이블 정의.
//
// - `order`: Range 헤더로 나눠 받을 때 행 순서가 흔들려 누락·중복이 생기지 않도록
//   지정하는 정렬 키(기본키 조합). 컬럼이 실제로 없으면 백업 스크립트가 자동으로
//   정렬 없이 다시 시도한다.
// - 새 테이블이 생기면 이 파일에 추가하면 된다. 워크플로에서 자동 발견(discover)을
//   켜 두면 여기에 없는 새 테이블도 '기타(자동 발견)' 그룹으로 함께 백업된다.

export const TABLE_GROUPS = [
  {
    key: "members",
    label: "회원·계정",
    tables: [
      { name: "guardian_accounts", label: "보호자 계정 상태", order: "user_id" },
      { name: "member_profiles", label: "보호자 프로필", order: "user_id" },
      { name: "student_profiles", label: "자녀 프로필", order: "id" },
      { name: "subscriptions", label: "이용권·결제 상태", order: "id" },
      { name: "admin_users", label: "관리자 권한", order: "user_id" },
      { name: "admin_deleted_members", label: "탈퇴 회원 보관본", order: "id" },
    ],
  },
  {
    key: "learning",
    label: "학습 기록",
    tables: [
      { name: "student_quiz_sessions", label: "오늘의 문제 풀이 세션", order: "id" },
      { name: "student_question_history", label: "문항별 풀이 이력", order: "user_id,question_id,student_id" },
      { name: "student_wrong_notes", label: "오답노트", order: "id" },
      { name: "student_learning_ranges", label: "이번 주 학습 범위", order: "user_id,grade,semester,subject,student_id" },
      { name: "student_curriculum", label: "자녀 교과 진행", order: "" },
      { name: "school_timetables", label: "학교 시간표", order: "" },
    ],
  },
  {
    key: "content",
    label: "문제·교과서 콘텐츠",
    tables: [
      { name: "textbook_units", label: "교과서 단원", order: "id" },
      { name: "textbook_catalog_records", label: "교과서 목차 원본", order: "id" },
      { name: "textbook_catalog_datasets", label: "목차 데이터셋", order: "id" },
      { name: "textbook_supplementary_references", label: "교과서 참고자료", order: "id" },
      { name: "unit_daily_targets", label: "매일 생성 대상 단원", order: "unit_id" },
      { name: "questions", label: "생성된 문제", order: "id" },
      { name: "daily_wisdom", label: "오늘의 명언·속담", order: "id" },
      { name: "hanja_dictionary", label: "하루한자 사전", order: "character" },
    ],
  },
  {
    key: "ops",
    label: "운영",
    tables: [
      { name: "generation_runs", label: "새벽 문제 생성 기록", order: "id" },
      { name: "inquiries", label: "1:1 문의", order: "id" },
      { name: "notices", label: "공지사항", order: "created_at" },
    ],
  },
];

// Supabase Auth 계정(auth.users)은 REST 테이블이 아니라 Admin API로 받는다.
// 이메일·가입일·마지막 로그인 등 회원 복구에 필요한 정보가 들어 있다.
export const AUTH_USERS = {
  key: "auth",
  label: "Supabase Auth 계정 (/auth/v1/admin/users)",
  endpoint: "/auth/v1/admin/users",
};

// 백업에서 빼는 테이블과 그 이유. 요약(Job Summary)에도 함께 표시된다.
export const EXCLUDED_TABLES = [
  {
    name: "student_sessions",
    reason: "기기 세션 토큰 — 복원 대상이 아니고, 백업 파일에 남기지 않는 편이 안전",
  },
];

export const EXTERNAL_NOTES = [
  "private 스키마(guardian_login_ids, guardian_trial_history)는 Data API에 노출되어 있지 않아 이 백업에 포함되지 않는다. 필요하면 Supabase SQL Editor에서 따로 내려받는다(docs/production-setup-guide.md 참고).",
];

// 그룹별 테이블을 한 줄로 펼친 목록.
export function allTables() {
  return TABLE_GROUPS.flatMap((group) =>
    group.tables.map((table) => ({ ...table, group: group.key, groupLabel: group.label })),
  );
}

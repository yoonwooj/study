// 단원 묶음 정규화 — worker/question-rules.js 의 normalizeUnitName 과 같은 규칙이어야 합니다.
// 같은 학년·학기의 같은 단원이라도 출판사 교과서 차례에 적힌 단원명이 띄어쓰기·조사 하나만
// 다르거나(6-1 사회 '민주주의와 시민의 참여' ↔ '민주주의와 시민 참여',
// 4-2 사회 '지역문제 해결과 지역을 알리는 노력' ↔ '지역문제를 해결하고 지역을 알리는 노력')
// 5-2 과학처럼 2·3단원 번호가 서로 바뀌어 있을 수 있어, 단원 번호 대신 이름으로 묶습니다.
const UNIT_NAME_VARIANTS = {
  '민주주의와시민의참여': '민주주의와시민참여',
  '지역문제해결과지역을알리는노력': '지역문제를해결하고지역을알리는노력',
}

export function unitGroupName(unit) {
  const normalized = String(unit?.unit_name ?? '')
    .replace(/^\s*\d+\s*[.)]\s*/, '')
    .replace(/[\s.·ㆍ\-–—(){}[\]"'’‘,:;!?]/g, '')
    .toLowerCase()
  return UNIT_NAME_VARIANTS[normalized] || normalized
}

// 1:1 문의 접수는 Cloudflare Worker(/api/inquiries)가 대신 저장합니다.
// (public.inquiries 테이블은 브라우저에서 직접 읽거나 쓸 수 없습니다.)
export async function submitInquiry(payload, accessToken = '') {
  const response = await fetch('/api/inquiries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(payload),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || '문의를 접수하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  return data
}

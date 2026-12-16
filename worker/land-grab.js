// 🗺️ 지식 땅따먹기 — 보드 배치 · 점수 계산 · AI 상대 규칙(순수 함수 모음)
// DB·요청 처리는 worker/index.js의 지식 땅따먹기 핸들러가 맡고, 여기서는 규칙만 다룹니다.
//
// 점수 규칙
// · 기본 칸 = 2점, ★ 2배 칸 = 4점
// · 가로·세로(상하좌우)로 이어진 같은 참가자의 땅 덩어리가 3칸 이상이면
//   (칸 수 - 2) × 2점을 연결 보너스로 더합니다. (3칸 연결 +2점, 5칸 연결 +6점)
// · 총점 = 기본 점수 + 연결 보너스. 동점이면 땅이 많은 쪽 → 연결 보너스가 큰 쪽 → 슬롯 순.

export const LG_SIZE = 5;
export const LG_SUBJECTS = ["kor", "math", "sang", "hanja"];
export const LG_SUBJECT_LABEL = { kor: "국어", math: "수학", sang: "상식", hanja: "한자" };
export const LG_SUBJECT_ICON = { kor: "📖", math: "🔢", sang: "💡", hanja: "漢" };
export const LG_STAR_COUNT = 4;
export const LG_WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"];

// AI 상대 후보: 실명 대신 랜덤 별명을 씁니다. accuracy는 문제를 맞힐 확률, studyRate는 그날 학습할 확률.
export const LG_PERSONAS = [
  { name: "빛나는여우", accuracy: 0.8, studyRate: 0.9 },
  { name: "씩씩한호랑이", accuracy: 0.7, studyRate: 0.82 },
  { name: "용감한수달", accuracy: 0.75, studyRate: 0.86 },
  { name: "다정한판다", accuracy: 0.68, studyRate: 0.8 },
  { name: "명랑한토끼", accuracy: 0.72, studyRate: 0.85 },
  { name: "지혜로운부엉이", accuracy: 0.82, studyRate: 0.84 },
  { name: "든든한곰", accuracy: 0.66, studyRate: 0.86 },
  { name: "재빠른다람쥐", accuracy: 0.74, studyRate: 0.88 },
  { name: "반짝이는사슴", accuracy: 0.7, studyRate: 0.82 },
  { name: "날렵한매", accuracy: 0.78, studyRate: 0.8 },
];

// "YYYY-MM-DD" 날짜 계산(UTC 달력 기준 — 서울 날짜 문자열을 그대로 더하고 뺍니다).
export function lgAddDays(dateText, delta) {
  const [year, month, day] = String(dateText).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function lgDatesBetween(startDate, endDate) {
  const out = [];
  if (!startDate || !endDate || endDate < startDate) return out;
  for (let d = startDate, guard = 0; d <= endDate && guard < 60; d = lgAddDays(d, 1), guard += 1) out.push(d);
  return out;
}

// 서울 날짜의 특정 시각을 ISO 문자열(+09:00)로 만듭니다.
export function lgSeoulIso(dateText, hour = 9, minute = 0) {
  const hh = String(Math.max(0, Math.min(23, Math.floor(hour)))).padStart(2, "0");
  const mm = String(Math.max(0, Math.min(59, Math.floor(minute)))).padStart(2, "0");
  return `${dateText}T${hh}:${mm}:00+09:00`;
}

export function lgWeekEnd(weekStart) {
  return lgAddDays(weekStart, 6);
}

export function lgDayLabel(weekStart, dateText) {
  const index = Math.round((Date.parse(`${dateText}T00:00:00Z`) - Date.parse(`${weekStart}T00:00:00Z`)) / 86400000);
  return LG_WEEKDAYS[index] || "";
}

export function lgDemoLayoutStars() {
  return new Set(["1,1", "2,2", "0,3", "4,4"]);
}

// 5×5 보드: 과목 4종을 고르게 섞고(국어 7 · 수학 6 · 상식 6 · 한자 6) ★ 2배 칸 4개를 랜덤 배치합니다.
export function lgGenerateTiles(rng = Math.random) {
  const subjects = [
    ...Array(7).fill("kor"),
    ...Array(6).fill("math"),
    ...Array(6).fill("sang"),
    ...Array(6).fill("hanja"),
  ];
  for (let i = subjects.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [subjects[i], subjects[j]] = [subjects[j], subjects[i]];
  }
  const starIndexes = new Set();
  while (starIndexes.size < LG_STAR_COUNT) starIndexes.add(Math.floor(rng() * (LG_SIZE * LG_SIZE)));
  const tiles = [];
  for (let row = 0; row < LG_SIZE; row += 1) {
    for (let col = 0; col < LG_SIZE; col += 1) {
      const index = row * LG_SIZE + col;
      tiles.push({
        row, col,
        subject: subjects[index],
        is_star: starIndexes.has(index),
        owner_slot: null,
      });
    }
  }
  return tiles;
}

// AI 상대 2명(서로 다른 별명)을 고릅니다. 슬롯 1이 조금 더 실력 있는 상대가 되도록 확률을 나눠 줍니다.
export function lgPickPersonas(rng = Math.random) {
  const pool = [...LG_PERSONAS];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const first = pool[0];
  const second = pool[1];
  const stronger = first.accuracy >= second.accuracy ? first : second;
  const lighter = stronger === first ? second : first;
  return [
    { ...stronger, slot: 1 },
    { ...lighter, slot: 2 },
  ];
}

function neighborCoords(row, col) {
  return [[row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]]
    .filter(([r, c]) => r >= 0 && r < LG_SIZE && c >= 0 && c < LG_SIZE);
}

function cellKey(row, col) { return `${row},${col}`; }

// 같은 참가자의 상하좌우 연결 덩어리(3칸 이상)를 찾습니다.
export function lgConnectedGroups(ownedCells) {
  const owned = new Map(ownedCells.map((cell) => [cellKey(cell.row, cell.col), cell]));
  const seen = new Set();
  const groups = [];
  for (const cell of ownedCells) {
    const startKey = cellKey(cell.row, cell.col);
    if (seen.has(startKey)) continue;
    const queue = [cell];
    seen.add(startKey);
    const comp = [];
    while (queue.length) {
      const current = queue.shift();
      comp.push(current);
      for (const [r, c] of neighborCoords(current.row, current.col)) {
        const key = cellKey(r, c);
        if (owned.has(key) && !seen.has(key)) {
          seen.add(key);
          queue.push(owned.get(key));
        }
      }
    }
    if (comp.length >= 3) {
      const rows = comp.map((item) => item.row);
      const cols = comp.map((item) => item.col);
      const maxRow = Math.max(...rows);
      const minCol = Math.min(...cols);
      const maxCol = Math.max(...cols);
      const bottom = comp.filter((item) => item.row === maxRow);
      // 배지 위치: 덩어리 아래쪽 가운데 칸(없으면 아래쪽 칸 중 가운데에 가까운 칸)
      const targetCol = Math.round((minCol + maxCol) / 2);
      const anchorCell = bottom.find((item) => item.col === targetCol)
        || [...bottom].sort((a, b) => Math.abs(a.col - targetCol) - Math.abs(b.col - targetCol))[0]
        || comp[0];
      groups.push({
        size: comp.length,
        bonus: (comp.length - 2) * 2,
        anchor: [anchorCell.row, anchorCell.col],
        cells: comp.map((item) => [item.row, item.col]),
      });
    }
  }
  return groups.sort((a, b) => b.size - a.size);
}

// 참가자별 점수·순위를 계산합니다. participants: [{ id, slot, display_name, is_ai }]
export function lgScoreBoard(tiles, participants) {
  const slots = [...participants].sort((a, b) => a.slot - b.slot);
  const scored = slots.map((participant) => {
    const owned = tiles.filter((tile) => tile.owner_slot === participant.slot);
    const base = owned.reduce((sum, tile) => sum + (tile.is_star ? 4 : 2), 0);
    const groups = lgConnectedGroups(owned);
    const bonus = groups.reduce((sum, group) => sum + group.bonus, 0);
    return {
      participant_id: participant.id,
      slot: participant.slot,
      name: participant.slot === 0 ? "나" : participant.display_name,
      display_name: participant.display_name,
      is_ai: participant.is_ai === true,
      is_me: participant.slot === 0,
      tiles: owned.length,
      base,
      bonus,
      total: base + bonus,
      groups,
    };
  });
  scored.sort((a, b) =>
    (b.total - a.total) ||
    (b.tiles - a.tiles) ||
    (b.bonus - a.bonus) ||
    (a.slot - b.slot));
  return scored.map((item, index) => ({ ...item, rank: index + 1 }));
}

export function lgEmptyCount(tiles) {
  return tiles.filter((tile) => tile.owner_slot == null).length;
}

// AI 상대가 다음에 노릴 빈 칸을 고릅니다.
// 내 땅과 맞닿은 칸(연결 보너스를 노림)을 우선하고, ★ 2배 칸에 조금 더 관심을 둡니다.
export function lgPickAiTile(tiles, slot, rng = Math.random) {
  const empty = tiles.filter((tile) => tile.owner_slot == null);
  if (!empty.length) return null;
  const scored = empty.map((tile) => {
    const neighbors = neighborCoords(tile.row, tile.col)
      .map(([r, c]) => tiles.find((item) => item.row === r && item.col === c))
      .filter(Boolean);
    const ownNeighbors = neighbors.filter((item) => item.owner_slot === slot).length;
    const oppNeighbors = neighbors.filter((item) => item.owner_slot != null && item.owner_slot !== slot).length;
    let score = rng() * 1.1;
    score += ownNeighbors * 6;
    score -= oppNeighbors * 0.6; // 상대 연결을 도와주는 자리는 살짝 피함
    if (tile.is_star) score += 2.2;
    return { tile, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0].tile;
}

// 테스트 계정의 「지난주 결과 샘플」용 25칸 완판 배치.
// 나(0) 10칸(3×3+1, 한 덩어리) 40점 · 상대1 8칸 26점 · 상대2 7칸 22점 → 내가 1위로 우승합니다.
export const LG_DEMO_OWNER_GRID = [
  [2, 2, 1, 1, 1],
  [2, 0, 0, 0, 1],
  [2, 0, 0, 0, 1],
  [1, 0, 0, 0, 2],
  [1, 1, 0, 2, 2],
];

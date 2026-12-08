// スケジュール共有(LINE等で送るリンク)の、期間の確定・メッセージの作成・発行したURLの端末内の保存。
// 期間・有効期限の上限はサーバー(create_schedule_share)でも確認する。ここでは発行前に画面で案内するために同じ規則を使う
import { addDays, formatEventTime, weekStartOf } from '@/lib/schedule'
import { parseLocalDate, toDateStr } from '@/lib/dates'

const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']

// 共有する内容の選択肢(出欠回答を選ぶと、対象の練習予定の日時・場所と回答欄を表示する)
export const SHARE_KINDS = [
  { key: 'availability', label: '参加可能時間' },
  { key: 'attendance', label: '出欠回答' },
]
// 発行済みのリンクの表示名(以前の「練習予定」だけのリンク(閲覧専用)を含む)
export const KIND_LABELS = { events: '練習予定', availability: '参加可能時間', attendance: '出欠回答' }

export const PERIODS = [
  { key: 'today', label: '今日' },
  { key: 'thisWeek', label: '今週' },
  { key: 'nextWeek', label: '来週' },
  { key: 'thisMonth', label: '今月' },
  { key: 'nextMonth', label: '来月' },
  { key: 'custom', label: '期間指定' },
]

export const MAX_SPAN_DAYS = 62 // 共有できる期間(開始日と終了日を含む)
export const EXPIRES_AFTER_DAYS = 7 // 対象期間の終了日か回答期限の遅い方から、リンクを使える日数
export const MAX_LIFETIME_DAYS = 120 // 発行からの最長の有効期間

function monthRange(year, month) {
  const start = new Date(year, month, 1)
  const end = new Date(year, month + 1, 0) // 月末(2月はうるう年を自動で判定)
  return [toDateStr(start), toDateStr(end)]
}

// 期間の選択を具体的な日付に確定する。週は日曜〜土曜(SCHEDULEのカレンダーと同じ)
export function resolvePeriod(key, today, custom = {}) {
  const d = parseLocalDate(today)
  switch (key) {
    case 'today':
      return { start: today, end: today, title: '今日' }
    case 'thisWeek': {
      const start = weekStartOf(today)
      return { start, end: addDays(start, 6), title: '今週' }
    }
    case 'nextWeek': {
      const start = addDays(weekStartOf(today), 7)
      return { start, end: addDays(start, 6), title: '来週' }
    }
    case 'thisMonth': {
      const [start, end] = monthRange(d.getFullYear(), d.getMonth())
      return { start, end, title: `${d.getMonth() + 1}月` }
    }
    case 'nextMonth': {
      const [start, end] = monthRange(d.getFullYear(), d.getMonth() + 1)
      return { start, end, title: `${parseLocalDate(start).getMonth() + 1}月` }
    }
    default: {
      const start = custom.start || today
      const end = custom.end || start
      return { start, end, title: '' }
    }
  }
}

export function daysBetween(from, to) {
  return Math.round((parseLocalDate(to) - parseLocalDate(from)) / 86400000)
}

export function shortDate(date) {
  const d = parseLocalDate(date)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export function dateWithDay(date) {
  const d = parseLocalDate(date)
  return `${d.getMonth() + 1}/${d.getDate()}(${DAY_LABELS[d.getDay()]})`
}

// 回答期限・有効期限の基準日(対象期間の終了日か回答期限の遅い方)
function lastDay(end, deadline) {
  return deadline && deadline > end ? deadline : end
}

// 回答期限に選べる最後の日(有効期限が発行から120日を超えない日)
export function maxDeadline(today) {
  return addDays(today, MAX_LIFETIME_DAYS - EXPIRES_AFTER_DAYS - 1)
}

// 発行できる設定か(できない場合は理由)。サーバー(create_schedule_share)・DBの制約と同じ規則
export function validateShare({ start, end, kinds, deadline }, today) {
  if (!kinds.length) return '共有する内容を選んでください'
  if (!start || !end || end < start) return '期間の開始日と終了日を確認してください'
  if (daysBetween(start, end) + 1 > MAX_SPAN_DAYS) return `共有できる期間は${MAX_SPAN_DAYS}日までです`
  if (daysBetween(end, today) > 31) return '終わってから1か月以上たった期間は共有できません'
  if (deadline && deadline < today) return '回答期限は今日以降にしてください'
  const last = lastDay(end, deadline)
  // 有効期限(基準日の7日後の終わり)がすでに過ぎている
  if (daysBetween(today, last) + EXPIRES_AFTER_DAYS < 0) return 'リンクの有効期限がすでに過ぎる設定のため発行できません'
  if (daysBetween(today, last) + EXPIRES_AFTER_DAYS + 1 > MAX_LIFETIME_DAYS) return `リンクの有効期限が発行から${MAX_LIFETIME_DAYS}日を超えるため、この設定では共有できません`
  return null
}

// リンクの有効期限(表示用。正しい値はサーバーが決める): 対象期間の終了日か回答期限の遅い方の7日後
export function expiryDate(end, deadline) {
  return addDays(lastDay(end, deadline), EXPIRES_AFTER_DAYS)
}

export function shareUrl(token, origin = typeof window !== 'undefined' ? window.location.origin : '') {
  return `${origin}/s#${token}`
}

// 共有メッセージ(LINE等にそのまま送れる文面)
export function buildShareMessage({ teamName, kinds, start, end, title, events = [], deadline, url, singleEvent = false }) {
  const has = (k) => kinds.includes(k)
  const inputs = has('availability') || has('attendance')
  const label = title || (start === end ? dateWithDay(start) : `${shortDate(start)}〜${shortDate(end)}`)
  const singleLabel = { official: '公式戦の出欠確認', tournament: '大会の出欠確認' }[events[0]?.kind] ?? '練習の出欠確認'
  const heading = singleEvent && !has('availability') ? singleLabel : !inputs ? `${label}の練習予定` : `${label}のスケジュール確認`
  const lines = [`【${teamName}｜${heading}】`, '']
  if (has('events') || has('attendance')) {
    if (events.length === 0) lines.push('この期間の練習予定はまだありません', '')
    for (const e of events) {
      lines.push(`${dateWithDay(e.game_date)}${e.start_time ? formatEventTime(e) : ` ${formatEventTime(e)}`}`)
      lines.push(e.kind === 'tournament' ? `大会${e.name ? ` ${e.name}` : ''}` : e.kind === 'official' ? `公式戦${e.opponent_name ? ` vs ${e.opponent_name}` : ''}` : '練習')
      if (e.location) lines.push(e.location)
      lines.push('')
    }
  }
  if (has('availability')) lines.push(`対象期間:${shortDate(start)}〜${shortDate(end)}`)
  if (deadline && inputs) lines.push(`回答期限:${dateWithDay(deadline)}`)
  if (lines.at(-1) !== '') lines.push('')
  const notOnlyPractice = events.some((e) => e.kind === 'official' || e.kind === 'tournament')
  if (has('availability') && has('attendance')) lines.push(notOnlyPractice ? '参加できる時間帯の入力と、出欠の回答をお願いします。' : '参加できる時間帯の入力と、練習の出欠の回答をお願いします。')
  else if (has('availability')) lines.push('参加できる時間帯の入力をお願いします。')
  else if (has('attendance')) lines.push(notOnlyPractice ? '出欠の回答をお願いします。' : '練習の出欠の回答をお願いします。')
  else lines.push('練習予定の確認をお願いします。')
  lines.push('', url || '［共有URL］')
  return lines.join('\n')
}

// --- 発行したURLの端末内の保存 ---
// 同じ端末から同じURLを再コピーするため、発行した端末の localStorage(scheduleShareLinks:v1)にだけ保存する。サーバーには平文を保存しない。
//   保存するもの: 共有ID → { url, expiresAt, teamId }(メッセージ本文は保存しない)
//   消すとき: 有効期限を過ぎたもの(SCHEDULEを開いたとき・共有シートを開いたとき)、無効化・削除したもの、チームから退出・チームを削除したとき
//   ページの計測(page_views)はパスだけを送り、エラーの記録にもURLの # 以降・この保存内容は含めない
const LINKS_KEY = 'scheduleShareLinks:v1'

function loadLinks() {
  try {
    const v = JSON.parse(localStorage.getItem(LINKS_KEY) || '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

function saveLinks(links) {
  try {
    if (Object.keys(links).length === 0) localStorage.removeItem(LINKS_KEY)
    else localStorage.setItem(LINKS_KEY, JSON.stringify(links))
  } catch {
    // 保存できない環境では、再コピーできないだけ(別の端末と同じく新しく発行する)
  }
}

// 有効期限を過ぎたものは消す
export function savedLinks(now = Date.now()) {
  const links = loadLinks()
  let changed = false
  for (const [id, l] of Object.entries(links)) {
    if (!l?.url || !(Date.parse(l.expiresAt) > now)) {
      delete links[id]
      changed = true
    }
  }
  if (changed) saveLinks(links)
  return links
}

export function rememberLink(id, url, expiresAt, teamId) {
  const links = savedLinks()
  links[id] = { url, expiresAt, teamId }
  saveLinks(links)
}

export function forgetLink(id) {
  const links = savedLinks()
  delete links[id]
  saveLinks(links)
}

// チームから退出・チームを削除したときに、そのチームのリンクを消す
export function forgetLinksForTeam(teamId) {
  const links = savedLinks()
  for (const [id, l] of Object.entries(links)) if (l.teamId === teamId) delete links[id]
  saveLinks(links)
}

// スケジュール共有(LINE等で送るリンク)の、期間の確定・メッセージの作成・発行したURLの端末内の保存。
// 期間・有効期限の上限はサーバー(create_schedule_share・create_schedule_share_dates)でも確認する。ここでは発行前に画面で案内するために同じ規則を使う
import { addDays, formatEventTime, weekStartOf } from '@/lib/schedule'
import { parseLocalDate, toDateStr } from '@/lib/dates'
import { CANONICAL_ORIGIN } from '@/lib/announcementShare'
import { isPreviewDeployment } from '@/lib/deployEnv'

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

// 共有する日付として今日から選べる日数(リンクの有効期限の上限に合わせる。サーバーでも確認する)
export const SHARE_SELECTABLE_DAYS = 120

// 日本時間(JST)の今日('YYYY-MM-DD')。端末のタイムゾーンや UTC への変換で日付がずれないよう、時刻に9時間を足して UTC の年月日として読む
export function jstToday(now = Date.now()) {
  return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10)
}

// 共有の発行画面の期間ボタン(カレンダーの下の「今週」「来週」「来月」)
export const SHARE_PRESETS = [
  { key: 'thisWeek', label: '今週' },
  { key: 'nextWeek', label: '来週' },
  { key: 'nextMonth', label: '来月' },
]

// 期間ボタンで選ぶ日付(today は JST の今日)。今日より前の日・選べる最後の日より後は含めない(発行の対象にしない)。
// 今週 = 今日を含む日曜〜土曜のうち今日以降 / 来週 = 翌週の日曜〜土曜 / 来月 = 翌月の1日〜末日(月の日数・年またぎ・うるう年は resolvePeriod の月の計算)
export function presetDates(key, today, lastSelectable) {
  const { start, end } = resolvePeriod(key, today)
  const out = []
  for (let d = start; d <= end; d = addDays(d, 1)) if (d >= today && (!lastSelectable || d <= lastSelectable)) out.push(d)
  return out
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

// 共有リンクのURLの origin。本番(と本番の別名・アプリ内ブラウザ)では常に本番の正規のURL。
// Preview・手元の開発環境では、その環境で開けるよう表示中の origin(Preview はチームの開発・テスト専用の確認だけに使う)
export function shareOrigin() {
  if (typeof window === 'undefined') return CANONICAL_ORIGIN
  const host = window.location.hostname
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || isPreviewDeployment()) return window.location.origin
  return CANONICAL_ORIGIN
}

export function shareUrl(token, origin = shareOrigin()) {
  return `${origin}/s#${token}`
}

// --- 日付を個別に選ぶ共有(Migration 047 の create_schedule_share_dates) ---
// 回答の種類は日ごとに自動で決める: 予定のない日 = 参加可能時間、予定のある日 = 選んだ予定の出欠。
// 1日に複数の予定がある場合は、予定ごとに含める/含めないを選べる(含めない予定は、リンクから見えず回答もできない。サーバーでも拒否する)
export const MAX_SHARE_EVENTS = 100

// dates: 選んだ日付(順不同)、events: 予定(練習・公式戦・大会)、excluded: 含めない予定の ID の Set
// 戻り値: 日付の順に { date, type: 'availability' | 'attendance', events: その日のすべての予定, chosen: 含める予定 }
export function planShareDays(dates, events, excluded = new Set()) {
  return [...new Set(dates)].sort().map((date) => {
    const all = events.filter((e) => e.game_date === date)
    return { date, type: all.length ? 'attendance' : 'availability', events: all, chosen: all.filter((e) => !excluded.has(e.id)) }
  })
}

// サーバーへ送る値
export function datesShareRequest(days) {
  return {
    dates: days.map((d) => d.date),
    availabilityDates: days.filter((d) => d.type === 'availability').map((d) => d.date),
    eventIds: days.flatMap((d) => (d.type === 'attendance' ? d.chosen.map((e) => e.id) : [])),
  }
}

export function shareKindsOf(days) {
  const kinds = []
  if (days.some((d) => d.type === 'attendance')) kinds.push('attendance')
  if (days.some((d) => d.type === 'availability')) kinds.push('availability')
  return kinds
}

// 発行できる設定か(できない場合は理由)。サーバー(create_schedule_share_dates)と同じ規則
export function validateDatesShare({ days, deadline }, today) {
  if (!days.length) return '共有する日付を選んでください'
  if (days.length > MAX_SPAN_DAYS) return `共有できる日付は${MAX_SPAN_DAYS}日までです`
  const start = days[0].date
  const end = days.at(-1).date
  const base = validateShare({ start, end, kinds: ['availability'], deadline }, today)
  if (base) return base.replace('共有できる期間は', '最初の日から最後の日までは')
  const empty = days.find((d) => d.type === 'attendance' && d.chosen.length === 0)
  if (empty) return `${dateWithDay(empty.date)}は予定がある日のため、共有する予定を1つ以上選んでください(または日付の選択を解除してください)`
  if (days.reduce((n, d) => n + d.chosen.length, 0) > MAX_SHARE_EVENTS) return `共有できる予定は${MAX_SHARE_EVENTS}件までです`
  return null
}

// 日付の一覧の表示(連続する日は「〜」でまとめる): 12/6(日)・12/13(日) / 12/1(火)〜12/3(木)
export function formatDateList(dates) {
  const sorted = [...new Set(dates)].sort()
  const runs = []
  for (const d of sorted) {
    const last = runs.at(-1)
    if (last && addDays(last.end, 1) === d) last.end = d
    else runs.push({ start: d, end: d })
  }
  return runs
    .map((r) => (r.start === r.end ? dateWithDay(r.start) : daysBetween(r.start, r.end) === 1 ? `${dateWithDay(r.start)}・${dateWithDay(r.end)}` : `${dateWithDay(r.start)}〜${dateWithDay(r.end)}`))
    .join('・')
}

// 発行済みのリンクの一覧に表示する対象日(selectedDates = 047 で発行したリンクの選んだ日付。null = 047 の適用前のリンク)
//   047 の適用前のリンク: 開始日〜終了日(従来どおり) / 1日: 12/13 / 連続する日: 12/13〜12/15 / 連続しない日: 12/13・12/20・12/27
//   日付のまとまりが多い(4つ以上)ときは、最初の日と残りの日数: 12/13ほか8日間
export const ISSUED_DATES_MAX_RUNS = 3
export function formatIssuedDates({ selectedDates, startDate, endDate }) {
  if (!Array.isArray(selectedDates) || selectedDates.length === 0) return `${shortDate(startDate)}〜${shortDate(endDate)}`
  const sorted = [...new Set(selectedDates)].sort()
  const runs = []
  for (const d of sorted) {
    const last = runs.at(-1)
    if (last && addDays(last.end, 1) === d) last.end = d
    else runs.push({ start: d, end: d })
  }
  if (runs.length > ISSUED_DATES_MAX_RUNS) return `${shortDate(sorted[0])}ほか${sorted.length - 1}日間`
  return runs.map((r) => (r.start === r.end ? shortDate(r.start) : `${shortDate(r.start)}〜${shortDate(r.end)}`)).join('・')
}

function eventLine(e) {
  return e.kind === 'tournament' ? `大会${e.name ? ` ${e.name}` : ''}` : e.kind === 'official' ? `公式戦${e.opponent_name ? ` vs ${e.opponent_name}` : ''}` : '練習'
}

// 共有メッセージ(自動作成。編集はしない): チーム名・対象日・参加可能時間/出欠の依頼・回答期限・リンク
export function buildDatesShareMessage({ teamName, days, deadline, url }) {
  const avail = days.filter((d) => d.type === 'availability').map((d) => d.date)
  const chosen = days.flatMap((d) => (d.type === 'attendance' ? d.chosen : []))
  const lines = [`【${teamName}｜スケジュール確認】`, '']
  if (avail.length) {
    lines.push('■ 参加できる時間帯の入力', formatDateList(avail), '')
  }
  if (chosen.length) {
    lines.push('■ 出欠の回答')
    for (const e of chosen) {
      lines.push(`${dateWithDay(e.game_date)}${e.start_time ? formatEventTime(e) : ` ${formatEventTime(e)}`} ${eventLine(e)}`)
      if (e.location) lines.push(e.location)
    }
    lines.push('')
  }
  if (deadline) lines.push(`回答期限:${dateWithDay(deadline)}`, '')
  const notOnlyPractice = chosen.some((e) => e.kind === 'official' || e.kind === 'tournament')
  const attendanceAsk = notOnlyPractice ? '出欠の回答' : '練習の出欠の回答'
  if (avail.length && chosen.length) lines.push(`参加できる時間帯の入力と、${attendanceAsk}をお願いします。`)
  else if (avail.length) lines.push('参加できる時間帯の入力をお願いします。')
  else lines.push(`${attendanceAsk}をお願いします。`)
  lines.push('', url)
  return lines.join('\n')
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

// --- 回答画面の表示形式(TYPE。Migration 048 の schedule_shares.display_type) ---
//   block    … ブロック形式(既定): 参加可能時間を聞く日を、日数・連続性にかかわらず日付ごとのブロックで表示する
//   calendar … カレンダー形式: 参加可能時間を聞く日を含む週を、日数・連続性にかかわらずカレンダー(週間グリッド)で表示する
//               (選んでいない日は薄く表示し、入力できない。月をまたぐ場合も週ごとに切り替える)
//   null     … 048 の適用前に発行したリンク・表示形式のないリンク: 従来どおりカレンダー形式
// 表示形式は表示だけに使い、共有範囲・閲覧・回答の可否(入力できる日)は変えない。出欠(予定)はどちらの形式でも予定別のブロック
export const DISPLAY_TYPES = [
  { key: 'block', label: 'ブロック形式', hint: '短期間や単発の予定におすすめ' },
  { key: 'calendar', label: 'カレンダー形式', hint: '長期間のスケジュール調整におすすめ' },
]
export const DEFAULT_DISPLAY_TYPE = 'block'

// 表示の形式ごとの並び: { calendarWeeks: カレンダーで表示する週(日曜日), blockDates: ブロックで表示する日 }
export function availabilityLayout(dates, displayType) {
  const sorted = [...new Set(dates)].sort()
  if (displayType === 'block') return { calendarWeeks: [], blockDates: sorted }
  return { calendarWeeks: [...new Set(sorted.map(weekStartOf))], blockDates: [] }
}

// 期間(開始日〜終了日)のすべての日(047 の前に発行したリンクの、参加可能時間を入力できる日)
export function datesInRange(start, end) {
  const out = []
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d)
  return out
}

// スケジュール調整のデータ取得・保存。
// backendの種類:
//   'supabase' … 本番と同じDB(migration 036適用済み)
//   'demo'     … ダミーデータ・この端末だけに保存。Preview・開発環境で、スケジュールのテーブル(migration 036)自体が無いときと、
//                URLに ?scheduleDemo=1 を付けて明示的に選んだときだけ使う
//   'missing'  … 必要なテーブル・列が無い(036が未適用のProduction、040が未適用の環境)。ダミーデータには切り替えず、準備中と表示する。
//                040 のテーブルが見つからない場合は、Previewでもデモに切り替えない(本番DBが正常なのに、古い判定や一時的な
//                スキーマの不一致で黙ってデモになり、端末だけに保存されるのを防ぐ。理由は scheduleBackendReason() で表示する)
//   'error'    … 通信エラー等で判定できない(再試行できる)
//   'share'    … スケジュール共有リンク(/s#トークン)。ログインせず、共有用の関数で選んだメンバー1人分だけを読み書きする
// Productionでは、エラーやmigration未適用でも絶対にデモモードへ切り替えない(実データとダミーの混同を防ぐ)。
import { supabase } from '@/supabaseClient'
import { shareClient } from '@/lib/shareClient'
import { officialAsEvent, sessionAsEvent, tournamentAsEvent } from '@/lib/practiceSessions'
import { FULL_MASK, UNDECIDED, addDays, asMask, normalizeNote, noteAllowed, scheduleKey, todayStr, weekStartOf } from '@/lib/schedule'

const DEMO_FORCE_KEY = 'scheduleDemoForced'
const PRODUCTION_HOSTS = ['basketball-stats-mu.vercel.app']
let backendPromise = null
let backendReason = '' // デモ・準備中になった理由(表示用。テーブル名だけで、エラーの詳細は含めない)

export function scheduleBackendReason() {
  return backendReason
}

// デモモードを使ってよい環境か(Preview・ローカル開発のみ)
export function demoAllowed() {
  const env = import.meta.env.VITE_DEPLOY_ENV
  // ローカル開発時だけ、本番相当(デモなし)の動作を確認するための切り替え
  if (import.meta.env.DEV && typeof localStorage !== 'undefined' && localStorage.getItem('scheduleDemoOff') === '1') return false
  if (env === 'production') return false
  if (typeof window !== 'undefined' && PRODUCTION_HOSTS.includes(window.location.hostname)) return false
  if (import.meta.env.DEV || env === 'preview' || env === 'development') return true
  // ビルド環境が分からない場合は、Vercelの本番以外のデプロイURL(ハッシュ付き・ブランチ別)だけ許可する
  const host = typeof window !== 'undefined' ? window.location.hostname : ''
  return /^basketball-stats-(?!git-main-)[a-z0-9-]+-sakumaryoga-rgbs-projects\.vercel\.app$/.test(host)
}

function demoForced() {
  if (!demoAllowed()) return false
  try {
    if (new URLSearchParams(window.location.search).get('scheduleDemo') === '1') sessionStorage.setItem(DEMO_FORCE_KEY, '1')
    return sessionStorage.getItem(DEMO_FORCE_KEY) === '1'
  } catch {
    return false
  }
}

function isMissingRelation(error) {
  if (!error) return false
  return ['PGRST205', '42P01', 'PGRST204', '42703'].includes(error.code) || /does not exist|schema cache/i.test(error.message ?? '')
}

export function detectScheduleBackend({ retry = false } = {}) {
  if (!backendPromise || retry) {
    backendPromise = (async () => {
      backendReason = ''
      if (demoForced()) {
        backendReason = 'URLの指定(?scheduleDemo=1)でデモ表示を選んでいます'
        return 'demo'
      }
      try {
        // 参加可能日時(036)・予定の時刻(036)・練習(親)と練習・公式戦の出欠(040)
        const checks = [
          ['player_availability', supabase.from('player_availability').select('player_id').limit(1)],
          ['games.start_time', supabase.from('games').select('start_time').limit(1)],
          ['practice_sessions', supabase.from('practice_sessions').select('id').limit(1)],
          ['event_attendance', supabase.from('event_attendance').select('event_id').limit(1)],
        ]
        const results = await Promise.all(checks.map(([, q]) => q))
        const missing = checks.filter((_, i) => isMissingRelation(results[i].error)).map(([name]) => name)
        // スケジュールのテーブル自体が無い(036未適用): Preview・開発環境だけデモで確認できる
        if (missing.includes('player_availability')) {
          backendReason = `データベースに ${missing.join('・')} がありません`
          return demoAllowed() ? 'demo' : 'missing'
        }
        // 040 などのテーブル・列が見つからない: デモには切り替えず、準備中と表示する
        if (missing.length > 0) {
          backendReason = `データベースに ${missing.join('・')} が見つかりません`
          return 'missing'
        }
        if (results.some((r) => r.error)) return 'error'
        return 'supabase'
      } catch {
        return 'error'
      }
    })()
    // 一時的なエラーは次に呼ばれたときに判定し直す
    backendPromise.then((b) => {
      if (b === 'error') backendPromise = null
    })
  }
  return backendPromise
}

export function isScheduleReady(backend) {
  return backend === 'supabase' || backend === 'demo' || backend === 'share'
}

// --- スケジュール共有リンク ---
// トークンは画面のメモリ上にだけ持つ(URLの # 以降から読み、サーバーへは関数の引数(POSTの本文)としてだけ送る)
let shareToken = null
let shareUndecided = null // 共有リンクのサーバーが未定を保存できるか(get_shared_schedule の結果。null = まだ確認できていない)

export function setShareToken(token) {
  shareToken = token
}

// 共有の内容(p_player_id を指定すると、その1人の回答を含む)。同じ引数で同時に呼ばれた場合は1回の通信にまとめる
// (参加可能時間と出欠の取り直しが同時に走るため)
const sharedInFlight = new Map()
export function fetchSharedSchedule(playerId = null) {
  const key = playerId ?? ''
  if (!sharedInFlight.has(key)) {
    const p = (async () => {
      const { data, error } = await shareClient().rpc('get_shared_schedule', { p_token: shareToken, p_player_id: playerId })
      if (error) throw error
      // Migration 048 の適用後のサーバーは undecided_supported を返す(未定を保存できる)
      if (data?.status === 'ok') shareUndecided = data.share?.undecided_supported === true
      return data
    })().finally(() => sharedInFlight.delete(key))
    sharedInFlight.set(key, p)
  }
  return sharedInFlight.get(key)
}

// 共有用の関数の結果(status)をエラーに変える。上限超過(rate_limited)だけは一時的なもの(54000: 入力を残して後で送り直す)、
// それ以外(無効化・期限切れ・範囲外など)は送り直しても通らないもの(42501: 未送信の変更を破棄してDBの値に戻す)
function shareStatusError(status) {
  return Object.assign(new Error(`share_${status ?? 'invalid'}`), { code: status === 'rate_limited' ? '54000' : '42501', shareStatus: status })
}

async function callShareSave(fn, args) {
  const { data, error } = await shareClient().rpc(fn, { p_token: shareToken, ...args })
  if (error) throw error
  if (data?.status !== 'ok') throw shareStatusError(data?.status)
  return data
}

async function sharedMember(playerId) {
  const data = await fetchSharedSchedule(playerId)
  // リンクが無効になった(期限切れ・無効化など)場合は、権限のエラーとして扱う
  if (data?.status !== 'ok') throw shareStatusError(data?.status)
  return data.member ?? { availability: [], attendance: [] }
}

// --- デモ用の端末内ストア ---

const demoKey = (teamId) => `scheduleDemo:v1:${teamId}`

function loadDemo(teamId) {
  try {
    const v = JSON.parse(localStorage.getItem(demoKey(teamId)) || 'null')
    if (v && typeof v === 'object') return { availability: {}, attendance: {}, events: {}, ...v }
  } catch {
    // 読めない場合は初期状態から
  }
  return { availability: {}, attendance: {}, events: {} }
}

function saveDemo(teamId, data) {
  try {
    localStorage.setItem(demoKey(teamId), JSON.stringify(data))
  } catch {
    // 保存できない環境では、画面を開いている間だけ反映される
  }
}

// 同じ選手・日付なら毎回同じダミー値になるよう、文字列から疑似乱数を作る
function hash(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 4294967296
}

function rangeMask(from, to) {
  let m = 0
  for (let h = from; h < to; h++) m |= 1 << h
  return m
}

function seededMask(playerId, date) {
  const r = hash(`${playerId}|${date}`)
  const weekday = new Date(`${date}T00:00:00`).getDay()
  const weekend = weekday === 0 || weekday === 6
  if (r < 0.35) return null
  if (r < 0.47) return 0
  if (r < (weekend ? 0.57 : 0.52)) return FULL_MASK
  const r2 = hash(`${date}|${playerId}`)
  if (weekend) return r2 < 0.5 ? rangeMask(9, 13) : rangeMask(13, 18)
  return r2 < 0.6 ? rangeMask(18, 22) : r2 < 0.85 ? rangeMask(17, 21) : rangeMask(7, 9)
}

function demoEvents(teamId) {
  const week = weekStartOf(todayStr())
  // 練習(親)のダミー
  const base = [
    { id: 'demo-1', kind: 'practice', game_type: 'practice', opponent_name: null, game_date: addDays(week, 3), start_time: '19:00', end_time: '21:00', location: '区民体育館' },
    { id: 'demo-2', kind: 'practice', game_type: 'practice', opponent_name: null, game_date: addDays(week, 6), start_time: '09:00', end_time: '11:00', location: '第二小学校 体育館' },
    { id: 'demo-3', kind: 'practice', game_type: 'practice', opponent_name: null, game_date: addDays(week, 9), start_time: '18:00', end_time: '20:30', location: '総合体育館 サブアリーナ' },
    { id: 'demo-4', kind: 'practice', game_type: 'practice', opponent_name: null, game_date: addDays(week, 12), start_time: null, end_time: null, location: null },
  ]
  const overrides = loadDemo(teamId).events
  return base.map((e) => ({ ...e, team_id: teamId, demo: true, status: 'scheduled', ...(overrides[e.id] ?? {}) }))
}

// デモの予定のダミーの回答(同じ予定・選手なら毎回同じ)
function demoSeedRow(event, playerId) {
  if (!event.demo) return null
  const r = hash(`${event.id}|${playerId}`)
  return r < 0.35 ? null : { response: r < 0.7 ? 'yes' : r < 0.85 ? 'maybe' : 'no', schedule_key: scheduleKey(event) }
}

// --- 参加可能日時 ---

// 未定(Migration 048 の player_availability.undecided)を保存できるか。
//   true = 048 の適用後 / false = 048 の適用前と確認できた(列がない)。
//   048 の適用前のDB(本番の適用前・Preview)では、未定を保存しない(従来どおり: 未定は未回答として送り、もともと未回答の日は何も送らない)。
//   通信の障害・権限のエラーなどで確認できないときは false にせず、エラーを投げる(Promise を reject する)。
//   呼び出し側は、未定を未回答に変えたり保存を省いたりせず、入力を残して失敗として扱う(再試行できる)。
//   未適用と判定した結果は5分だけ使い回す(アプリを開いたまま 048 が適用された場合も、開き直さずに未定を保存できるように)。
//   確認できなかった結果は使い回さない(次の呼び出しで確かめ直す)
let undecidedProbe = null
let undecidedProbeAt = 0
export async function undecidedAvailable(backend) {
  if (backend === 'demo') return true
  if (backend === 'share') {
    // 共有リンクは get_shared_schedule の結果で判定する。まだ確認できていなければ取得して確かめる(失敗はそのままエラー)
    if (shareUndecided === null) {
      const data = await fetchSharedSchedule()
      if (data?.status !== 'ok') throw shareStatusError(data?.status)
    }
    if (shareUndecided === null) throw Object.assign(new Error('share_undecided_unknown'), { code: '54000' })
    return shareUndecided
  }
  if (backend !== 'supabase') return false
  if (undecidedProbe && undecidedProbe.result === false && Date.now() - undecidedProbeAt > PROBE_FALSE_TTL_MS) undecidedProbe = null
  if (!undecidedProbe) {
    undecidedProbeAt = Date.now()
    const probe = supabase
      .from('player_availability')
      .select('undecided')
      .limit(1)
      .then(({ error }) => {
        if (!error) return (probe.result = true)
        if (isMissingRelation(error)) return (probe.result = false) // 列がない = 048 の適用前
        throw error // 通信の障害・権限のエラーなど: 未適用とは扱わない
      })
      .catch((err) => {
        if (undecidedProbe === probe) undecidedProbe = null // 確認できなかった結果は使い回さず、次に呼ばれたときに確かめ直す
        throw err
      })
    undecidedProbe = probe
  }
  return undecidedProbe
}


// 戻り値: [{ player_id, date, hour_mask }]
export async function fetchAvailability(backend, teamId, from, to, rosterIds) {
  if (backend === 'share') {
    // 共有リンクでは選んだメンバー1人分だけ
    if (rosterIds.length !== 1) return []
    const member = await sharedMember(rosterIds[0])
    // 未定の日(048 の適用後だけ返る undecided_dates)は UNDECIDED として返す
    const rows = [...member.availability, ...(member.undecided_dates ?? []).map((date) => ({ date, hour_mask: UNDECIDED }))]
    return rows.filter((r) => r.date >= from && r.date <= to).map((r) => ({ player_id: rosterIds[0], ...r }))
  }
  if (backend === 'demo') {
    const stored = loadDemo(teamId).availability
    const rows = []
    for (const playerId of rosterIds) {
      for (let date = from; date <= to; date = addDays(date, 1)) {
        const key = `${playerId}|${date}`
        const mask = key in stored ? stored[key] : seededMask(playerId, date)
        if (mask != null) rows.push({ player_id: playerId, date, hour_mask: mask })
      }
    }
    return rows
  }
  // 048 の適用後は未定の行も取得する(hour_mask = null・undecided = true → UNDECIDED)
  const withUndecided = await undecidedAvailable(backend)
  const rows = await fetchAllPages((rangeFrom, rangeTo) => {
    const q = supabase
      .from('player_availability')
      .select(withUndecided ? 'player_id, date, hour_mask, undecided' : 'player_id, date, hour_mask')
      .eq('team_id', teamId)
      .gte('date', from)
      .lte('date', to)
    return (withUndecided ? q.or('hour_mask.not.is.null,undecided.is.true') : q.not('hour_mask', 'is', null))
      .order('date')
      .order('player_id')
      .range(rangeFrom, rangeTo)
  })
  return rows.map(({ undecided, ...r }) => (undecided && r.hour_mask == null ? { ...r, hour_mask: UNDECIDED } : r))
}

// Supabase(PostgREST)は1回の取得件数に上限(既定1000行)があるため、上限に達したら続きを取得する。
// 選手が多いチームの月間カレンダーでも、一部の選手の分が欠けて人数が少なく表示されないようにする
const PAGE_SIZE = 1000
async function fetchAllPages(makeQuery) {
  const rows = []
  for (let page = 0; page < 100; page++) {
    const { data, error } = await makeQuery(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE_SIZE) break
  }
  return rows
}

// changes: [{ player_id, date, hour_mask(null=未入力 / UNDECIDED=未定), base(変更前の保存済みの値。省略可) }]。変更した日の分だけを1回で保存する。
//   048 の適用後: 未定は hour_mask = null・undecided = true、それ以外は undecided = false(未定から時間帯・未回答への変更で未定を外す)
//   048 の適用前: 未定は未回答(null)として送る。もともと未回答の日の未定は何も送らない(保存する値を作らない)
export async function saveAvailability(backend, teamId, input) {
  const withUndecided = await undecidedAvailable(backend)
  const changes = input
    .filter((c) => withUndecided || c.hour_mask !== UNDECIDED || (c.base != null && c.base !== UNDECIDED))
    .map(({ player_id, date, hour_mask }) =>
      withUndecided ? { player_id, date, hour_mask: asMask(hour_mask), undecided: hour_mask === UNDECIDED } : { player_id, date, hour_mask: asMask(hour_mask) }
    )
  if (changes.length === 0) return
  if (backend === 'share') {
    // 共有リンクは選手ごとに保存する(1回62日分まで)
    const byPlayer = new Map()
    for (const { player_id, ...c } of changes) {
      if (!byPlayer.has(player_id)) byPlayer.set(player_id, [])
      byPlayer.get(player_id).push(c)
    }
    for (const [playerId, list] of byPlayer) {
      for (let i = 0; i < list.length; i += 62) {
        await callShareSave('save_shared_availability', { p_player_id: playerId, p_changes: list.slice(i, i + 62) })
      }
    }
    return
  }
  if (backend === 'demo') {
    const data = loadDemo(teamId)
    for (const c of changes) data.availability[`${c.player_id}|${c.date}`] = c.undecided ? UNDECIDED : c.hour_mask
    saveDemo(teamId, data)
    return
  }
  const { error } = await supabase
    .from('player_availability')
    .upsert(changes.map((c) => ({ team_id: teamId, ...c })), { onConflict: 'player_id,date' })
  if (error) throw error
}

// --- 練習予定(スクリメージ・シューティング) ---

// migration 041(大会の開始・終了時刻・大会単位の出欠)が適用されているか。未適用のDB(本番の適用前など)では、
// 大会の時刻の入力・大会の出欠を出さない(列のない大会に時刻を送らない・回答できない出欠を作らない)
// 未適用と判定した結果は5分だけ使い回す(アプリを開いたままDBに 041 が適用された場合も、開き直さずに大会が表示されるように)
let tournamentProbe = null
let tournamentProbeAt = 0
const PROBE_FALSE_TTL_MS = 5 * 60 * 1000
export function tournamentScheduleAvailable() {
  if (tournamentProbe && tournamentProbe.result === false && Date.now() - tournamentProbeAt > PROBE_FALSE_TTL_MS) tournamentProbe = null
  if (!tournamentProbe) {
    tournamentProbeAt = Date.now()
    const probe = supabase
      .from('tournaments')
      .select('start_time')
      .limit(1)
      .then(({ error }) => {
        if (!error) return (probe.result = true)
        if (!isMissingRelation(error)) tournamentProbe = null // 通信エラー等は、次に呼ばれたときに確かめ直す
        return (probe.result = false)
      })
    tournamentProbe = probe
  }
  return tournamentProbe
}

// 予定 = 練習(親。migration 040 の practice_sessions)と公式戦(games の official)、041 の適用後は大会自体(tournaments)も。
// これまでの予定と同じ形({ id, game_type, game_date, start_time, end_time, location })に kind('practice' | 'official')を加えて返す。
// 2種類を同時に取得する(予定ごとに通信しない)。デモモードでは本番のデータを読まず、ダミーの練習だけを表示する
export async function fetchPracticeEvents(backend, teamId, from, to) {
  if (backend === 'demo') {
    return demoEvents(teamId).filter((e) => e.game_date >= from && e.game_date <= to)
  }
  const withTournaments = await tournamentScheduleAvailable()
  const [sessions, officials, tournaments] = await Promise.all([
    supabase.from('practice_sessions').select('id, team_id, session_date, start_time, end_time, location').eq('team_id', teamId).gte('session_date', from).lte('session_date', to),
    supabase.from('games').select('id, team_id, game_type, opponent_name, game_date, start_time, end_time, location, status').eq('team_id', teamId).eq('game_type', 'official').gte('game_date', from).lte('game_date', to),
    withTournaments
      ? supabase.from('tournaments').select('id, team_id, name, game_date, start_time, end_time, location').eq('team_id', teamId).gte('game_date', from).lte('game_date', to)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (sessions.error) throw sessions.error
  if (officials.error) throw officials.error
  if (tournaments.error) throw tournaments.error
  return [...(sessions.data ?? []).map(sessionAsEvent), ...(officials.data ?? []).map(officialAsEvent), ...(tournaments.data ?? []).map(tournamentAsEvent)]
}

// 開催日・時刻・場所の変更(練習は practice_sessions、公式戦は games)。デモモードでは本番の試合データを書き換えず、この端末にだけ保存する。
// event: 予定({ id, kind })または予定のID(練習として扱う)
export async function updatePracticeEvent(backend, teamId, event, patch) {
  const eventId = typeof event === 'string' ? event : event.id
  const kind = typeof event === 'string' ? 'practice' : (event.kind ?? 'practice')
  if (backend === 'demo') {
    const data = loadDemo(teamId)
    data.events[eventId] = { ...(data.events[eventId] ?? {}), ...patch }
    saveDemo(teamId, data)
    return
  }
  if (kind === 'tournament') {
    // 大会自体の日程・時刻・場所(大会に属する試合の開催日は変えない。大会の画面での編集と同じ)
    const row = {}
    for (const k of ['game_date', 'start_time', 'end_time', 'location']) if (k in patch) row[k] = patch[k]
    const { error } = await supabase.from('tournaments').update(row).eq('id', eventId).eq('team_id', teamId)
    if (error) throw error
    return
  }
  if (kind === 'official') {
    const row = {}
    for (const k of ['game_date', 'start_time', 'end_time', 'location']) if (k in patch) row[k] = patch[k]
    const { error } = await supabase.from('games').update(row).eq('id', eventId).eq('team_id', teamId).eq('game_type', 'official')
    if (error) throw error
    return
  }
  // 練習(親)の開催日・時刻・場所を変える(開催日を変えると、その練習のスクリメージ・シューティングの開催日もDBで合わせる)
  const row = {}
  if ('game_date' in patch) row.session_date = patch.game_date
  if ('start_time' in patch) row.start_time = patch.start_time
  if ('end_time' in patch) row.end_time = patch.end_time
  if ('location' in patch) row.location = patch.location
  const { error } = await supabase.from('practice_sessions').update(row).eq('id', eventId).eq('team_id', teamId)
  if (error) throw error
}

// --- 出欠 ---

// migration 043(出欠のメモ。event_attendance.note)が適用されているか。未適用のDB(本番の適用前など)では、メモの列を読まず、
// メモの欄も出さない(既存の出欠の取得・保存はそのまま動く)。通信エラー等で分からない場合は、次に呼ばれたときに確かめ直す
let notesProbe = null
let notesProbeAt = 0
export function attendanceNotesAvailable(backend) {
  if (backend === 'demo') return Promise.resolve(true)
  if (backend !== 'supabase') return Promise.resolve(false)
  if (notesProbe && notesProbe.result === false && Date.now() - notesProbeAt > PROBE_FALSE_TTL_MS) notesProbe = null
  if (!notesProbe) {
    notesProbeAt = Date.now()
    const probe = supabase
      .from('event_attendance')
      .select('note')
      .limit(1)
      .then(({ error }) => {
        if (!error) return (probe.result = true)
        if (!isMissingRelation(error)) notesProbe = null
        return (probe.result = false)
      })
    notesProbe = probe
  }
  return notesProbe
}

// 戻り値: [{ game_id, player_id, response, schedule_key, note }](043 の適用前・共有リンクの旧版では note なし)。
// 回答がなくメモだけがある行も返す(response = null)
export async function fetchAttendance(backend, teamId, events, rosterIds) {
  const ids = events.map((e) => e.id)
  if (ids.length === 0) return []
  if (backend === 'share') {
    if (rosterIds.length !== 1) return []
    const member = await sharedMember(rosterIds[0])
    return member.attendance.filter((r) => ids.includes(r.game_id)).map((r) => ({ player_id: rosterIds[0], ...r }))
  }
  if (backend === 'demo') {
    const stored = loadDemo(teamId).attendance
    const rows = []
    for (const e of events) {
      for (const playerId of rosterIds) {
        const key = `${e.id}|${playerId}`
        const row = key in stored ? stored[key] : demoSeedRow(e, playerId)
        if (row?.response || row?.note) rows.push({ game_id: e.id, player_id: playerId, ...row })
      }
    }
    return rows
  }
  // 練習・公式戦・大会の出欠(migration 040 の event_attendance)。予定のIDは練習(親)・公式戦・大会のID。これまでと同じく game_id として返す。
  // 043 の適用後はメモも読む(メモだけの行を含む)
  const withNotes = await attendanceNotesAvailable(backend)
  return fetchAllPages((rangeFrom, rangeTo) => {
    let q = supabase
      .from('event_attendance')
      .select(withNotes ? 'game_id:event_id, kind:event_kind, player_id, response, schedule_key, note' : 'game_id:event_id, kind:event_kind, player_id, response, schedule_key')
      .eq('team_id', teamId)
      .in('event_id', ids)
    q = withNotes ? q.or('response.not.is.null,note.not.is.null') : q.not('response', 'is', null)
    return q
      .order('event_id')
      .order('player_id')
      .range(rangeFrom, rangeTo)
  })
}

export async function saveAttendance(backend, teamId, event, playerId, response) {
  if (backend === 'share') {
    // 保存する schedule_key はサーバーが予定の行から作る
    // 画面で見ていた予定の schedule_key を送り、サーバーで現在の予定と照合する(予定が変更されていれば stale で拒否される)
    await callShareSave('save_shared_attendance', { p_game_id: event.id, p_player_id: playerId, p_response: response, p_schedule_key: scheduleKey(event) })
    return
  }
  const row = { response, schedule_key: response ? scheduleKey(event) : null }
  if (backend === 'demo') {
    const data = loadDemo(teamId)
    const key = `${event.id}|${playerId}`
    // 回答だけを変える(登録済みのメモは残す)
    data.attendance[key] = { ...((key in data.attendance ? data.attendance[key] : demoSeedRow(event, playerId)) ?? {}), ...row }
    saveDemo(teamId, data)
    return
  }
  // 回答と schedule_key だけを送る(note は送らない = 登録済みのメモは変わらない)
  const { error } = await supabase
    .from('event_attendance')
    .upsert({ team_id: teamId, event_kind: event.kind ?? 'practice', event_id: event.id, player_id: playerId, ...row }, { onConflict: 'event_kind,event_id,player_id' })
  // DBは最新の予定と schedule_key を照合し、予定が変わっていれば schedule_stale、保存期間を過ぎた予定なら schedule_expired で拒否する(共有リンクと同じ扱い)
  if (error?.message === 'schedule_stale') throw Object.assign(new Error('share_stale'), { shareStatus: 'stale' })
  if (error?.message === 'schedule_expired') throw Object.assign(new Error('share_out_of_scope'), { shareStatus: 'out_of_scope' })
  if (error) throw error
}

// メモだけの保存(練習・大会)。回答(response・schedule_key)は送らない = 回答は変わらない
// (日時・場所の変更で再確認待ちになっている回答も、再確認待ちのまま)。空白だけ・空は削除(null)
// メモを保存できるか(migration 043 の get_attendance_note_status。メモの保存の停止中は false)。
// 043 の適用前のDB(関数がない)・取得できない場合は false(新しいメモの入力欄を出さない。保存の拒否はDBのトリガーで行う)
export async function fetchAttendanceNoteStatus(backend) {
  if (backend === 'demo') return true
  if (backend !== 'supabase') return false
  const { data, error } = await supabase.rpc('get_attendance_note_status')
  if (error) {
    if (!['PGRST202', '42883'].includes(error.code)) console.error('メモの保存の状態を取得できませんでした', error)
    return false
  }
  return data?.saving_enabled === true
}

// メモの保存がDBで拒否された(メモの保存の停止中)か。アプリ: トリガーの attendance_note_disabled・列の権限のエラー、
// 共有リンク: save_shared_attendance_note の unavailable・実行権限のエラー
export function isNoteSavingStopped(error) {
  if (!error) return false
  return /attendance_note_disabled/.test(error.message ?? '') || error.code === '42501' || error.shareStatus === 'unavailable'
}

export async function saveAttendanceNote(backend, teamId, event, playerId, note) {
  if (!noteAllowed(event)) throw new Error('この予定にはメモを登録できません')
  const value = normalizeNote(note)
  if (backend === 'share') {
    await callShareSave('save_shared_attendance_note', { p_game_id: event.id, p_player_id: playerId, p_note: value })
    return
  }
  if (backend === 'demo') {
    const data = loadDemo(teamId)
    const key = `${event.id}|${playerId}`
    data.attendance[key] = { response: null, schedule_key: null, ...((key in data.attendance ? data.attendance[key] : demoSeedRow(event, playerId)) ?? {}), note: value }
    saveDemo(teamId, data)
    return
  }
  const { error } = await supabase
    .from('event_attendance')
    .upsert({ team_id: teamId, event_kind: event.kind, event_id: event.id, player_id: playerId, note: value }, { onConflict: 'event_kind,event_id,player_id' })
  if (error?.message === 'schedule_expired') throw Object.assign(new Error('share_out_of_scope'), { shareStatus: 'out_of_scope' })
  if (error) throw error
}

// --- 他端末の変更の反映 ---
// 参加可能日時・出欠のテーブルはRealtimeに登録しない(DELETEイベントがRLSで絞り込まれず、他チームへ
// 主キーが配信されうるため)。練習予定(games)の変更だけは既存のRealtimeで受け取り、参加可能日時・出欠は
// 画面を開いたとき・アプリに戻ったとき・保存したとき・SCHEDULE画面を開いている間の一定間隔で取り直す。
export function subscribeSchedule(backend, teamId, onChange) {
  if (backend !== 'supabase' || !teamId) return () => {}
  const channel = supabase
    .channel(`schedule-games-${teamId}-${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `team_id=eq.${teamId}` }, () => onChange('events'))
    .subscribe()
  return () => supabase.removeChannel(channel)
}

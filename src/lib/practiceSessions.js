// 練習(親)の取得・作成・変更・削除(migration 040 の practice_sessions)。
// 練習 = 1回の練習(開催日・場所・開始/終了時刻)。その中にスクリメージ(games.game_type='practice')と
// シューティング(game_type='shooting')を作る。公式戦は練習に含めない。
//
// migration 040 がまだ適用されていないDB(本番適用前のPreviewなど)では、既存のスクリメージ・シューティングを
// 同じ開催日ごとにまとめた「仮の練習」(id = 'date:YYYY-MM-DD')を表示する。仮の練習は読み取り専用で、
// 練習の作成・日付や場所の変更・削除はできない(スクリメージ・シューティングの作成はその日の日付で従来どおりできる)。
import { supabase } from '@/supabaseClient'

const VIRTUAL_PREFIX = 'date:'

export function isVirtualSession(id) {
  return typeof id === 'string' && id.startsWith(VIRTUAL_PREFIX)
}

function isMissingRelation(error) {
  if (!error) return false
  return ['PGRST205', '42P01', 'PGRST204', '42703'].includes(error.code) || /does not exist|schema cache/i.test(error.message ?? '')
}

// 040 が適用されているか(アプリを開いている間は結果を使い回す。通信エラーは次の呼び出しで確かめ直す)
let availablePromise = null
export function practiceSessionsAvailable() {
  if (!availablePromise) {
    availablePromise = supabase
      .from('practice_sessions')
      .select('id')
      .limit(1)
      .then(({ error }) => {
        if (error && !isMissingRelation(error)) {
          availablePromise = null
          throw error
        }
        return !error
      })
  }
  return availablePromise
}

// 練習の一覧(新しい順)。games はそのチームの全試合(useGames の結果)。
// 戻り値: [{ id, team_id, session_date, start_time, end_time, location, virtual, games: [スクリメージ・シューティング] }]
export async function fetchPracticeSessions(teamId, games) {
  const practiceGames = games.filter((g) => g.game_type === 'practice' || g.game_type === 'shooting')
  const available = await practiceSessionsAvailable()
  if (!available) return groupByDate(teamId, practiceGames)
  const { data, error } = await supabase
    .from('practice_sessions')
    .select('id, team_id, session_date, start_time, end_time, location, created_at')
    .eq('team_id', teamId)
    .order('session_date', { ascending: false })
    .order('created_at', { ascending: false })
  if (error) throw error
  const byId = new Map((data ?? []).map((s) => [s.id, { ...s, virtual: false, games: [] }]))
  const orphans = []
  for (const g of practiceGames) {
    const s = byId.get(g.practice_session_id)
    if (s) s.games.push(g)
    else orphans.push(g)
  }
  // 練習が未設定のもの(040の適用直後の取得の行き違いなど)は、同じ日の仮の練習として表示する(消えて見えないように)
  const sessions = [...byId.values(), ...groupByDate(teamId, orphans)]
  for (const s of sessions) s.games.sort(byMenuOrder)
  return sessions.sort((a, b) => b.session_date.localeCompare(a.session_date))
}

function byMenuOrder(a, b) {
  // スクリメージ → シューティング、それぞれ作成順
  if (a.game_type !== b.game_type) return a.game_type === 'practice' ? -1 : 1
  return (a.created_at ?? '').localeCompare(b.created_at ?? '')
}

function groupByDate(teamId, practiceGames) {
  const map = new Map()
  for (const g of practiceGames) {
    if (!map.has(g.game_date)) map.set(g.game_date, [])
    map.get(g.game_date).push(g)
  }
  return [...map.entries()].map(([date, list]) => {
    const locations = [...new Set(list.map((g) => g.location?.trim()).filter(Boolean))]
    const starts = list.map((g) => g.start_time).filter(Boolean).sort()
    const ends = list.map((g) => g.end_time).filter(Boolean).sort()
    return {
      id: `${VIRTUAL_PREFIX}${date}`,
      team_id: teamId,
      session_date: date,
      start_time: starts[0] ?? null,
      end_time: ends.at(-1) ?? null,
      location: locations.length === 1 ? locations[0] : null,
      virtual: true,
      games: [...list].sort(byMenuOrder),
    }
  })
}

// 練習の作成(開催日だけでもよい)
export async function createPracticeSession(teamId, { date, location, start, end }) {
  const { data, error } = await supabase
    .from('practice_sessions')
    .insert({ team_id: teamId, session_date: date, location: location?.trim() || null, start_time: start || null, end_time: end || null })
    .select('id, team_id, session_date, start_time, end_time, location, created_at')
    .single()
  if (error) throw error
  return data
}

// 開催日・場所・時刻の変更(開催日を変えると、その練習のスクリメージ・シューティングの開催日もDBで合わせる)
export async function updatePracticeSession(sessionId, patch) {
  const { error } = await supabase.from('practice_sessions').update(patch).eq('id', sessionId)
  if (error) throw error
}

// 練習の削除(その練習のスクリメージ・シューティングとその記録もDBで削除される)
export async function deletePracticeSession(sessionId) {
  const { error } = await supabase.from('practice_sessions').delete().eq('id', sessionId)
  if (error) throw error
}

// 練習の場所: 練習に場所があればそれ、なければスクリメージ・シューティングに入力されていた場所(複数あれば「・」でつなぐ)
export function sessionPlace(session) {
  if (session.location) return session.location
  const locations = [...new Set(session.games.map((g) => g.location?.trim()).filter(Boolean))]
  return locations.join('・')
}

// 練習の状態: 記録がある(実施済み)か、予定だけか。heldIds は useHeldSessions の結果
export function sessionHeld(session, heldIds) {
  return session.games.some((g) => heldIds.has(g.id))
}

// 予定日を過ぎたか(today: 端末の日付 'YYYY-MM-DD'。todayStr / useToday と同じ)。当日は過ぎていない
export function eventPast(date, today) {
  return !!date && !!today && date < today
}

// 練習・大会の「予定」の表示(PRACTICE・GAMES で共通の判定)。
//   予定日を過ぎた練習・大会は、スクリメージ・シューティング・試合の作成や記録の有無にかかわらず「予定」にしない。
//   当日・未来は従来どおり(練習 = 記録がまだない、大会 = 試合がまだない、または開始前の試合がある)。
//   出欠の回答(参加・未定・不参加)とは別の、予定自体の状態。DBの値は変えない(表示の判定だけ)
export function sessionPlanned(session, heldIds, today) {
  return !eventPast(session.session_date, today) && !sessionHeld(session, heldIds)
}

// 大会の予定日: 大会の日程と、その大会の試合の開催日のうち最も遅い日
export function tournamentLastDate(tournament, games = []) {
  return [tournament?.game_date, ...games.map((g) => g.game_date)].filter(Boolean).sort().at(-1) ?? null
}

// 大会の状態: 予定か。date: 予定日(大会全体なら tournamentLastDate、カレンダーではその日付)
export function tournamentPlanned(games, date, today) {
  return !eventPast(date, today) && (games.length === 0 || games.some((g) => g.status === 'scheduled'))
}

// 公式戦を「予定」の形にする(公式戦の出欠・SCHEDULE用。練習(親)には含めない)
export function officialAsEvent(game) {
  return {
    id: game.id,
    kind: 'official',
    team_id: game.team_id,
    game_type: 'official',
    opponent_name: game.opponent_name ?? null,
    game_date: game.game_date,
    start_time: game.start_time ?? null,
    end_time: game.end_time ?? null,
    location: game.location ?? null,
    status: game.status,
  }
}

// 大会自体の予定(migration 041 の大会の開始・終了時刻・大会単位の出欠)。大会に属する個別の公式戦(officialAsEvent)とは別の予定
export function tournamentAsEvent(tournament) {
  return {
    id: tournament.id,
    kind: 'tournament',
    team_id: tournament.team_id,
    game_type: 'tournament',
    name: tournament.name,
    opponent_name: null,
    game_date: tournament.game_date,
    start_time: tournament.start_time ?? null,
    end_time: tournament.end_time ?? null,
    location: tournament.location ?? null,
  }
}

// SCHEDULE・共有リンクで使う「予定」の形(これまでのスクリメージ・シューティングの予定と同じ項目名)
export function sessionAsEvent(session) {
  return {
    id: session.id,
    kind: 'practice',
    team_id: session.team_id,
    game_type: 'practice',
    opponent_name: null,
    game_date: session.session_date,
    start_time: session.start_time,
    end_time: session.end_time,
    location: session.location,
    session: true,
  }
}

// スクリメージ・シューティングの表示名(対戦相手・メモがあればそれ。同じ練習に複数あるときは番号を付ける)
export function menuTitle(game, index) {
  if (game.opponent_name) return game.game_type === 'practice' ? `vs ${game.opponent_name}` : game.opponent_name
  return game.game_type === 'shooting' ? `シューティング${index > 0 ? ` ${index + 1}` : ''}` : `スクリメージ${index > 0 ? ` ${index + 1}` : ''}`
}

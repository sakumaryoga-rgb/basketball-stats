import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/supabaseClient'

const REQUESTED_EVENT = 'pro:requested'
const isMissingFunction = (error) => ['PGRST202', '42883'].includes(error?.code) || /could not find the function|does not exist/i.test(error?.message ?? '')

// プロ版の開放リクエスト(migration 042)。リクエスト済みかはDBから取得する(再読み込み・別の端末でも同じ表示。TEAMタブと /pro で共通)。
// status: 'loading' | 'none'(未リクエスト) | 'requested' | 'unavailable'(042 が未適用) | 'error' | 'demo'(デモ表示中)
// request(): リクエストする。保存できたときだけ requested にする(失敗したら例外。完了扱いにしない)
// backend: スケジュールのデータ取得先(useScheduleBackend)。実際のDB('supabase')のときだけ取得・登録する。
//   デモ表示中('demo')は本番DBのリクエストを取得・登録しない(デモの操作で本番DBを変更しない)。判定中(null)も通信しない
export function useProRequest(teamId, backend) {
  const live = backend === 'supabase'
  const [state, setState] = useState({ teamId: null, status: 'loading', requestedAt: null })

  const load = useCallback(async () => {
    if (!teamId || !live) return
    const { data, error } = await supabase.rpc('get_pro_unlock_request', { p_team_id: teamId })
    if (error) {
      setState({ teamId, status: isMissingFunction(error) ? 'unavailable' : 'error', requestedAt: null })
      return
    }
    const row = Array.isArray(data) ? data[0] : data
    setState({ teamId, status: row?.requested_at ? 'requested' : 'none', requestedAt: row?.requested_at ?? null })
  }, [teamId, live])

  useEffect(() => {
    load()
    const onRequested = (e) => e.detail?.teamId === teamId && load()
    window.addEventListener(REQUESTED_EVENT, onRequested)
    return () => window.removeEventListener(REQUESTED_EVENT, onRequested)
  }, [teamId, load])

  async function request() {
    if (!live) throw new Error('デモ表示中のため、開放リクエストは送信しません')
    const { data, error } = await supabase.rpc('request_pro_unlock', { p_team_id: teamId })
    if (error) {
      if (isMissingFunction(error)) throw new Error('開放リクエストの受付は準備中です。時間をおいてもう一度お試しください')
      throw new Error('リクエストを送信できませんでした。通信状況を確認して、もう一度お試しください')
    }
    const row = Array.isArray(data) ? data[0] : data
    if (!row?.requested_at) throw new Error('リクエストを送信できませんでした。もう一度お試しください')
    setState({ teamId, status: 'requested', requestedAt: row.requested_at })
    window.dispatchEvent(new CustomEvent(REQUESTED_EVENT, { detail: { teamId } }))
    return row
  }

  const current =
    backend === 'demo'
      ? { status: 'demo', requestedAt: null }
      : backend && !live
        ? { status: 'unavailable', requestedAt: null }
        : state.teamId === teamId
          ? state
          : { status: 'loading', requestedAt: null }
  return { ...current, request, reload: load }
}

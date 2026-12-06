import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, Plus, Shirt, Swords, Target } from 'lucide-react'
import { teamRoster } from '@/lib/roster'
import { useGameSetupDraft } from '@/hooks/useGameSetupDraft'
import { finishGameSetup } from '@/lib/gameSetup'
import { GameSetupSheet, OpponentField, PlayerToggleList, SetupField, SetupSection } from '@/components/fun/GameSetupSheet'
import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { positionColor } from '@/lib/positionStyle'
import { saveShootingParticipants } from '@/lib/shootingParticipants'
import { LineupEditor } from '@/components/fun/LineupEditor'
import { GuestDraftField } from '@/components/fun/GuestDraftField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { detectScheduleBackend, updatePracticeEvent } from '@/lib/scheduleApi'
import { todayStr, validateTimes } from '@/lib/schedule'

// 開催日・開始/終了時刻・場所の入力欄(スクリメージ・シューティング共通)
function DatePlaceFields({ idPrefix, value, onChange }) {
  return (
    <div className="flex flex-col gap-3">
      <SetupField id={`${idPrefix}-date`} label="開催日">
        <Input id={`${idPrefix}-date`} type="date" required value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} className="h-11 rounded-xl text-base" />
      </SetupField>
      <div className="grid grid-cols-2 gap-2">
        <SetupField id={`${idPrefix}-start`} label="開始 (任意)">
          <Input id={`${idPrefix}-start`} type="time" step={900} value={value.start} onChange={(e) => onChange({ ...value, start: e.target.value })} className="h-11 rounded-xl text-base" />
        </SetupField>
        <SetupField id={`${idPrefix}-end`} label="終了 (任意)">
          <Input id={`${idPrefix}-end`} type="time" step={900} value={value.end} onChange={(e) => onChange({ ...value, end: e.target.value })} className="h-11 rounded-xl text-base" />
        </SetupField>
      </div>
      <SetupField id={`${idPrefix}-location`} label="場所">
        <Input id={`${idPrefix}-location`} value={value.location} onChange={(e) => onChange({ ...value, location: e.target.value })} placeholder="任意" className="h-11 rounded-xl text-base" />
      </SetupField>
    </div>
  )
}

function initialPlace(defaults) {
  return { date: defaults?.date ?? todayStr(), start: defaults?.start ?? '', end: defaults?.end ?? '', location: '' }
}

// 開始・終了時刻を付けて練習を作成する。migration 036の適用前(デモモード)は本番の試合データに時刻を書かず、
// スケジュール画面の確認用にこの端末にだけ保存する
async function createWithTimes(createGame, teamId, { opponentName, place }) {
  const hasTimes = !!(place.start || place.end)
  const backend = hasTimes ? await detectScheduleBackend() : null
  // 本番でmigration未適用・通信エラーのときは、時刻を黙って捨てずに作成を止めて知らせる
  if (hasTimes && backend !== 'supabase' && backend !== 'demo') {
    throw new Error(
      backend === 'missing'
        ? '開始・終了時刻はまだ保存できません(準備中)。時刻を空にすると作成できます'
        : '通信エラーのため時刻を保存できるか確認できませんでした。もう一度お試しください'
    )
  }
  const times = backend === 'supabase' ? { startTime: place.start, endTime: place.end } : {}
  const game = await createGame({ opponentName, gameDate: place.date, location: place.location, ...times })
  if (backend === 'demo' && (place.start || place.end)) {
    await updatePracticeEvent('demo', teamId, game.id, { start_time: place.start || null, end_time: place.end || null })
  }
  return game
}

// 練習(親)の中に作る。開催日・場所・時刻は練習のものを使うため、ここでは入力しない。
// 仮の練習(migration 040 の適用前)では、その日の日付で従来どおり作る
function createInSession(createGame, session, { opponentName, type }) {
  return session.virtual
    ? createGame({ opponentName, gameDate: session.session_date, type })
    : createGame({ opponentName, gameDate: session.session_date, practiceSessionId: session.id, type })
}

// session を渡すと、その練習の中に作る(開催日・場所の入力欄は出さない)。
// open/onOpenChangeを渡すと外から開閉できる(スケジュール画面から日時を入れた状態で開く)。
// 渡さない場合は従来どおり「スクリメージを追加」ボタンを表示する
export function CreateScrimmageDialog({ teamId, createGame, players, addPlayer, onLineupWarning, open: openProp, onOpenChange, defaults, onCreated, session }) {
  const [openState, setOpenState] = useState(false)
  const controlled = openProp !== undefined
  const open = controlled ? openProp : openState
  const [opponentName, setOpponentName] = useState('')
  const [place, setPlace] = useState(() => initialPlace(defaults))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const roster = useMemo(() => teamRoster(players), [players])
  const draft = useGameSetupDraft(roster)
  const bodyRef = useRef(null)

  function handleOpenChange(next) {
    if (next) {
      draft.reset()
      setError('')
      setPlace(initialPlace(defaults))
      onLineupWarning?.('')
    }
    if (controlled) onOpenChange(next)
    else setOpenState(next)
  }

  // 外から開かれたときも初期化する
  const [lastOpen, setLastOpen] = useState(open)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open && controlled) {
      draft.reset()
      setError('')
      setPlace(initialPlace(defaults))
    }
  }

  async function handleCreate(e) {
    e.preventDefault()
    if (draft.startersError) {
      setError(draft.startersError)
      return
    }
    const timeError = session ? null : validateTimes(place.start, place.end)
    if (timeError) {
      setError(timeError)
      return
    }
    setSaving(true)
    setError('')
    try {
      const game = session
        ? await createInSession(createGame, session, { opponentName, type: 'practice' })
        : await createWithTimes(createGame, teamId, { opponentName, place })
      // 作成画面で追加したゲストの登録と、変更したSTARTING FIVEの反映
      const warning = await finishGameSetup({
        gameId: game.id,
        roster,
        lineup: draft.lineup,
        draftGuests: draft.draftGuests,
        addPlayer,
      })
      if (warning) onLineupWarning?.(`スクリメージは作成しました。${warning}`)
      setOpponentName('')
      handleOpenChange(false)
      onCreated?.(game)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {!controlled && (
        <Button size="sm" onClick={() => handleOpenChange(true)}>
          <Plus className="size-4" />
          スクリメージを追加
        </Button>
      )}
      <GameSetupSheet
        open={open}
        onOpenChange={handleOpenChange}
        eyebrow="NEW SCRIMMAGE"
        title="スクリメージを追加"
        description="GAME同様に記録できますが、公式スタッツ(TEAM/個人記録)には反映されません"
        onSubmit={handleCreate}
        submitLabel="スクリメージを作成"
        savingLabel="作成中..."
        saving={saving}
        error={error}
        bodyRef={bodyRef}
      >
        <SetupSection icon={Swords} title="MATCHUP">
          <OpponentField
            id="scrimmage-opponent"
            label="対戦相手 (任意)"
            value={opponentName}
            onChange={setOpponentName}
            placeholder="例: 紅白戦"
          />
        </SetupSection>
        {!session && (
          <SetupSection icon={CalendarDays} title="DATE & PLACE" sub="時刻を入れると練習スケジュールの週間表示にも表示されます">
            <DatePlaceFields idPrefix="scrimmage" value={place} onChange={setPlace} />
          </SetupSection>
        )}
        <SetupSection icon={Shirt} title="LINEUP" sub="このスクリメージのSTARTING FIVE(PLAYERSタブの設定が初期値)とゲスト">
          <LineupEditor players={draft.editorPlayers} value={draft.lineup} onChange={draft.setLineupDraft} scrollRef={bodyRef} />
          <GuestDraftField guests={draft.draftGuests} onAdd={draft.addGuest} onRemove={draft.removeGuest} />
        </SetupSection>
      </GameSetupSheet>
    </>
  )
}

// planned=true(スケジュール画面から予定として作る)のときは、作成後に記録画面へ移動せず、
// 参加する選手の選択も任意にする(当日に記録画面で追加できる)
export function CreateShootingDialog({ teamId, createGame, players, open: openProp, onOpenChange, defaults, planned = false, onCreated, session }) {
  const navigate = useNavigate()
  const [openState, setOpenState] = useState(false)
  const controlled = openProp !== undefined
  const open = controlled ? openProp : openState
  const [memo, setMemo] = useState('')
  const [place, setPlace] = useState(() => initialPlace(defaults))
  const [selectedPlayerIds, setSelectedPlayerIds] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  function reset() {
    setMemo('')
    setPlace(initialPlace(defaults))
    setSelectedPlayerIds([])
    setError('')
  }

  function handleOpenChange(next) {
    if (next) reset()
    if (controlled) onOpenChange(next)
    else setOpenState(next)
  }

  const [lastOpen, setLastOpen] = useState(open)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open && controlled) reset()
  }

  function togglePlayer(playerId) {
    setSelectedPlayerIds((prev) =>
      prev.includes(playerId) ? prev.filter((id) => id !== playerId) : [...prev, playerId]
    )
  }

  async function handleCreate(e) {
    e.preventDefault()
    if (!planned && selectedPlayerIds.length === 0) {
      setError('シューティングを行う選手を選択してください')
      return
    }
    const timeError = session ? null : validateTimes(place.start, place.end)
    if (timeError) {
      setError(timeError)
      return
    }
    setSaving(true)
    setError('')
    try {
      const game = session
        ? await createInSession(createGame, session, { opponentName: memo, type: 'shooting' })
        : await createWithTimes(createGame, teamId, { opponentName: memo, place })
      // 参加メンバーを保存しておき、記録画面を開き直してもこのメンバーだけを表示する
      if (selectedPlayerIds.length > 0) saveShootingParticipants(game.id, selectedPlayerIds)
      handleOpenChange(false)
      onCreated?.(game)
      if (!planned) navigate(`/shooting/${game.id}`, { state: { playerIds: selectedPlayerIds } })
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {!controlled && (
        <Button size="sm" variant="outline" onClick={() => handleOpenChange(true)}>
          <Plus className="size-4" />
          シューティングを追加
        </Button>
      )}
      <GameSetupSheet
        open={open}
        onOpenChange={handleOpenChange}
        eyebrow="NEW SHOOTING"
        title="シューティングを追加"
        description="コートをタップしてゾーンごとの試投数・成功数をまとめて記録します(公式スタッツには反映されません)"
        onSubmit={handleCreate}
        submitLabel={selectedPlayerIds.length > 0 ? `${selectedPlayerIds.length}人で作成する` : '作成する'}
        savingLabel="作成中..."
        saving={saving}
        error={error}
      >
        <SetupSection icon={CalendarDays} title={session ? 'MEMO' : 'DATE & PLACE'} sub={session ? undefined : '時刻を入れると練習スケジュールの週間表示にも表示されます'}>
          {!session && <DatePlaceFields idPrefix="shooting" value={place} onChange={setPlace} />}
          <SetupField id="shooting-memo" label="メモ (任意)">
            <Input id="shooting-memo" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="例: 朝練シュート" className="h-11 rounded-xl text-base" />
          </SetupField>
        </SetupSection>
        <SetupSection
          icon={Target}
          title="PLAYERS"
          sub={planned ? 'シューティングを行う選手(任意)。当日に記録画面で追加もできます' : 'シューティングを行う選手(複数選択可)。あとから記録画面で追加もできます'}
        >
          {players.length === 0 ? (
            <p className="text-sm text-muted-foreground">先に選手を登録してください</p>
          ) : (
            <PlayerToggleList
              players={players}
              selectedIds={selectedPlayerIds}
              onToggle={togglePlayer}
              renderJersey={(p) => <PlayerIcon player={p} color={positionColor(p.position)} className="size-8 shrink-0" />}
            />
          )}
        </SetupSection>
      </GameSetupSheet>
    </>
  )
}

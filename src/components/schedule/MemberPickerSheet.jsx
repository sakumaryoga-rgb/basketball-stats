import { UserRound } from 'lucide-react'
import { GameSetupSheet, PlayerToggleList, SetupSection } from '@/components/fun/GameSetupSheet'
import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { positionColor } from '@/lib/positionStyle'

// スケジュールを入力するメンバー(自分)をPLAYERSの選手から選ぶ。選んだ選手はチームごとにこの端末へ記憶する
export function MemberPickerSheet({ open, onOpenChange, roster, selectedId, onSelect }) {
  return (
    <GameSetupSheet
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="WHO ARE YOU?"
      title="入力するメンバー"
      onSubmit={(e) => e.preventDefault()}
    >
      <SetupSection icon={UserRound} title="PLAYERS">
        {roster.length === 0 ? (
          <p className="text-sm text-muted-foreground">先にPLAYERSタブで選手を登録してください</p>
        ) : (
          <PlayerToggleList
            players={roster}
            selectedIds={selectedId ? [selectedId] : []}
            onToggle={(id) => {
              onSelect(id)
              onOpenChange(false)
            }}
            renderJersey={(p) => <PlayerIcon player={p} color={positionColor(p.position)} className="size-8 shrink-0" />}
          />
        )}
      </SetupSection>
    </GameSetupSheet>
  )
}

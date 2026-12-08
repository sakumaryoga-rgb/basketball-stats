import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Info, X } from 'lucide-react'

const KEY = 'scheduleDataNoticeSeen:v3' // 内容を変えたら番号を上げて、閉じた人にも再表示する

function readSeen() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

// スケジュール・出欠の機能で取得する情報・利用目的・チーム内で共有される範囲のお知らせ(プライバシーポリシー2-(7)に対応)。
// 契約者以外のメンバーも入力するため、機能を使えるチームのメンバー全員に表示する。閉じると、この端末では次から小さく表示する
export function ScheduleDataNotice() {
  const [seen, setSeen] = useState(readSeen)
  if (seen) {
    return (
      <p className="text-[11px] text-muted-foreground">
        入力した参加できる日時・出欠・メモはチームのメンバー全員に表示されます。<Link to="/privacy-policy" className="underline">プライバシーポリシー</Link>
      </p>
    )
  }
  return (
    <div className="relative rounded-xl border bg-card px-3 py-2.5 pr-9 text-xs leading-relaxed text-muted-foreground">
      <p className="mb-1 flex items-center gap-1.5 font-bold text-foreground">
        <Info className="size-3.5" />
        スケジュール・出欠で保存する情報について
      </p>
      <ul className="flex list-disc flex-col gap-0.5 pl-4">
        <li>保存する情報: 選手ごとの参加できる日時、練習予定(日時・場所)、練習・公式戦・大会の出欠の回答、出欠のメモ(入力した場合)と、その登録・更新の日時</li>
        <li>利用目的: 練習日程の調整と出欠の集計・連絡のため</li>
        <li>共有される範囲: このチームのメンバー全員(共有URLでチームに参加している方)が閲覧・編集できます。共有リンクを発行した場合は、リンクの設定に応じて、リンクを知っている方も閲覧・入力できます</li>
        <li>保存期間: 参加できる日時・出欠の回答・メモは対象日から1年(過ぎたものは自動で削除。試合・練習の記録やスタッツは対象外)</li>
      </ul>
      <p className="mt-1">
        詳しくは<Link to="/privacy-policy" className="font-bold underline">プライバシーポリシー</Link>をご確認ください。
      </p>
      <button
        type="button"
        aria-label="お知らせを閉じる"
        onClick={() => {
          try {
            localStorage.setItem(KEY, '1')
          } catch {
            // 保存できない環境では毎回表示する
          }
          setSeen(true)
        }}
        className="absolute top-2 right-2 rounded-md p-1 text-muted-foreground hover:bg-muted"
      >
        <X className="size-4" />
      </button>
    </div>
  )
}

import { matchPath } from 'react-router-dom'
import { ANNOUNCED_PRIVACY_PATH, REVISED_PRIVACY_PATH, REVISED_TERMS_PATH } from './legalRevised.js'

// 記録(page_views・client_errors)に残す画面のパス。App.jsx の Route path と対応させる。
// 動的な部分(招待URLのトークン・試合や選手のID)を含まない形に置き換え、画面の種別だけを残す
// (招待URLのトークンは秘密の情報のため記録しない。IDのままだと画面別の集計もばらける)。
const ROUTE_PATTERNS = [
  '/onboarding',
  '/t/:token',
  '/contact',
  '/privacy-policy',
  '/terms',
  '/operator',
  '/billing',
  '/announcements',
  '/announcements/:id',
  REVISED_TERMS_PATH,
  REVISED_PRIVACY_PATH,
  ANNOUNCED_PRIVACY_PATH,
  '/admin',
  '/games',
  '/games/t/:tournamentId',
  '/games/:id',
  '/practice',
  '/practice/schedule',
  '/practice/sessions/:id',
  '/shooting/:id',
  '/scoresheet/:gameId',
  '/players',
  '/players/:id',
  '/leaders',
  '/pro',
  '/team',
]

const MAX_PATH_LENGTH = 200 // DB の check 制約(char_length(path) <= 200)

// pathname だけを受け取る(「?」以降・「#」以降は含めない)
export function normalizeLogPath(pathname) {
  const p = String(pathname ?? '').split(/[?#]/)[0] || '/'
  for (const pattern of ROUTE_PATTERNS) {
    if (matchPath({ path: pattern, end: true }, p)) return pattern
  }
  // 一覧にないパス: 招待URL(/t/…)は以降をすべて伏せ、それ以外は英小文字の語以外の部分(ID・トークンなど)を伏せる
  if (/^\/t(\/|$)/.test(p)) return '/t/:token'
  const masked = p
    .split('/')
    .map((seg) => (seg === '' || /^[a-z][a-z0-9-]{0,30}$/.test(seg) ? seg : ':param'))
    .join('/')
  return masked.slice(0, MAX_PATH_LENGTH)
}

// 記録(client_errors・page_views)の秘密情報の伏せ字と、画面のパスの正規化の単体テスト。DB・ネットワークは使わない
//   実行: node tests/schedule/log_mask.mjs
import { maskSecrets, sanitizeMessage, sanitizeStack } from '../../src/lib/sanitizeErrorText.js'
import { normalizeLogPath } from '../../src/lib/logPath.js'

const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
// 本物と同じ形式(base64url、43文字、「-」「_」を含む)のテスト用の値
const INVITE = 'Ab-_cdEFgh12-_ijKLmn34-_opQRst56-_uvWXyz78-'
const SHARE = 'Zy_-XwVu98_-TsRq76_-PoNm54_-LkJi32_-HgFe10'
const JWTV = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLXZhbHVl'
const leaks = (s) => [INVITE, SHARE, JWTV, 'abc.def.secret', 'user@example.com', '090-1234-5678', '入力された秘密のメモ'].filter((v) => String(s).includes(v) || String(s).includes(v.slice(0, 12)))

// --- 画面のパス ---
check('パス: 招待URL /t/<トークン> は /t/:token になる', normalizeLogPath(`/t/${INVITE}`) === '/t/:token')
check('パス: 招待URLの後ろに余分なパスがあってもトークンを残さない', normalizeLogPath(`/t/${INVITE}/x/y`) === '/t/:token', normalizeLogPath(`/t/${INVITE}/x/y`))
check('パス: 「?」以降・「#」以降を含めない', normalizeLogPath(`/games?t=${INVITE}#${SHARE}`) === '/games')
check('パス: スケジュール共有リンク(/s#トークン)は /s だけになる', normalizeLogPath(`/s#${SHARE}`) === '/s')
check('パス: 画面の種別は残す(試合・練習予定・選手・スコアシートのIDは伏せる)',
  normalizeLogPath('/games/0b6f7c2e-1111-2222-3333-444455556666') === '/games/:id' &&
  normalizeLogPath('/practice/sessions/0b6f7c2e-1111-2222-3333-444455556666') === '/practice/sessions/:id' &&
  normalizeLogPath('/scoresheet/0b6f7c2e-1111-2222-3333-444455556666') === '/scoresheet/:gameId' &&
  normalizeLogPath('/games/t/0b6f7c2e-1111-2222-3333-444455556666') === '/games/t/:tournamentId' &&
  normalizeLogPath('/practice/schedule') === '/practice/schedule')
check('パス: 一覧にない画面は英小文字の語だけ残し、ID・トークンらしき部分を伏せる', normalizeLogPath(`/unknown/${INVITE}/Abc123`) === '/unknown/:param/:param', normalizeLogPath(`/unknown/${INVITE}/Abc123`))
check('パス: 200文字以内(DBの制約)', normalizeLogPath('/' + 'a'.repeat(20) + '/x'.repeat(200)).length <= 200)

// --- エラーの本文・スタック ---
const msg = `TypeError: Failed to fetch https://example.app/t/${INVITE}?t=${INVITE}&x=1 and https://example.app/s#${SHARE} Bearer abc.def.secret ${JWTV} user@example.com 090-1234-5678`
const m = sanitizeMessage(msg)
check('本文: 招待URL(「-」「_」を含むトークン)・?t=・共有リンクの # ・Bearer・JWT・メールアドレス・電話番号を伏せる', leaks(m).length === 0, { m, leaks: leaks(m) })
check('本文: 調査に必要な部分(エラーの種類・URLの形)は残す', m.startsWith('TypeError: Failed to fetch https://example.app/t/[redacted]') && m.includes('/s#[redacted]') && m.includes('Bearer [redacted]') && m.includes('[redacted-jwt]'), m)
check('本文: トークンだけの # も伏せる', !maskSecrets(`share #${SHARE}`).includes(SHARE))
check('本文: React のエラー番号(#418)は残す', maskSecrets('Minified React error #418; visit https://react.dev/errors/418?args[]=x').includes('#418'))
check('本文: キーと値の形の認証情報を伏せる', !/secretvalue/.test(maskSecrets('{"access_token":"secretvalue","refresh_token": "secretvalue"} password=secretvalue')), maskSecrets('{"access_token":"secretvalue","refresh_token": "secretvalue"} password=secretvalue'))
check('本文: 二重引用符で囲まれた入力値(DBのエラー・JSON.parse)を伏せる',
  !maskSecrets('invalid input syntax for type uuid: "入力された秘密のメモ"').includes('秘密') && !maskSecrets(`Unexpected token 'x', "入力された秘密のメモ" is not valid JSON`).includes('秘密'))
check("本文: プロパティ名(単引用符)は残す", maskSecrets("Cannot read properties of undefined (reading 'name')") === "Cannot read properties of undefined (reading 'name')")
// 切り詰めの前に伏せる: 500文字の境界をまたぐトークンが一部でも残らない
const pad = 'x'.repeat(480)
const cut = sanitizeMessage(`${pad} https://e.app/t/${INVITE}`)
check('本文: 伏せたあとで500文字に切り詰める(境界をまたぐトークンの一部が残らない)', cut.length <= 500 && !cut.includes(INVITE.slice(0, 6)), cut.slice(470))
const st = sanitizeStack(`Error: at https://e.app/t/${INVITE}\n` + '    at f (https://e.app/assets/index-abc.js:1:2)\n'.repeat(80))
check('スタック: 伏せたあとで2000文字に切り詰め、スタックの位置情報は残す', st.length <= 2000 && !st.includes(INVITE.slice(0, 6)) && st.includes('index-abc.js:1:2'))
check('空の値: 本文は空文字、スタックは null', sanitizeMessage('') === '' && sanitizeStack(undefined) === null)

for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL ${results.length} / FAIL ${fail}`)
process.exit(fail ? 1 : 0)

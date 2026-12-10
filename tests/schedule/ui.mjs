// スケジュール画面の部品を、iPhone相当の画面サイズ・タッチ操作でChrome(ヘッドレス)から操作する確認。
//   実行: node tests/schedule/ui.mjs   (Viteの開発サーバーで tests/schedule/harness.html を開く。DB・APIには接続しない)
// ※ 実際のiPhone(Safari・ホーム画面のアプリ)でのスクロールの感触は、実機での確認が必要
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const results = []
let meGeo
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const bits = (...hours) => hours.reduce((m, h) => m | (1 << h), 0)

const vite = await createServer({ server: { port: 5310, strictPort: true }, logLevel: 'error' })
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const iphone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
try {
  // ===== 自分の予定(2時間ブロック) =====
  const ctx = await browser.newContext(iphone)
  const page = await ctx.newPage()
  await page.goto('http://localhost:5310/tests/schedule/harness.html')
  await page.getByTestId('week-grid').waitFor()
  const state = () => page.evaluate(() => window.__state)

  // 12/10 は終日の予定(時刻未定の練習)があるため、その日の時間帯は予定のブロックで覆い、入力ブロックを出さない(6日分で72個)
  check('1. 1日12ブロック(終日の予定がない6日分で72個)を表示し、終日の予定がある日には入力ブロックを出さない', (await page.locator('[data-block]').count()) === 72 && (await page.locator('[data-block^="2026-12-10|"]').count()) === 0)
  // 以前の1時間単位の入力(12/7の18時だけ)は「一部」と表示し、表示しただけでは変えない
  const legacy = page.locator('[data-block="2026-12-07|9"]')
  check('1. 以前の1時間単位の入力は「一部」と表示し、表示しただけではデータを変えない', (await legacy.getAttribute('aria-label')).includes('一部') && (await state()).masks['2026-12-07'] === bits(18))
  await page.locator('[data-block="2026-12-06|9"]').tap()
  check('1. 未選択のブロックをタップ → その2時間(18:00〜20:00)を選択', (await state()).masks['2026-12-06'] === bits(18, 19), (await state()).masks)
  check('1. 選択済みは見た目で区別できる(aria-pressed・背景色)', (await page.locator('[data-block="2026-12-06|9"]').getAttribute('aria-pressed')) === 'true'
    && (await page.locator('[data-block="2026-12-06|9"]').evaluate((el) => getComputedStyle(el).backgroundColor)) !== (await page.locator('[data-block="2026-12-06|8"]').evaluate((el) => getComputedStyle(el).backgroundColor)))
  await page.locator('[data-block="2026-12-06|9"]').tap()
  check('1. 再タップで解除(未入力に戻る)', (await state()).masks['2026-12-06'] === undefined, (await state()).masks)
  await legacy.tap()
  check('1. 「一部」のブロックをタップ → 2時間とも選択(ほかの時間は変えない)', (await state()).masks['2026-12-07'] === bits(18, 19))
  const allDay = (d) => page.locator(`[data-allday="${d}"]`)
  check('4. 終日OKの日は、点線ではなく塗りつぶしの「終日OK」ボタンと全ブロック選択で表示する',
    (await allDay('2026-12-08').getAttribute('data-state')) === 'allDay' && (await allDay('2026-12-08').textContent()).includes('終日OK')
    && (await page.locator('[data-block^="2026-12-08|"][aria-pressed="true"]').count()) === 12
    && (await allDay('2026-12-08').evaluate((el) => getComputedStyle(el).borderStyle)) !== 'dashed')
  check('4. 終日NGの日は「終日NG」、未回答の日は点線の「終日OK」で表示し、区別できる', (await allDay('2026-12-11').textContent()).includes('終日NG') && (await allDay('2026-12-11').getAttribute('data-state')) === 'unavailable' && (await allDay('2026-12-09').evaluate((el) => getComputedStyle(el).borderStyle)) === 'dashed')
  await allDay('2026-12-06').tap()
  check('1. 終日ボタン: 未回答 → 終日OK', (await state()).masks['2026-12-06'] === (1 << 24) - 1)
  await allDay('2026-12-06').tap()
  check('1. 終日ボタン: 終日OK → 終日NG', (await state()).masks['2026-12-06'] === 0)
  await allDay('2026-12-06').tap()
  check('1. 終日ボタン: 終日NG → 未回答', (await state()).masks['2026-12-06'] === undefined)
  await allDay('2026-12-06').tap()

  // ===== 2. 練習予定のブロック =====
  const e1 = page.getByRole('button', { name: /練習 18:00〜20:00/ })
  const e2 = page.getByRole('button', { name: /練習 19:00〜21:00/ })
  const box1 = await e1.boundingBox()
  const box2 = await e2.boundingBox()
  const block9 = await page.locator('[data-block="2026-12-09|9"]').boundingBox()
  check('2. 予定を開始〜終了の高さで塗りつぶして表示し、時間軸と位置が一致する(18:00開始=18時のブロックの上端)', Math.abs(box1.y - block9.y) <= 2 && Math.abs(box1.height - block9.height) <= 3, { box1, block9 })
  check('2. 同じ日に重なる2つの予定は横に並べて、それぞれタップできる', box1.x !== box2.x && box1.width > 4 && box2.width > 4, { box1, box2 })
  const geo = (loc) => loc.evaluate((el) => ({ top: el.offsetTop, height: el.offsetHeight, left: el.offsetLeft, width: el.offsetWidth, col: el.parentElement.offsetWidth }))
  meGeo = { e1: await geo(e1), e2: await geo(e2) }
  check('1(予定). 重なる2つの予定は、列の幅を2等分した大きさで表示する(つぶれない)', meGeo.e1.width >= meGeo.e1.col / 2 - 3 && meGeo.e2.width >= meGeo.e2.col / 2 - 3, meGeo)
  check('2. 練習予定は練習(親)単位で同じ色・「練習」と表示する(スクリメージ・シューティングの区分はない)', (await e1.evaluate((el) => getComputedStyle(el).backgroundColor)) === (await e2.evaluate((el) => getComputedStyle(el).backgroundColor)) && (await e1.textContent()).includes('練習'))
  // 終日の予定(開始・終了とも未設定)は 0:00〜24:00 の縦列全体を覆う(日付の見出しには重ねて出さない)
  const allDayEvent = page.getByRole('button', { name: /練習 終日。タップで出欠を入力/ })
  const allDayGeo = await allDayEvent.evaluate((el) => ({ top: el.offsetTop, height: el.offsetHeight, width: el.offsetWidth, col: el.parentElement.offsetWidth, colH: el.parentElement.offsetHeight, inHeader: !!el.closest('.sticky') }))
  check('2. 終日の予定は 0:00〜24:00 の縦列全体(高さ・横幅とも列全体)を予定のブロックで覆い、見出しには出さない',
    (await allDayEvent.count()) === 1 && allDayGeo.top <= 2 && allDayGeo.height >= allDayGeo.colH - 4 && allDayGeo.width >= allDayGeo.col - 3 && !allDayGeo.inHeader, allDayGeo)

  // ===== 2+3. 予定のタップ → 既存の出欠入力画面、メンバーの切り替え =====
  const masksBeforeEventTap = JSON.stringify((await state()).masks)
  await e1.tap()
  await page.getByTestId('event-sheet-member').waitFor()
  check('2. 予定ブロックのタップで既存の出欠入力画面を開く', (await page.getByRole('dialog').textContent()).includes('18:00〜20:00'))
  check('1(予定). 予定のタップでは参加可能時間を変えない(2時間ブロックの入力と干渉しない)', JSON.stringify((await state()).masks) === masksBeforeEventTap)
  check('3. 入力中のメンバー(名前・背番号)を表示する', (await page.getByTestId('event-sheet-member').textContent()) === '#4 山田')
  await page.getByRole('button', { name: '山田: 参加' }).tap()
  check('3. 選択中のメンバーの分だけ保存する', (await state()).responses.e1?.p1 === 'yes' && (await state()).responses.e1?.p2 === 'no', (await state()).responses)
  check('3. 選択中の回答が分かる(aria-pressed)', (await page.getByRole('button', { name: '山田: 参加' }).getAttribute('aria-pressed')) === 'true')
  await page.getByRole('button', { name: /出欠を入力中のメンバー/ }).tap()
  await page.getByRole('list', { name: '出欠を入力するメンバー' }).getByRole('button', { name: /佐藤/ }).tap()
  check('3. 画面で選んでいる選手を切り替えられ(画面の選手の切り替え)、そのメンバーの登録済みの回答(不参加)を表示する',
    (await page.getByTestId('event-sheet-member').textContent()) === '#7 佐藤' && (await page.getByRole('button', { name: '佐藤: 不参加' }).getAttribute('aria-pressed')) === 'true')
  await page.getByRole('button', { name: '佐藤: 未定' }).tap()
  check('3. 切り替え後の回答は切り替えたメンバーだけに保存し、前のメンバーの回答を上書きしない', (await state()).responses.e1?.p1 === 'yes' && (await state()).responses.e1?.p2 === 'maybe', (await state()).responses)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await e2.tap()
  await page.getByTestId('event-sheet-member').waitFor()
  check('2. 同じ日のもう1つの予定も個別に開ける(別の予定の回答は空。入力する選手は画面で選んでいる選手のまま)', (await page.getByRole('dialog').textContent()).includes('第二体育館') && (await page.getByTestId('event-sheet-member').textContent()) === '#7 佐藤' && (await page.getByRole('button', { name: '佐藤: 参加' }).getAttribute('aria-pressed')) === 'false')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  // ===== 7. 1日分の入力画面(日付見出しのタップ) =====
  await page.getByRole('button', { name: '12月10日(木)' }).tap()
  await page.getByTestId('day-sheet-member').waitFor()
  check('7. 1日分の入力画面は入力中のメンバーだけを表示する', (await page.getByTestId('day-sheet-member').textContent()) === '#4 山田' && !(await page.getByRole('dialog').textContent()).includes('佐藤'))
  const before10 = (await state()).masks['2026-12-10']
  await page.getByRole('dialog').getByRole('button', { name: '20:00〜22:00 未選択' }).tap()
  check('7. 1日分の入力画面でも2時間ブロックで入力できる(確定するまで親の画面の値は変えない)', (await page.getByRole('dialog').getByRole('button', { name: '20:00〜22:00 参加可能' }).count()) === 1 && (await state()).masks['2026-12-10'] === before10, (await state()).masks)
  check('7. 「確定」ボタンを表示する', (await page.getByRole('dialog').getByRole('button', { name: '確定' }).count()) === 1)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  check('7. キャンセル(閉じる)では確定していない変更を捨てる', (await state()).masks['2026-12-10'] === before10, (await state()).masks)
  await page.getByRole('button', { name: '12月10日(木)' }).tap()
  await page.getByTestId('day-sheet-member').waitFor()
  await page.getByRole('dialog').getByRole('button', { name: '20:00〜22:00 未選択' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: '確定' }).tap()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  check('7. 確定: 親の画面の入力中の状態に反映して閉じる', (await state()).masks['2026-12-10'] === bits(20, 21), (await state()).masks)
  await page.getByRole('button', { name: '12月10日(木)' }).tap()
  await page.getByTestId('day-sheet-member').waitFor()
  check('7. 再編集: 開き直すと確定した内容を復元する', (await page.getByRole('dialog').getByRole('button', { name: '20:00〜22:00 参加可能' }).count()) === 1)
  await page.getByRole('dialog').getByRole('button', { name: '終日NG' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: '確定' }).tap()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  check('7. 終日NGも設定できる(確定で反映)', (await state()).masks['2026-12-10'] === 0)

  // ===== 6. スクロール =====
  const grid = page.getByTestId('week-grid')
  const gridStyle = await grid.evaluate((el) => ({ overflowY: getComputedStyle(el).overflowY, scrollable: el.scrollHeight > el.clientHeight + 1 }))
  check('6. グリッド自体は縦スクロールしない(内部スクロール領域を持たない)', !['auto', 'scroll'].includes(gridStyle.overflowY) && !gridStyle.scrollable, gridStyle)
  const scroller = page.locator('.overflow-y-auto').first()
  const before = await scroller.evaluate((el) => el.scrollTop)
  const gridBox = await grid.boundingBox()
  const cdp = await ctx.newCDPSession(page)
  const x = gridBox.x + gridBox.width / 2
  const y = Math.min(gridBox.y + 300, 780)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 30 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  // 慣性スクロールが止まるまで待ってから位置を測る
  let last = -1
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150)
    const now = await scroller.evaluate((el) => el.scrollTop)
    if (now === last) break
    last = now
  }
  await page.waitForTimeout(400)
  const after = await scroller.evaluate((el) => el.scrollTop)
  check('6. グリッド上で上にスワイプすると、ページ全体(時間軸・グリッド・予定)が一緒にスクロールする', after > before + 100, { before, after })
  // 日付の見出しの固定は、グリッドがまだ画面に残っている位置(グリッドの上端から300px下)で確かめる
  // (グリッドの下端まで来ると、見出しもグリッドと一緒に画面外へ出るのが正しい動き)
  await scroller.evaluate((el) => {
    const grid = el.querySelector('[data-testid="week-grid"]')
    el.scrollTop += grid.getBoundingClientRect().top - el.getBoundingClientRect().top + 300
  })
  await page.waitForTimeout(300)
  const hdr = await page.getByRole('button', { name: '12月9日(水)' }).boundingBox()
  const scrollerBox = await scroller.boundingBox()
  check('6. スクロールしても日付の見出しは画面上部に残る', hdr.y >= scrollerBox.y - 1 && hdr.y < scrollerBox.y + 20, { hdr, scrollerBox })
  const e1After = await e1.boundingBox()
  const block9After = await page.locator('[data-block="2026-12-09|9"]').boundingBox()
  check('6. スクロール後も予定ブロックと時間帯の位置がずれない', Math.abs(e1After.y - block9After.y) <= 2, { e1After, block9After })
  const hScroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  check('6. 横スクロールが発生しない(390px幅)', !hScroll)
  await ctx.close()

  // ===== 5. チーム全体(人数の上限なし) =====
  const ctx2 = await browser.newContext(iphone)
  const p2 = await ctx2.newPage()
  await p2.goto('http://localhost:5310/tests/schedule/harness.html?mode=team')
  await p2.getByTestId('week-grid').waitFor()
  const teamGeo = {
    e1: await geo(p2.getByRole('button', { name: /練習 18:00〜20:00/ })),
    e2: await geo(p2.getByRole('button', { name: /練習 19:00〜21:00/ })),
  }
  check('1(予定). 自分の予定とチーム全体で、予定ブロックの位置・高さ・幅が同じ', JSON.stringify(teamGeo) === JSON.stringify(meGeo), { meGeo, teamGeo })
  const hourCell = await p2.getByRole('button', { name: /^2026-12-09 18:00〜19:00/ }).evaluate((el) => ({ top: el.offsetTop, height: el.offsetHeight }))
  check('1(予定). チーム全体でも18:00開始の予定は18時の枠の上端から2時間分の高さ', Math.abs(teamGeo.e1.top - hourCell.top) <= 2 && Math.abs(teamGeo.e1.height - hourCell.height * 2) <= 3, { e1: teamGeo.e1, hourCell })
  const cell = p2.getByRole('button', { name: '2026-12-12 18:00〜19:00 参加可能122人' })
  check('5. 参加可能人数を打ち切らずに表示する(122人)', (await cell.textContent()) === '122')
  const fits = await cell.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
  check('5. 3桁の人数でもセルからはみ出さない', fits)
  check('4. チーム表示では終日参加可能の人数をラベルで表示する', await p2.getByLabel('終日参加可能 123人').isVisible())
  check('5. 横スクロールが発生しない(チーム表示)', !(await p2.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)))
  await ctx2.close()
} catch (e) {
  check('画面操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 400))
} finally {
  await browser.close()
  await vite.close()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)

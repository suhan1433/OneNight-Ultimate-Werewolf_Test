import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const url = (process.env.CHAMBER_URL ?? 'http://localhost:3012').replace(/\/$/, '')
const browser = await chromium.launch({ channel: process.env.CHAMBER_BROWSER || undefined })
const errors = []
const button = (page, name) => page.getByRole('button', { name, exact: true })
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor()
const visible = locator => locator.waitFor({ state: 'visible' })

async function openPage(mobile = false) {
  const context = await browser.newContext({
    locale: 'ko-KR',
    reducedMotion: 'reduce',
    ...(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
      : { viewport: { width: 1440, height: 1000 } }),
  })
  const page = await context.newPage()
  page.setDefaultTimeout(55_000)
  page.on('pageerror', error => errors.push(error.message))
  return page
}

async function join(code, nickname, mobile = false) {
  const page = await openPage(mobile)
  await page.goto(`${url}/?room=${code}`)
  await page.getByLabel('닉네임').fill(nickname)
  await button(page, '방에 입장').click()
  await heading(page, '대기실')
  return page
}

async function chooseWinningRectangle(page, drag = false) {
  await visible(page.getByLabel('숫자 격자').getByRole('button').first())
  const board = await page.getByLabel('숫자 격자').locator('.board-cell').allTextContents()
  const n = Math.sqrt(board.length)
  const target = Number(await page.locator('.target-card strong').innerText())
  const options = []
  const maxArea = n === 6 ? 9 : 8
  for (let start = 0; start < board.length; start++) {
    for (let end = start + 1; end < board.length; end++) {
      if (start % n > end % n) continue
      let total = 0
      let count = 0
      for (let y = Math.floor(start / n); y <= Math.floor(end / n); y++) {
        for (let x = start % n; x <= end % n; x++) {
          const value = board[y * n + x]
          total += value.trim() ? Number(value) : Number.NaN
          count++
        }
      }
      if (total === target && count >= 2 && count <= maxArea) options.push({ start, end, count })
    }
  }
  options.sort((a, b) => b.count - a.count)
  assert.ok(options.length)
  const first = page.locator(`[data-cell="${options[0].start}"]`)
  const last = page.locator(`[data-cell="${options[0].end}"]`)
  if (drag) {
    await first.scrollIntoViewIfNeeded()
    const a = await first.boundingBox()
    const b = await last.boundingBox()
    assert.ok(a && b)
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 })
    await page.mouse.up()
  } else {
    await first.tap()
    await last.tap()
  }
  await button(page, '비공개 제출').click()
  await visible(page.getByText('제출이 잠겼습니다'))
}

async function pass(page) {
  await button(page, '이번 문제 기권').click()
  await button(page, '기권 확정').click()
  await visible(page.getByText('제출이 잠겼습니다'))
}

function clueMatches(code, clue) {
  if (clue.type === 'in') return code.includes(clue.value)
  if (clue.type === 'out') return !code.includes(clue.value)
  if (clue.type === 'parity') return (code[clue.at] % 2 === 0) === clue.even
  if (clue.type === 'sum') return code[clue.a] + code[clue.b] === clue.value
  if (clue.type === 'difference') return code[clue.a] - code[clue.b] === clue.value
  return code[clue.a] > code[clue.b]
}
async function solveCode(page) {
  await visible(page.getByLabel('숫자판'))
  const clues = (await page.locator('[data-clue]').evaluateAll(items => items.map(item => item.dataset.clue))).map(value => JSON.parse(value))
  const length = await page.getByLabel('코드 자리').getByRole('button').count()
  const max = await page.getByLabel('숫자판').getByRole('button').count() - 1
  const answers = []
  function search(prefix) {
    if (prefix.length === length) {
      if (clues.every(clue => clueMatches(prefix, clue))) answers.push(prefix)
      return
    }
    for (let digit = 1; digit <= max; digit++) if (!prefix.includes(digit)) search([...prefix, digit])
  }
  search([])
  assert.equal(answers.length, 1)
  for (const digit of answers[0]) await button(page, String(digit)).click()
  await button(page, '코드 제출').click()
  await visible(page.getByText('제출이 잠겼습니다'))
}
async function echo(page) {
  await heading(page, '관찰 기록판')
  const symbols = await page.getByLabel('기록판').locator('[data-symbol]').evaluateAll(items => items.map(item => Number(item.dataset.symbol)))
  assert.ok(symbols.length >= 6)
  assert.equal(await page.getByLabel('문양 선택판').count(), 0)
  await visible(page.getByLabel('문양 선택판'))
  assert.equal(await page.locator('[data-symbol]').count(), 0)
  const positions = (await page.getByLabel('기록판').getByRole('button').evaluateAll(items => items.map(item => item.getAttribute('aria-label'))))
    .map(text => Number(text.match(/\d+/)[0]) - 1)
  for (const position of positions) await page.getByLabel('문양 선택판').getByRole('button').nth(symbols[position]).click()
  await button(page, '기록 제출').click()
  await visible(page.getByText('제출이 잠겼습니다'))
}
const phase = (page, name) => visible(page.locator('.season-ident b').getByText(name, { exact: true }))
const capture = async (page, name) => {
  if (process.env.CHAMBER_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.CHAMBER_SCREENSHOT_DIR}/${name}.png`, fullPage: true })
}

try {
  const host = await openPage()
  if (process.env.CHAMBER_LAUNCHER_URL) {
    await host.goto(process.env.CHAMBER_LAUNCHER_URL)
    await host.locator('[data-game="devilsplan"] .card-main').click()
    await host.waitForURL(`${url}/`)
  } else await host.goto(url)
  await heading(host, '심야 심사실')
  await button(host, '시즌 만들기').click()
  await host.getByLabel('닉네임').fill('진행자')
  await host.getByRole('checkbox', { name: /사회자로 진행/ }).check()
  await host.getByRole('dialog').getByRole('button', { name: '시즌 만들기', exact: true }).click()
  const headingLobby = () => heading(host, '대기실')
  await headingLobby()
  for (const index of [1, 2, 3]) await host.getByLabel(`${index}경기 문제 수`).fill('1')
  await host.getByLabel('난이도').nth(0).selectOption('easy')
  await host.getByLabel('난이도').nth(1).selectOption('hard')
  await button(host, '설정 저장').click()
  await visible(host.getByText('설정을 저장했습니다.'))
  const code = await host.locator('.invite-box strong').innerText()
  const [first, second, third, tv] = await Promise.all([
    join(code, '백야', true), join(code, '소월'), join(code, '현각'), openPage(),
  ])
  await tv.goto(`${url}/?display=${code}`)
  await heading(tv, '대기실')
  await button(host, '시즌 시작').click()

  await heading(host, '심야 심사실')
  await button(host, '진행 콘솔').click()
  await visible(host.getByText('자동 진행 중'))
  await host.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click()
  await heading(first, '심야 심사실')
  await phase(first, '본 경기')
  await capture(first, 'chamber-mobile-play')
  await capture(host, 'chamber-host-live')
  await chooseWinningRectangle(first, true)
  assert.equal(await tv.getByText('보유 칩').count(), 0)
  assert.equal(await tv.getByText('입찰 공개').count(), 0)
  assert.equal(await host.getByText('제출 세부 정보').count(), 0)
  await first.reload()
  await visible(first.getByText('제출이 잠겼습니다'))
  await Promise.all([pass(second), pass(third)])
  await heading(tv, '입찰 공개')
  await heading(first, '경기 결과')
  assert.match(await first.locator('.result-row.first').innerText(), /백야[\s\S]*\+10\.0/)

  await phase(first, '다음 경기')
  await phase(first, '본 경기')
  await capture(first, 'chamber-mobile-code')
  await Promise.all([solveCode(first), pass(second), pass(third)])
  await heading(tv, '복원된 코드')
  await heading(first, '경기 결과')
  await heading(tv, '탈락 발표')
  assert.equal(await tv.locator('.elimination-person').count(), 1)
  const eliminatedName = await tv.locator('.elimination-person strong').innerText()
  const survivor = eliminatedName === '소월' ? third : second

  await phase(first, '다음 경기')
  await phase(first, '본 경기')
  await heading(first, '관찰 기록판')
  await capture(first, 'chamber-mobile-memory')
  await Promise.all([echo(first), button(survivor, '빈 기록 제출').click()])
  await heading(tv, '정답 문양')
  await heading(tv, '백야')
  await visible(tv.getByText(/시즌 승점 30\.0/))
  assert.equal(await first.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await button(first, '환경 설정').click()
  await button(first, '방 나가기').click()
  await heading(first, '심야 심사실')
  await first.goto(`${url}/?room=${code}`)
  await heading(first, '백야')
  const solo = await openPage(true)
  await solo.goto(url)
  await button(solo, '시즌 만들기').click()
  await solo.getByLabel('닉네임').fill('단일 경기 방장')
  await solo.getByRole('dialog').getByRole('button', { name: '시즌 만들기', exact: true }).click()
  await heading(solo, '대기실')
  await solo.getByRole('switch', { name: '서바이벌 모드' }).uncheck()
  await solo.getByLabel('게임 선택').selectOption('sealed-code')
  await solo.getByLabel('1경기 문제 수').fill('1')
  await button(solo, '설정 저장').click()
  await visible(solo.getByText('설정을 저장했습니다.'))
  const soloCode = await solo.locator('.invite-box strong').innerText()
  const opponent = await join(soloCode, '단일 경기 참가자')
  await solo.evaluate(() => {
    const root = document.querySelector('main[data-phase]')
    window.observedPhases = [root.dataset.phase]
    new MutationObserver(() => window.observedPhases.push(root.dataset.phase)).observe(root, { attributes: true, attributeFilter: ['data-phase'] })
  })
  await button(solo, '게임 시작').click()
  await Promise.all([solveCode(solo), pass(opponent)])
  await heading(solo, '경기 결과')
  assert.match(await solo.locator('.result-row.first').innerText(), /단일 경기 방장[\s\S]*1점/)
  await button(solo, '대기실로 돌아가기').click()
  await heading(opponent, '대기실')
  assert.deepEqual(await solo.evaluate(() => [...new Set(window.observedPhases)]), ['lobby', 'play', 'result'])
  await visible(button(solo, '게임 시작'))
  assert.deepEqual(errors, [])
  console.log('통과: 사회자가 시작 버튼만 누른 3종목 시즌, 실제 모바일 격자·암호·기억 조작, 비공개 제출, 재접속, TV, 누적 우승, 단일 경기 즉시 시작 및 대기실 복귀')
} finally {
  await browser.close()
}

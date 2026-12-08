import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = (process.env.CHAMBER_URL || 'http://localhost:3012').replace(/\/$/, '')
const browser = await chromium.launch({ channel: process.env.CHAMBER_BROWSER || undefined })
const errors = []
const show = locator => locator.waitFor({ state: 'visible' })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const heading = (page, name) => show(page.getByRole('heading', { name, exact: true }))
const phase = (page, name) => show(page.locator('.season-ident b').getByText(name, { exact: true }))

async function screen(mobile = false, reducedMotion = 'reduce') {
  const context = await browser.newContext({
    locale: 'ko-KR', reducedMotion,
    ...(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 850 } }),
  })
  const page = await context.newPage()
  page.setDefaultTimeout(100_000)
  page.on('pageerror', error => errors.push(error.message))
  return page
}

async function openConsole(host) {
  await button(host, '진행 콘솔').click()
  const controls = host.getByRole('dialog').locator('details.host-intervention')
  if (await controls.getAttribute('open') === null) await controls.locator('summary').click()
  return controls
}

async function advance(host, next) {
  const controls = await openConsole(host)
  await controls.getByRole('button', { name: `${next} 즉시 진행`, exact: true }).click()
  await host.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click()
}

async function contestant(code, nickname, mobile = false) {
  const page = await screen(mobile)
  await page.goto(`${base}/?room=${code}`)
  await page.getByLabel('닉네임').fill(nickname)
  await button(page, '방에 입장').click()
  await heading(page, '대기실')
  return page
}
const shot = async (page, label) => {
  if (process.env.CHAMBER_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.CHAMBER_SCREENSHOT_DIR}/${label}.png`, fullPage: true })
}
async function chooseEnvelopes(contestants, tv) {
  await heading(contestants[0], '봉투 고르기')
  assert.equal(await tv.getByLabel('내 봉투의 단어').count(), 0)
  for (const [index, page] of contestants.entries()) await button(page, `${index + 1}번 봉투`).click()
}

async function chooseSecret(page, nextRound) {
  const candidates = page.getByLabel('내 봉투의 단어').getByRole('button')
  await show(candidates.first())
  assert.equal(await candidates.count(), 5)
  if (nextRound) assert.equal(await candidates.first().isDisabled(), true)
  await candidates.nth(nextRound ? 1 : 0).click()
  await button(page, '출제 단어 확정').click()
}

async function wordTurn(host, tv, contestants, lead, checkHint = false) {
  const names = ['백야', '추격', '도전']
  await show(tv.getByText(/차 힌트 제시$/))
  const turn = tv.locator('.word-turn strong')
  await show(turn)
  const setter = contestants[names.indexOf(await turn.innerText())]
  assert.ok(setter)
  const guessers = contestants.filter(page => page !== setter)
  const secret = await setter.locator('.private-word strong').innerText()
  assert.equal(await tv.locator('.private-word').count(), 0)
  assert.equal(await guessers[0].getByLabel('추리한 단어').count(), 0)
  if (checkHint) {
    await setter.getByLabel('힌트 단어').fill('사과')
    await button(setter, '힌트 공개').click()
    await show(tv.getByLabel('열린 단서').getByText('사과', { exact: true }))
    assert.match(await tv.locator('.word-hint-feed .mono').first().innerText(), /^-?\d{1,3}\.\d{2}%$/)
    const motion = page => page.locator('.word-clue-scale i').evaluate(node => getComputedStyle(node).animationName)
    assert.equal(await motion(tv), 'clue-scale-in')
    assert.equal(await motion(lead), 'none')
    assert.equal(await lead.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await shot(lead, 'word-mobile')
    await shot(setter, 'word-hint-player')
    await shot(host, 'word-hint-broadcast')
  }
  await advance(host, '정답 제출')
  if (checkHint) {
    await show(tv.getByLabel('이전 힌트').getByText('사과', { exact: true }))
    await show(guessers[0].getByLabel('이전 힌트').getByText('사과', { exact: true }))
    assert.equal(await guessers[0].evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await shot(guessers[0], 'word-guess-player')
  }
  const winner = setter === lead ? guessers[0] : lead
  const other = guessers.find(page => page !== winner)
  await winner.getByLabel('추리한 단어').fill(secret)
  await button(winner, '단어 확정').click()
  await other.getByLabel('추리한 단어').fill('사과')
  await button(other, '단어 확정').click()
  await heading(tv, '추리 결과')
  await show(tv.getByText('정답', { exact: true }))
  if (checkHint) {
    assert.equal(await tv.locator('.word-answer-reveal strong').evaluate(node => getComputedStyle(node).animationName), 'answer-arrive')
    await shot(tv, 'word-answer-broadcast')
  }
}

async function drawFence(page, close) {
  await heading(page, '경계 지도')
  if (!close) {
    await button(page, '이번 문제 기권').click()
    return
  }
  const map = page.getByLabel('울타리 설계 지도')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  const tiles = await map.locator('.land-tile').evaluateAll(items => items.map(item => ({
    clue: item.dataset.fenceClue === undefined ? null : Number(item.dataset.fenceClue),
    score: item.classList.contains('beacon') ? 4 : item.classList.contains('supply') ? 2 : item.classList.contains('waste') ? -3 : 1,
  })))
  const size = Math.sqrt(tiles.length)
  const budget = Number(await page.locator('[data-fence-budget]').getAttribute('data-fence-budget'))
  const h = (r, c) => r * size + c
  const v = (r, c) => size * (size + 1) + r * (size + 1) + c
  let solution
  for (let top = 0; top < size; top++) for (let bottom = top + 1; bottom <= size; bottom++) {
    for (let left = 0; left < size; left++) for (let right = left + 1; right <= size; right++) {
      const perimeter = new Set()
      for (let r = top; r < bottom; r++) { perimeter.add(v(r, left)); perimeter.add(v(r, right)) }
      for (let c = left; c < right; c++) { perimeter.add(h(top, c)); perimeter.add(h(bottom, c)) }
      if (perimeter.size > budget || tiles.some(({ clue }, index) => {
        if (clue === null) return false
        const r = Math.floor(index / size), c = index % size
        return [h(r, c), h(r + 1, c), v(r, c), v(r, c + 1)].filter(edge => perimeter.has(edge)).length !== clue
      })) continue
      const inside = tiles.filter((_, index) => Math.floor(index / size) >= top && Math.floor(index / size) < bottom
        && index % size >= left && index % size < right)
      const points = inside.some(tile => tile.score === 4) ? inside.reduce((n, tile) => n + tile.score, 0) : 0
      if (points > (solution?.points ?? 0)) solution = { perimeter, points }
    }
  }
  assert.ok(solution)
  const firstEdge = map.locator(`[data-edge="${solution.perimeter.values().next().value}"]`)
  await firstEdge.click()
  await button(page, '되돌리기').click()
  assert.equal(await firstEdge.getAttribute('aria-pressed'), 'false')
  for (const edge of solution.perimeter) {
    const target = map.locator(`[data-edge="${edge}"]`)
    if (page.viewportSize().width < 420) await target.tap()
    else await target.click()
  }
  assert.equal(await page.locator('.fence-preview').count(), 0)
  await button(page, '버저 · 설계 확정').click()
}

try {
  const host = await screen()
  if (process.env.CHAMBER_LAUNCHER_URL) {
    await host.goto(process.env.CHAMBER_LAUNCHER_URL)
    await host.locator('[data-game="devilsplan"] .card-main').click()
    await host.waitForURL(`${base}/`)
  } else await host.goto(base)
  await button(host, '시즌 만들기').click()
  await host.getByLabel('닉네임').fill('중계자')
  await host.getByRole('checkbox', { name: /사회자로 진행/ }).check()
  await host.getByRole('dialog').getByRole('button', { name: '시즌 만들기', exact: true }).click()
  await heading(host, '대기실')
  await button(host, '신규 3종').click()
  for (const [index, title] of ['HIT, STAY', '히든워드', '울타리 치기'].entries()) {
    assert.equal(await host.getByLabel(`${index + 1}경기 게임`).locator('option:checked').textContent(), title)
  }
  await host.getByLabel('사회자 공개 범위').selectOption('open')
  await host.getByLabel('3경기 문제 수').fill('1')
  await button(host, '설정 저장').click()
  await show(host.getByText('설정을 저장했습니다.'))
  const code = await host.locator('.invite-box strong').innerText()
  const lead = await contestant(code, '백야', true)
  const rival = await contestant(code, '추격')
  const third = await contestant(code, '도전')
  const tv = await screen(false, 'no-preference')
  const contestants = [lead, rival, third]
  await tv.goto(`${base}/?display=${code}`)
  await heading(tv, '대기실')
  await button(host, '시즌 시작').click()
  await heading(host, '심야 심사실')
  assert.equal(await host.getByRole('dialog').count(), 0)
  await shot(host, 'broadcast-opening')
  await openConsole(host)
  await show(host.getByText('자동 진행 중'))
  await host.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click()

  const names = ['백야', '추격', '도전']
  const activeName = '.felt-seat[data-turn="true"] .felt-seat-name strong'
  async function eachTurn(move) {
    const completed = []
    for (let index = 0; index < contestants.length; index++) {
      await tv.waitForFunction(({ selector, completed }) => {
        const name = document.querySelector(selector)?.textContent
        return name && !completed.includes(name)
      }, { selector: activeName, completed })
      const name = await tv.locator(activeName).innerText()
      await move(contestants[names.indexOf(name)], index)
      completed.push(name)
    }
  }
  async function revealOpenCards() {
    await heading(lead, '공개 카드 선택')
    assert.equal(await tv.getByLabel('내 카드 기록').count(), 0)
    await Promise.all(contestants.map(page => button(page, '2번 카드 공개').click()))
    await heading(tv, '1차 베팅')
    await heading(host, '1차 베팅')
    assert.equal(await tv.getByLabel('공개 카드').getByText('?', { exact: true }).count(), 6)
    assert.equal(await host.getByLabel('공개 카드').getByText('?', { exact: true }).count(), 6)
  }
  await phase(lead, '본 경기')
  await revealOpenCards()
  await eachTurn(async (page, index) => {
    if (index > 0) await button(page, '콜 · 29칩').click()
    else {
      await button(page, '베팅').click()
      await button(page, '최대 29').click()
      await button(page, '베팅 확정').click()
    }
  })
  await heading(tv, 'HIT / STAY')
  await eachTurn(async page => {
    if (page !== lead) return button(page, 'STAY').click()
    await show(button(lead, 'HIT'))
    await shot(lead, 'chamber-expansion-drive')
    await button(lead, 'HIT').click()
    await show(lead.getByLabel('내 카드 기록').locator('.felt-card').nth(3))
    await lead.reload()
    await show(lead.getByLabel('내 카드 기록'))
    assert.equal(await lead.getByLabel('내 카드 기록').locator('.felt-card').count(), 4)
  })
  await button(lead, 'STAY').click()
  await heading(tv, '2차 베팅')
  for (let index = 0; index < contestants.length; index++) {
    const showdown = tv.getByRole('heading', { name: '승부 결과', exact: true })
    await show(showdown.or(tv.locator(activeName)))
    if (await showdown.isVisible()) break
    // An uncontested pot closes the street before its last scheduled player.
    const name = await tv.locator(activeName).innerText()
    const page = contestants[names.indexOf(name)]
    await button(page, page === lead ? '체크' : '포기').click()
    await tv.waitForFunction(({ selector, name }) => document.querySelector(selector)?.textContent !== name, { selector: activeName, name })
    if (await tv.locator('.felt-table').getAttribute('data-drive-stage') === 'ready') break
  }
  await heading(tv, '승부 결과')
  const chips = tv.locator('.showdown-banner')
  await show(chips.getByText('백야 승리', { exact: true }))
  assert.equal(await tv.getByLabel('공개 카드').getByText('탈락', { exact: true }).count(), 2)
  await heading(lead, '경기 결과')
  assert.match(await lead.locator('.result-row.first').innerText(), /백야[\s\S]*\+10\.0/)

  await phase(lead, '다음 경기')
  await phase(lead, '본 경기')
  await chooseEnvelopes(contestants, tv)
  await Promise.all(contestants.map(page => chooseSecret(page, false)))
  for (let round = 1; round <= 2; round++) {
    if (round === 2) await Promise.all(contestants.map(page => chooseSecret(page, true)))
    for (let turn = 0; turn < contestants.length; turn++) {
      await wordTurn(host, tv, contestants, lead, round === 1 && turn === 0)
      if (round !== 2 || turn < contestants.length - 1) await advance(host, '다음 추리')
    }
  }
  await advance(host, '경기 결과')
  await shot(tv, 'broadcast-results')
  await heading(tv, '탈락 발표')
  const loser = await tv.locator('.elimination-person strong').innerText()
  const survivor = loser === '추격' ? third : rival

  await phase(lead, '다음 경기')
  await phase(lead, '본 경기')
  await heading(lead, '경계 지도')
  await shot(lead, 'chamber-expansion-fence')
  assert.equal(await tv.getByLabel('울타리 설계 지도').getByRole('button').count(), 0)
  await Promise.all([drawFence(lead, true), drawFence(survivor, false)])
  await heading(tv, '설계 비교')
  await heading(tv, '백야')
  await shot(tv, 'broadcast-finale')
  await show(tv.getByText(/시즌 승점 30\.0/))
  assert.equal(await lead.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  assert.deepEqual(errors, [])
  console.log('통과: 3종 시즌 진행, 비공개 카드·정답·울타리, 공용 단서, 봉투 추첨, 재접속 및 누적 우승')
} finally {
  await browser.close()
}

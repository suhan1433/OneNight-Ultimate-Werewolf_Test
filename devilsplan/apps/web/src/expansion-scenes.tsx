'use client'

import { useState, type CSSProperties } from 'react'
import { Archive, ArrowRight, Circle, CircleDollarSign, Dices, Flag, Flame, Gauge, Layers, LockKeyhole, RadioTower, ScanLine, Square, Undo2, Zap } from 'lucide-react'
import type { DriveLane, DriveView, HitStayView, LegacyDriveView, FenceBoard, FenceView, GameAction, RoomView, WordView } from '../../../packages/protocol'
import { driveDecks, recoveryCards } from '../../../packages/protocol/catalog'
import { evaluateFence, fenceClueMismatches, horizontal, singleFenceLoop, terrainInfo, vertical } from '../../../packages/protocol/fence'
import { cue, unlockAudio } from './audio'
import { ChallengeFrame, Review, SubmissionState } from './challenge-scenes'
import { driveStageNames } from './copy'
import { useChamber } from './session'
import { WordStage } from './word-stage'

interface ExpansionProps<View> { room: RoomView; game: View; submit: (action: GameAction) => Promise<boolean> }
const laneNames = { steady: '안정 카드', surge: '과충전 카드' } as const
const driveOutcomes = { banked: '확보', overload: '한계 초과', timeout: '시간 초과 · 자동 확보', pass: '기권' } as const

export function DriveScene({ game, ...props }: ExpansionProps<DriveView>) {
  return 'stage' in game ? <HitStayScene {...props} game={game} /> : <LegacyDriveScene {...props} game={game} />
}

const nameOf = (room: RoomView, id: string) => room.roster.find(player => player.id === id)?.name ?? '참가자'

function HitStayScene({ room, game, submit }: ExpansionProps<HitStayView>) {
  const busy = useChamber(state => state.busy)
  const [raise, setRaise] = useState('')
  const [showRaise, setShowRaise] = useState(false)
  const canAct = game.eligible && room.clock.pausedMs === null && !game.result
  const canPlay = canAct && !busy
  const hand = game.hand
  const cards = hand ? [...hand.initial, ...hand.hits] : []
  const me = game.seats.find(seat => seat.playerId === room.viewer.id)
  const total = cards.reduce((sum, card) => sum + card, 0)
  const bet = game.betting
  const amount = Number(raise)
  const over = game.limit !== undefined && total > game.limit
  const ready = game.stage === 'ready' && !game.result
  const winners = game.result?.entries.filter(row => row.winner) ?? []
  const myResult = game.result?.entries.find(row => row.playerId === room.viewer.id)
  const resultTitle = game.result?.split === 'all-bust' ? '전원 한계 초과 · 판돈 균등 분배'
    : game.result?.split === 'tie' ? '무승부 · 판돈 균등 분배' : winners.length === 1 ? `${nameOf(room, winners[0].playerId)} 승리` : ''
  const eliminated = me?.outRound !== undefined
  const introductions = game.stage === 'lots' || game.stage === 'roll'
  const canRaise = Boolean(bet && bet.cap > bet.current)
  function wager(action: GameAction) {
    void submit(action).then(ok => { if (ok) { setShowRaise(false); setRaise('') } })
  }

  return <ChallengeFrame room={room} state={game} className="drive-arena" showSubmissions={false}
    board={<div className="felt-table" data-drive-stage={game.stage}>
      <header className="felt-head">
        <div className="felt-dealer"><span>{game.result ? '쇼다운' : '현재 단계'}</span>
          <h2>{game.result ? '승부 결과' : driveStageNames[game.stage]}</h2>
          {game.lead && <p><span>선</span> {nameOf(room, game.lead)}</p>}
        </div>
        <div className="felt-limit" data-roll={game.stage === 'roll'} data-lots={game.stage === 'lots'}>
          <span>{game.stage === 'lots' ? '추첨 볼' : '한계 숫자'}</span>
          <strong className="mono">{game.stage === 'lots' ? game.leadSeat
            : game.limit ?? <Dices size={33} strokeWidth={1.4} aria-label="주사위" />}</strong>
        </div>
        <dl className="felt-pot">
          <div><dt>{game.result ? '정산 판돈' : '판돈'}</dt><dd className="mono">{game.pot}<small>칩</small></dd></div>
          <div><dt>{game.stage === 'draw' ? '남은 카드' : '기본 베팅'}</dt><dd className="mono">{game.stage === 'draw' ? game.remaining : game.ante ?? 1}<small>{game.stage === 'draw' ? '장' : '칩'}</small></dd></div>
        </dl>
      </header>

      {game.result && <div className="showdown-banner" data-out={eliminated} role="status">
        <div><span>{eliminated ? `${me?.outRound}라운드 탈락` : '판돈 정산'}</span><strong>{resultTitle}</strong></div>
        {me && <b className="mono">{me.chips}<small>칩 보유</small></b>}
        {myResult && myResult.points !== 0 && <strong className="mono" data-loss={myResult.points < 0}>{myResult.points > 0 ? '+' : '−'}{Math.abs(myResult.points)}</strong>}
      </div>}

      {room.viewer.role === 'player' && !game.result && !introductions && <section className="felt-controls" aria-label="내 차례 조작">
        {eliminated ? <p className="felt-wait" role="status">{me?.outRound}라운드에서 칩을 모두 잃었습니다 · 관전 중</p> : hand && <>
          <div className="felt-personal"><div><span>{me?.chips === 0 && !me.folded ? '올인' : '보유 칩'}</span><strong className="mono">{me?.chips}칩</strong></div>
            <p role="status">{ready ? '패 공개 대기' : me?.folded ? '이번 라운드 포기' : canAct
              ? game.stage === 'open-card' ? '카드 한 장을 골라 공개하세요' : '내 차례'
              : room.clock.pausedMs !== null ? '일시정지' : game.turn ? `${nameOf(room, game.turn)} 차례` : '공개 카드 선택 대기'}</p>
            <div data-over={over}><span>내 합계</span><strong className="mono">{total}</strong></div></div>
          <div className="felt-hand" aria-label="내 카드 기록">
            {cards.map((card, index) => hand.open === undefined && game.stage === 'open-card' ?
              <button className="felt-card selectable" type="button" key={index} disabled={!canPlay}
                aria-label={`${index + 1}번 카드 공개`} onClick={() => void submit({ type: 'drive-open', card: index })}><b>{driveCard(card)}</b></button>
              : <span key={index} className="felt-card" data-private={me?.cards[index] === null} data-dealt={index >= 3}>
                <b>{driveCard(card)}</b>{me?.cards[index] === null && <LockKeyhole size={12} aria-label="비공개" />}</span>)}
          </div>
          {canAct && game.stage === 'draw' && <>
            {over && <p className="felt-danger" role="status">한계 초과 · −1 카드로 회복 가능</p>}
            <div className="felt-buttons">
              <button className="button gold" disabled={!canPlay || !game.remaining} onClick={() => void submit({ type: 'drive-hit', choice: 'hit' })}>HIT</button>
              <button className="button outline" disabled={!canPlay} onClick={() => void submit({ type: 'drive-hit', choice: 'stay' })}>STAY</button>
            </div>
          </>}
          {canAct && bet && <>
            <div className="felt-buttons">
              <button className="button gold" disabled={!canPlay} onClick={() => wager({ type: 'drive-bet', choice: 'call' })}>{bet.due ? `콜 · ${bet.due}칩` : '체크'}</button>
              <button className="button outline" disabled={!canPlay || !canRaise} aria-expanded={showRaise}
                onClick={() => { setShowRaise(!showRaise); setRaise(String(bet.current + 1)) }}>{bet.current ? '레이즈' : '베팅'}</button>
              <button className="button subtle" disabled={!canPlay} onClick={() => wager({ type: 'drive-bet', choice: 'fold' })}>포기</button>
            </div>
            {showRaise && canRaise && <form className="felt-raise" onSubmit={event => {
              event.preventDefault()
              if (Number.isInteger(amount) && amount > bet.current && amount <= bet.cap) wager({ type: 'drive-raise', total: amount })
            }}>
              <label>{bet.committed === undefined ? '올릴 누적 베팅액' : '이번 베팅 총액'}
                <input type="number" min={bet.current + 1} max={bet.cap} value={raise}
                  onChange={event => setRaise(event.target.value)} inputMode="numeric" /></label>
              <button className="button outline" type="button" onClick={() => setRaise(String(bet.cap))}>최대 {bet.cap}</button>
              <button className="button gold" disabled={!canPlay || !Number.isInteger(amount) || amount <= bet.current || amount > bet.cap}>베팅 확정</button>
            </form>}
          </>}
        </>}
      </section>}

      <div className="felt-seats" aria-label="공개 카드">
        {game.seats.map(seat => {
          const payout = game.result?.entries.find(row => row.playerId === seat.playerId)
          return <div className="felt-seat" data-turn={seat.playerId === game.turn} data-inactive={seat.folded || seat.outRound !== undefined} key={seat.playerId}>
            <div className="felt-seat-name"><strong>{nameOf(room, seat.playerId)}</strong>{seat.playerId === game.lead && <span>선</span>}</div>
            <small className="mono">{seat.outRound ? '탈락' : seat.folded ? '포기' : seat.chips === 0 ? '올인' : `${seat.chips}칩`}{!game.result && seat.stake > 0 ? ` · ${seat.stake} 베팅` : ''}</small>
            {seat.cards.length > 0 && <div className="felt-public-hand">
              {seat.cards.map((card, index) => <span key={`${index}-${card ?? '?'}`} className="felt-card compact" data-private={card === null} data-reveal={card !== null}>{card === null ? '?' : driveCard(card)}</span>)}
            </div>}
            {payout?.total !== undefined && <p className="felt-payout" data-won={payout.winner}>
              <span>{payout.busted ? '초과 ' : '합 '}{payout.total}</span>
              {payout.payout > 0 && <b className="mono">+{payout.payout}칩</b>}
            </p>}
          </div>
        })}
      </div>
    </div>} />
}

function LegacyDriveScene({ room, game, submit }: ExpansionProps<LegacyDriveView>) {
  const active = useChamber(state => state.busy)
  const locked = Boolean(room.viewer.id && game.submitted.includes(room.viewer.id))
  const canPlay = game.eligible && game.status === 'open' && !locked && !active && room.clock.pausedMs === null
  const ownResult = game.result?.entries.find(row => row.playerId === room.viewer.id)
  const track = ownResult?.track ?? game.track
  const heat = track?.heat ?? game.start
  const used = track?.draws.length ?? 0
  const overload = heat > game.limit
  const renderLane = (lane: DriveLane) => {
    const remaining: number[] = lane === 'surge' && game.recovery ? [...recoveryCards, ...driveDecks[lane]] : [...driveDecks[lane]]
    for (const draw of track?.draws ?? []) {
      if (draw.lane === lane) remaining.splice(remaining.indexOf(draw.value), 1)
    }
    return <div className={`drive-lane ${lane}`} key={lane}>
      <div className="drive-lane-heading">{lane === 'steady' ? <Gauge size={19} /> : <Zap size={19} />}<strong>{laneNames[lane]}</strong>{lane === 'surge' && <span>뽑을 때 +2점</span>}</div>
      <div className="drive-queue" aria-label={`${laneNames[lane]}에 남은 수치`}>{remaining.map((value, index) => <span className="mono" key={index}>{driveCard(value)}</span>)}</div>
      {game.eligible && !game.result && <button className={`button full ${lane === 'steady' ? 'outline' : 'subtle'}`} disabled={!canPlay || !remaining.length} onClick={() => void submit({ type: 'drive', choice: lane })}>HIT · {laneNames[lane]}</button>}
    </div>
  }
  return <ChallengeFrame room={room} state={game}
    board={<>
      <header className="challenge-board-title"><Flame size={17} /><h2>숫자 합계</h2><span className="mono">한계 {game.limit}</span></header>
      <div className={`heat-chamber ${overload ? 'overload' : ''}`}>
        <div className="heat-readout"><span>{track ? '현재 합계' : '시작 수치'}</span><strong className="mono" aria-live="polite">{heat}</strong><small className="mono">/ {game.limit}</small></div>
        <meter aria-label="현재 카드 합계와 상한선" max={game.limit} min={0} low={game.limit * 0.62} high={game.limit * 0.88} optimum={game.start} value={Math.min(heat, game.limit)} />
        <div className="heat-meter-labels"><span>안정 구간</span><span>한계</span></div>
        {overload && <span className="warning-text">{game.recovery && !locked && !game.result ? '한계 초과 · −1 카드를 뽑으면 합계가 내려갑니다' : '한계 초과 · 0점'}</span>}
      </div>
      <div className="drive-lanes">{(['steady', 'surge'] as const).map(renderLane)}</div>
    </>}
    side={<>
      <header className="challenge-board-title"><LockKeyhole size={17} /><h2>{game.result ? '회로 판정' : '확보할 점수'}</h2></header>
      {track && <><div className="drive-score mono">{track.bankable}<small> 점</small></div>
        <div className="value-line"><span>카드 뽑은 횟수</span><strong className="mono">{used} / {game.maxDraws}</strong></div>
        {used > 0 && <div aria-label="내 카드 기록" className="drive-log">{track.draws.map((draw, index) => <span key={index} className={draw.lane}>{laneNames[draw.lane]} <b className="mono">{driveCard(draw.value)}</b></span>)}</div>}
      </>}
      {canPlay && <button className="button gold full" onClick={() => void submit({ type: 'drive', choice: 'bank' })}><LockKeyhole size={16} /> STAY · 점수 확보</button>}
      {!canPlay && !game.result && <SubmissionState room={room} state={game} />}
      {game.result && <Review room={room} label="참가자 기록" entries={game.result.entries.map(row => ({
        ...row, answer: `${driveOutcomes[row.outcome]} · 최종 합 ${row.track.heat} · 카드 ${row.track.draws.length}장`,
      }))} />}
      {!game.result && game.review && Object.keys(game.review).length > 0 && <div className="open-submissions"><h3>카드 상태</h3>{Object.entries(game.review).map(([id, row]) => <p key={id}>{room.roster.find(player => player.id === id)?.name} · 합 {row.heat} · {row.draws.length}장</p>)}</div>}
    </>}
  />
}

function driveCard(value: number) { return value < 0 ? `−${-value}` : `+${value}` }

export function WordScene(props: ExpansionProps<WordView>) {
  return props.game.stage ? <WordStage {...props} /> : <LegacyWordScene {...props} />
}

function LegacyWordScene({ room, game, submit }: ExpansionProps<WordView>) {
  const [choice, setChoice] = useState<number | null>(null)
  const [answer, setAnswer] = useState('')
  const active = useChamber(state => state.busy)
  const canPlay = game.eligible && game.status === 'open' && !game.mine && !active && room.clock.pausedMs === null
  const selected = game.mine?.type === 'word-guess' ? game.mine.candidate : choice
  const remaining = game.hintsLeft ?? 3 - game.hints.length
  const isSetter = Boolean(game.setter && game.setter === room.viewer.id)
  const canHint = (game.setter ? isSetter && game.status === 'open' && !active && room.clock.pausedMs === null : canPlay) && remaining > 0
  return <ChallengeFrame room={room} state={game}
    board={<>
      <header className="challenge-board-title"><Archive size={18} /><h2>단서 기록</h2><span>{game.publicHints ? '공개 단서' : game.category}</span></header>
      {game.setter && <div className="value-line"><span>출제 {game.turn} / {game.turns} · {game.attempt}차 추리</span><strong>{nameOf(room, game.setter)}</strong></div>}
      <ol className="word-hints" aria-label="열린 단서">
        {game.hints.map((hint, index) => <li key={index}><span className="mono">{String(index + 1).padStart(2, '0')}</span>
          <div className="word-hint-body"><p>{hint}</p>{game.semanticHints?.[index] && <div className="semantic-hint">
            <b>{game.semanticHints[index].term}</b>
            <span title="단서와 정답의 임베딩 벡터를 비교한 코사인입니다. 확률이나 승점으로 환산하지 않습니다.">유사도 <strong className="mono">{game.semanticHints[index].cosine.toFixed(3)}</strong></span>
          </div>}</div>
        </li>)}
        {game.hintCutoff && <li className="sealed-hint"><LockKeyhole size={15} /><p>유사도 95% 도달 · 단서 공개 종료</p></li>}
        {remaining > 0 && !game.result && <li className="sealed-hint"><LockKeyhole size={15} /><p>봉인된 단서 {remaining}개</p></li>}
      </ol>
      <div className="word-rule-chip"><span>정답 보상</span><strong className="mono">{game.reward}점</strong></div>
      {game.result?.word && <div className="word-answer"><span>정답</span><strong>{game.result.word}</strong><p>{game.result.explanation}</p></div>}
    </>}
    side={<>
      <header className="challenge-board-title"><ScanLine size={18} /><h2>{isSetter ? '내 출제 차례' : game.directInput ? '정답 입력' : '후보 단어'}</h2></header>
      {isSetter ? <p className="fineprint">아무도 맞히지 못하면 이번 추리에서 {(game.attempt ?? 1) * game.reward}점을 얻습니다.</p> : game.directInput ? <form className="word-entry" onSubmit={event => {
        event.preventDefault()
        if (canPlay && answer.trim()) void submit({ type: 'word-text', text: answer })
      }}><label>추리한 단어<input value={game.mine?.type === 'word-text' ? game.mine.text : answer} disabled={!canPlay} maxLength={40}
        autoComplete="off" spellCheck={false} enterKeyHint="done" placeholder={game.dictionaryAnswers ? '명사를 입력하세요' : '단어를 직접 입력하세요'} onChange={event => setAnswer(event.target.value)} /></label>
        {canPlay && <button type="submit" className="button gold full" disabled={!answer.trim()}><LockKeyhole size={16} /> 단어 확정</button>}
      </form> : <div className="word-options" aria-label="후보 단어 선택">
        {game.words.map((word, index) => <button type="button" key={word} className={`word-choice ${selected === index ? 'selected' : ''} ${game.result?.word === word ? 'solution' : ''}`} aria-pressed={selected === index} disabled={!canPlay} onClick={() => { unlockAudio(); cue('tap'); setChoice(index) }}><span className="mono">{String(index + 1).padStart(2, '0')}</span><b>{word}</b></button>)}
      </div>}
      {canPlay && !game.directInput && <button className="button gold full" disabled={selected === null} onClick={() => { if (selected !== null) void submit({ type: 'word-guess', candidate: selected }) }}><LockKeyhole size={16} /> 단어 확정</button>}
      {canHint && <button className="button outline full" onClick={() => void submit({ type: 'word-hint' })}><ArrowRight size={16} /> 다음 단서 열기{!game.directInput && ' · 보상 −2'}</button>}
      {!canPlay && !isSetter && !game.result && <SubmissionState room={room} state={game} />}
      {game.result && !game.result.word && <p className="fineprint">정답자가 없어 다음 추리로 넘어갑니다.</p>}
      {game.result && <Review room={room} label="추리 결과" entries={game.result.entries.map(row => ({
        ...row, answer: row.playerId === game.setter ? '출제자' : row.guess && [row.guess, row.cosine === undefined ? undefined : `유사도 ${row.cosine.toFixed(3)}`,
          game.publicHints ? undefined : `단서 ${row.hintCount}개`].filter(Boolean).join(' · '),
      }))} />}
      {!game.result && game.openedByPlayer && Object.keys(game.openedByPlayer).length > 0 && <div className="open-submissions"><h3>참가자별 단서</h3>{Object.entries(game.openedByPlayer).map(([id, count]) => <p key={id}>{room.roster.find(player => player.id === id)?.name} · {count}개</p>)}</div>}
    </>}
  />
}

const terrainIcons = { field: Circle, beacon: RadioTower, supply: Square, waste: Flag }
function FenceMap({ board, selected, toggle, regions, valid }: {
  board: FenceBoard; selected: number[]; toggle?: (edge: number) => void
  regions: ReturnType<typeof evaluateFence>['regions']; valid: boolean
}) {
  const cells = []
  const size = board.size
  const clues = new Map(board.clues?.map(({ cell, edges }) => [cell, edges]))
  const regionByCell = new Map(regions.flatMap(region => region.cells.map(cell => [cell, region] as const)))
  const fences = new Set(selected)
  for (let row = 0; row <= size * 2; row++) {
    for (let col = 0; col <= size * 2; col++) {
      const key = row * (size * 2 + 1) + col
      if (row % 2 === 0 && col % 2 === 0) {
        cells.push(<span key={key} className="fence-node" aria-hidden="true" />)
      } else if (row % 2 && col % 2) {
        const index = ((row - 1) / 2) * size + (col - 1) / 2
        const terrain = board.terrain[index]
        const region = regionByCell.get(index)
        const info = terrainInfo[terrain]
        const Mark = terrainIcons[terrain]
        const clue = clues.get(index)
        const label = `${info.name}, ${info.points}점${clue === undefined ? '' : `, 울타리 ${clue}개 필요`}`
        cells.push(<span key={key} className={`land-tile ${terrain} ${valid && region?.powered ? 'claimed' : region ? 'closed' : ''}`} role="img" aria-label={label} data-fence-clue={clue}>
          {clue === undefined ? <Mark size={17} /> : <><strong className="fence-clue mono">{clue}</strong><Mark className="clue-terrain" size={10} /></>}
        </span>)
      } else {
        const flat = row % 2 === 0
        const r = Math.floor(row / 2)
        const c = Math.floor(col / 2)
        const edge = flat ? horizontal(size, r, c) : vertical(size, r, c)
        const cls = `fence-edge ${flat ? 'horizontal' : 'vertical'} ${fences.has(edge) ? 'placed' : ''}`
        cells.push(toggle
          ? <button className={cls} type="button" key={key} data-edge={edge} aria-pressed={fences.has(edge)}
              aria-label={`${flat ? '가로' : '세로'} 울타리 ${r + 1}행 ${c + 1}열`} onClick={() => toggle(edge)} />
          : <span key={key} className={cls} aria-hidden="true" />)
      }
    }
  }
  return <div className="fence-map" aria-label="울타리 설계 지도" style={{ '--map-size': size } as CSSProperties}>{cells}</div>
}

export function FenceScene({ room, game, submit }: ExpansionProps<FenceView>) {
  const [edges, setEdges] = useState<number[]>([])
  const [history, setHistory] = useState<number[][]>([])
  const [focus, setFocus] = useState<string | null>(null)
  const [limitMessage, setLimitMessage] = useState(false)
  const active = useChamber(state => state.busy)
  const canPlay = game.eligible && game.status === 'open' && !game.mine && !active && room.clock.pausedMs === null
  const published = game.result?.entries.find(row => row.playerId === (focus ?? room.viewer.id))?.edges
  const reviewed = focus ? game.submissions?.[focus] : undefined
  const selected = published ?? (reviewed?.type === 'fence' ? reviewed.edges : undefined) ?? (game.mine?.type === 'fence' ? game.mine.edges : game.eligible ? edges : [])
  const { points, regions } = evaluateFence(game.board, selected)
  const closed = !game.board.singleLoop || singleFenceLoop(game.board.size, selected)
  const mismatches = fenceClueMismatches(game.board, selected).length
  const valid = closed && mismatches === 0
  const left = game.board.budget - selected.length
  const showAssessment = !game.board.singleAttempt || Boolean(game.result)
  function edit(next: number[]) {
    setHistory(previous => [...previous, edges])
    setEdges(next)
    setLimitMessage(false)
    unlockAudio()
    cue('tap')
  }
  function toggle(edge: number) {
    if (edges.includes(edge)) edit(edges.filter(index => index !== edge))
    else if (edges.length === game.board.budget) setLimitMessage(true)
    else edit([...edges, edge])
  }
  function undo() {
    const last = history.at(-1)
    if (!last) return
    setEdges(last)
    setHistory(history.slice(0, -1))
    setLimitMessage(false)
  }
  return <ChallengeFrame room={room} state={game}
    board={<><header className="challenge-board-title"><Layers size={18} /><h2>경계 지도</h2><span className="mono" data-fence-budget={game.board.budget}>{game.eligible ? `남은 울타리 ${left} / ${game.board.budget}` : `${game.board.size}×${game.board.size}`}</span></header>
      <FenceMap board={game.board} selected={selected} toggle={canPlay ? toggle : undefined}
        regions={showAssessment ? regions : []} valid={showAssessment && valid} />
      <div className="terrain-legend">{Object.entries(terrainInfo).map(([id, info]) => {
        const Mark = terrainIcons[id as keyof typeof terrainIcons]
        return <span className={id} key={id}><Mark size={13} />{info.name} <b className="mono">{info.points > 0 ? '+' : ''}{info.points}</b></span>
      })}</div></>}
    footer={canPlay && <>
      {limitMessage && <p className="warning-text" role="status">울타리 예산을 모두 썼습니다.</p>}
      <div className="fence-actions">
        <button className="button subtle" disabled={!history.length} onClick={undo}><Undo2 size={17} /> 되돌리기</button>
        <button className="button gold" disabled={!edges.length || (!game.board.singleAttempt && !valid)} onClick={() => void submit({ type: 'fence', edges })}><LockKeyhole size={16} /> {game.board.singleAttempt ? '버저 · 설계 확정' : '설계 제출'}</button>
      </div>
      <div className="fence-secondary">
        {game.board.singleAttempt && <p className="fineprint">버저는 한 번만 누를 수 있습니다.</p>}
        <div className="action-row"><button className="text-button" disabled={!edges.length} onClick={() => edit([])}>초기화</button>
          <button className="text-button" onClick={() => void submit({ type: 'pass' })}>이번 문제 기권</button></div>
      </div>
    </>}
    side={(!canPlay || showAssessment) && <><header className="challenge-board-title"><Flag size={17} /><h2>구획 판정</h2></header>
      {showAssessment && <div className="fence-preview"><span>{game.result ? '표시된 설계 점수' : '예상 점수'}</span><strong className="mono">{points}</strong></div>}
      <div className="value-line"><span>남은 울타리</span><strong className="mono">{left} / {game.board.budget}</strong></div>
      {showAssessment && <div className="value-line"><span>관측탑이 있는 폐쇄 구역</span><strong className="mono">{regions.filter(region => region.powered).length}</strong></div>}
      {canPlay && showAssessment && !!game.board.clues?.length && <div className="value-line"><span>충족한 숫자 단서</span><strong className="mono">{game.board.clues.length - mismatches} / {game.board.clues.length}</strong></div>}
      {!canPlay && !game.result && <SubmissionState room={room} state={game} />}
      {game.result && <div className="challenge-review"><h3>설계 비교</h3>{game.result.entries.map(row => <button type="button" className={`review-row ${row.points ? 'has-score' : ''}`} key={row.playerId} aria-pressed={row.playerId === (focus ?? room.viewer.id)} onClick={() => setFocus(row.playerId)}><div><strong>{room.roster.find(player => player.id === row.playerId)?.name ?? '참가자'}</strong><small>{row.rank !== undefined && `${row.rank}위 · `}{row.edges ? `울타리 ${row.edges.length}개` : '미제출'}</small></div><b className="mono">+{row.points}</b></button>)}</div>}
      {!game.result && game.submissions && Object.keys(game.submissions).length > 0 && <div className="open-submissions"><h3>비공개 설계</h3>{Object.entries(game.submissions).map(([id, action]) => <button className="button subtle full" type="button" key={id} onClick={() => setFocus(id)}>{room.roster.find(player => player.id === id)?.name} · {action.type === 'fence' ? `${action.edges.length}개` : '기권'}</button>)}</div>}
    </>}
  />
}

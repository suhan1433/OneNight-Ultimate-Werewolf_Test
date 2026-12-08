'use client'

import { useState, type CSSProperties, type ReactNode } from 'react'
import { AudioLines, Binary, Check, Eye, Fingerprint, Hourglass, KeyRound, LockKeyhole, ScanLine, Undo2 } from 'lucide-react'
import { type CodeClue, type CodeView, type GameAction, type GameView, type MemoryView, type PuzzleView, type RoomView } from '../../../packages/protocol'
import { games, glyphs } from '../../../packages/protocol/catalog'
import { cue } from './audio'
import { Clock } from './scenes'
import { useChamber } from './session'

type Submit = (action: GameAction) => Promise<boolean>
const letters = ['A', 'B', 'C', 'D', 'E']
const playerName = (room: RoomView, id: string) => room.roster.find(player => player.id === id)?.name ?? '참가자'

export function ChallengeFrame({ room, board, side, footer, state, className = '', showSubmissions = true }: { room: RoomView; board: ReactNode; side?: ReactNode; footer?: ReactNode; className?: string; showSubmissions?: boolean; state: Exclude<GameView, PuzzleView> }) {
  const labels = room.duel ? '결판'
      : state.kind === 'limit-drive' && 'stage' in state && state.survival ? `${state.round}라운드 · ${state.seats.filter(seat => !seat.outRound).length}명 생존`
        : `${state.kind === 'word-trace' && (state.setter || state.stage) ? '라운드' : state.kind === 'limit-drive' && 'stage' in state ? '패' : '문제'} ${state.round} / ${state.rounds}`
  const participants = room.roster.filter(player => !player.eliminated && (!room.duel || room.duel.players.includes(player.id)))
  const individual = room.viewer.role === 'player' && participants.some(player => player.id === room.viewer.id)
  return <section className={`panel challenge ${state.kind} ${className}`} aria-label={games[state.kind].name}>
    <header className="challenge-hero">
      <div><p className="eyebrow">{labels}</p><h1>{games[state.kind].name}</h1></div>
      <Clock room={room} />
    </header>
    <div className="challenge-layout"><div className="challenge-board">{board}</div>{side && <div className="challenge-side">{side}</div>}</div>
    {footer && <div className="challenge-actions">{footer}</div>}
    {showSubmissions && !individual && state.status !== 'observation' && <div className="submission-strip" aria-label="참가자 제출 현황">
      {participants.map(player => <span key={player.id} className={state.submitted.includes(player.id) ? 'submitted' : ''}>
        {state.kind === 'word-trace' && state.setter === player.id ? '출제 · '
          : state.submitted.includes(player.id) ? <Check size={13} /> : <Hourglass size={12} />}{player.name}
      </span>)}
    </div>}
  </section>
}
export function SubmissionState({ room, state }: { room: RoomView; state: Exclude<GameView, PuzzleView> }) {
  if (room.viewer.id && state.submitted.includes(room.viewer.id)) return <p className="locked" role="status"><LockKeyhole size={16} /> 제출이 잠겼습니다</p>
  if (room.clock.pausedMs !== null) return <p className="fineprint" role="status">타이머가 일시정지되었습니다.</p>
  return <p className="fineprint">참가자들의 제출을 기다리고 있습니다.</p>
}
export function Review({ room, entries, label }: { room: RoomView; entries: { playerId: string; points: number; answer?: string }[]; label: string }) {
  return <div className="challenge-review">
    <h3>{label}</h3>
    {entries.map(entry => <div className={`review-row ${entry.points ? 'has-score' : ''}`} key={entry.playerId}>
      <div><strong>{playerName(room, entry.playerId)}</strong><small>{entry.answer ?? '미제출'}</small></div>
      <b className="mono">{entry.points >= 0 ? '+' : '−'}{Math.abs(entry.points)}</b>
    </div>)}
  </div>
}
function PrivateReview({ room, state }: { room: RoomView; state: CodeView | MemoryView }) {
  if (!state.submissions || !Object.keys(state.submissions).length) return null
  return <div className="open-submissions">
    <h3>제출 세부 정보</h3>
    {Object.entries(state.submissions).map(([id, action]) => <p key={id}>{playerName(room, id)} · {
      action.type === 'code' ? action.digits.join(' ') : action.type === 'recall'
        ? action.values.map(value => value === null ? '–' : glyphs[value].name).join(' · ') : '기권'
    }</p>)}
  </div>
}
function clueLabel(clue: CodeClue) {
  switch (clue.type) {
    case 'parity': return `${letters[clue.at]}는 ${clue.even ? '짝수' : '홀수'}`
    case 'sum': return `${letters[clue.a]} + ${letters[clue.b]} = ${clue.value}`
    case 'difference': return `${letters[clue.a]} − ${letters[clue.b]} = ${clue.value}`
    case 'greater': return `${letters[clue.a]} > ${letters[clue.b]}`
    case 'in': return `${clue.value} 포함`
    case 'out': return `${clue.value} 제외`
  }
}

export function CodeScene({ room, game, submit }: { room: RoomView; game: CodeView; submit: Submit }) {
  const [digits, setDigits] = useState<(number | null)[]>(() => Array(game.slots).fill(null))
  const [active, setActive] = useState(0)
  const [passing, setPassing] = useState(false)
  const busy = useChamber(state => state.busy)
  const editable = game.eligible && game.status === 'open' && !game.mine && room.clock.pausedMs === null && !busy
  const submitted = game.mine?.type === 'code' ? game.mine.digits : undefined
  const displayed = game.result?.answer ?? submitted ?? (game.eligible ? digits : Array(game.slots).fill(null))
  const filled = digits.every(digit => digit !== null)

  function insert(digit: number) {
    if (!editable || digit < 1 || digit > game.maxDigit) return
    const next = digits.map((value, index) => index === active ? digit : value === digit ? null : value)
    setDigits(next)
    const following = Array.from({ length: game.slots }, (_, i) => (active + i + 1) % game.slots).find(index => next[index] === null)
    if (following !== undefined) setActive(following)
    cue('tap')
  }
  function erase() { if (editable) setDigits(previous => previous.map((value, index) => index === active ? null : value)) }

  return <ChallengeFrame room={room} state={game}
    board={<><header className="challenge-board-title"><Binary size={18} /><h2>공개 단서</h2><span className="mono">1–{game.maxDigit}</span></header>
      <div className="clue-list">{game.clues.map((clue, index) => <div className="clue-tile" key={index} data-clue={JSON.stringify(clue)}>
        <span aria-hidden="true" className="clue-wire" /><strong>{clueLabel(clue)}</strong>
      </div>)}</div></>}
    side={<><header className="challenge-board-title"><KeyRound size={17} /><h2>{game.result ? '복원된 코드' : '코드 입력'}</h2></header>
      <div className="code-input" onKeyDown={event => {
        if (/^[1-8]$/.test(event.key)) { event.preventDefault(); insert(Number(event.key)) }
        if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); erase() }
      }}>
        <div className="code-slots" aria-label="코드 자리" style={{ '--slots': game.slots } as CSSProperties}>
          {displayed.map((digit, index) => <button key={index} type="button" className={`cipher-slot ${editable && index === active ? 'active' : ''} ${game.result ? 'correct' : ''}`} disabled={!editable} aria-label={`${letters[index]} 자리 ${digit ?? '비어 있음'}`} aria-pressed={editable && index === active} onClick={() => setActive(index)}>
            <small>{letters[index]}</small><strong>{digit ?? '·'}</strong>
          </button>)}
        </div>
        {editable && <div className="cipher-keys" aria-label="숫자판">
          {Array.from({ length: game.maxDigit }, (_, index) => <button type="button" className={digits.includes(index + 1) ? 'used' : ''} key={index} onClick={() => insert(index + 1)}>{index + 1}</button>)}
          <button type="button" aria-label="자리 지우기" onClick={erase}><Undo2 size={17} /></button>
        </div>}
      </div>
      {editable ? <>
        <button className="button gold full" disabled={!filled} onClick={() => { if (filled) void submit({ type: 'code', digits: digits.filter((digit): digit is number => digit !== null) }) }}><LockKeyhole size={16} /> 코드 제출</button>
        <button className="button subtle full" onClick={() => { if (passing) void submit({ type: 'pass' }); else setPassing(true) }}>{passing ? '기권 확정' : '이번 문제 기권'}</button>
      </> : !game.result && <SubmissionState room={room} state={game} />}
      {game.result && <Review room={room} entries={game.result.entries.map(entry => ({ ...entry, answer: entry.digits?.join(' ') }))} label="코드 판정" />}
      <PrivateReview room={room} state={game} />
    </>}
  />
}

function Glyph({ value }: { value: number }) {
  const glyph = glyphs[value]
  return <span className="glyph" role="img" style={{ '--glyph-color': glyph.color } as CSSProperties} aria-label={glyph.name}>{glyph.mark}</span>
}

export function EchoScene({ room, game, submit }: { room: RoomView; game: MemoryView; submit: Submit }) {
  const prompts = game.prompts ?? []
  const [answers, setAnswers] = useState<(number | null)[]>(() => prompts.map(() => null))
  const [active, setActive] = useState(0)
  const busy = useChamber(state => state.busy)
  const observing = game.status === 'observation'
  const editable = game.eligible && game.status === 'open' && !game.mine && room.clock.pausedMs === null && !busy
  const submitted = game.mine?.type === 'recall' ? game.mine.values : undefined
  const current = game.result?.answer ?? submitted ?? answers

  function insert(glyph: number | null) {
    if (!editable) return
    const next = answers.map((value, index) => index === active ? glyph : value)
    setAnswers(next)
    if (glyph !== null) {
      const following = Array.from({ length: prompts.length }, (_, index) => (active + index + 1) % prompts.length).find(index => next[index] === null)
      if (following !== undefined) setActive(following)
    }
    cue('tap')
  }

  return <ChallengeFrame room={room} state={game}
    board={<><header className="challenge-board-title"><ScanLine size={18} /><h2>{observing ? '관찰 기록판' : '기록 복원'}</h2><span className="mono">{game.layout}칸</span></header>
      <div className="archive-tiles" aria-label="기록판" style={{ '--columns': game.layout === 12 ? 4 : 3 } as CSSProperties}>
        {Array.from({ length: game.layout }, (_, cell) => {
          const asked = prompts.indexOf(cell)
          const value = observing ? game.visible?.[cell] : asked >= 0 ? current[asked] : undefined
          const contents = <><small>{String(cell + 1).padStart(2, '0')}</small>{value === undefined || value === null ? <span aria-hidden="true">{asked >= 0 ? '?' : '·'}</span> : <Glyph value={value} />}</>
          return editable && asked >= 0
            ? <button key={cell} className={`archive-tile asked ${active === asked ? 'active' : ''}`} aria-label={`${cell + 1}번 위치`} aria-pressed={active === asked} onClick={() => setActive(asked)}>{contents}</button>
            : <div key={cell} className={`archive-tile ${asked >= 0 ? 'asked' : ''} ${observing ? 'lit' : ''}`} data-symbol={observing ? value : undefined}>{contents}</div>
        })}
      </div></>}
    side={observing ? <div className="observation-note"><Eye size={28} /><h2>지금 기억하세요</h2><p>질문 위치는 기록판이 꺼지면 공개됩니다. 각 칸의 문양과 번호를 함께 기억하세요.</p></div>
      : <><header className="challenge-board-title"><Fingerprint size={18} /><h2>{game.result ? '정답 문양' : '문양 선택'}</h2></header>
        {editable && <>
          <p className="fineprint"><strong>{prompts[active] + 1}번 위치</strong>에 있던 문양을 고르세요.</p>
          <div className="glyph-palette" aria-label="문양 선택판">{glyphs.slice(0, game.glyphCount).map((glyph, index) => <button type="button" key={glyph.name} aria-label={glyph.name} onClick={() => insert(index)}><Glyph value={index} /></button>)}</div>
          <button className="button gold full" disabled={answers.every(value => value === null)} onClick={() => void submit({ type: 'recall', values: answers })}><AudioLines size={16} /> 기록 제출</button>
          <div className="action-row"><button className="button subtle" onClick={() => insert(null)}><Undo2 size={14} /> 칸 지우기</button><button className="button subtle" onClick={() => void submit({ type: 'pass' })}>빈 기록 제출</button></div>
        </>}
        {!editable && !game.result && <SubmissionState room={room} state={game} />}
        {game.result && <Review room={room} label="복원 판정" entries={game.result.entries.map(entry => ({
          ...entry, answer: entry.values?.map(value => value === null ? '–' : glyphs[value].name).join(' · '),
        }))} />}
        <PrivateReview room={room} state={game} />
      </>}
  />
}

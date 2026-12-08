'use client'

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowRight, Check, CircleDollarSign, Crosshair, Flag, Grid2X2, Hourglass, LockKeyhole, Medal, RotateCcw, Timer, Trophy } from 'lucide-react'
import { motion, useReducedMotion, type Variants } from 'framer-motion'
import { boardSelection, roomEpisodes, type Board, type Control, type GameAction, type PuzzleView, type Rect, type RoomView } from '../../../packages/protocol'
import { games } from '../../../packages/protocol/catalog'
import { cue, unlockAudio } from './audio'
import { broadcast, levels, verdicts } from './copy'
import { Avatar } from './lobby'
import { useChamber } from './session'

type Submit = (action: GameAction) => Promise<boolean>
type Command = (command: Control) => void
const nameOf = (room: RoomView, id: string) => room.roster.find(player => player.id === id)?.name ?? '참가자'
const epNumber = (room: RoomView) => String(room.episode + 1).padStart(2, '0')
const fade: Variants = { hidden: { opacity: 0, y: 12 }, visible: { opacity: 1, y: 0 } }

export function Clock({ room, sound = true }: { room: RoomView; sound?: boolean }) {
  const [now, setNow] = useState(room.serverNow)
  const lastCue = useRef<number | null>(null)
  const { deadline, pausedMs } = room.clock
  useEffect(() => {
    const start = performance.now()
    const update = () => setNow(room.serverNow + performance.now() - start)
    update()
    const timer = window.setInterval(update, 120)
    return () => window.clearInterval(timer)
  }, [room.serverNow])
  const seconds = Math.max(0, Math.ceil((pausedMs ?? ((deadline ?? now) - now)) / 1000))
  const urgent = room.phase === 'PLAY' && room.game?.status === 'open' && seconds <= 8 && pausedMs === null
  useEffect(() => {
    if (sound && room.viewer.role !== 'display' && room.viewer.role !== 'spectator' && urgent && seconds <= 3 && seconds > 0 && lastCue.current !== seconds) cue('danger')
    lastCue.current = seconds
  }, [urgent, seconds, sound, room.viewer.role])
  if (deadline === null && pausedMs === null) return null
  return <div className={`timer ${urgent ? 'urgent' : ''}`} role="timer" aria-label={pausedMs === null ? `남은 시간 ${seconds}초` : '타이머 일시정지'}><Timer size={17} /><span className="mono">{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</span>{pausedMs !== null && <small>일시정지</small>}</div>
}

function Stage({ label, title, copy, children, variant = '' }: { label: string; title: string; copy?: string; children?: ReactNode; variant?: string }) {
  return <section className={`cinema-stage ${variant}`}>
    <div className="stage-content"><p className="eyebrow">{label}</p><h1>{title}</h1>{copy && <p className="stage-copy">{copy}</p>}{children}</div>
  </section>
}

export function Intro({ room }: { room: RoomView }) {
  const systemReduced = useReducedMotion()
  const userReduced = useChamber(state => state.preferences.reduced)
  const reduced = systemReduced || userReduced
  return <Stage label="OPENING · 참가자 입장" title="심야 심사실" copy="지금부터 모든 선택이 기록됩니다." variant="with-portal">
    <div className="intro-roster">{room.roster.map((player, index) => <motion.div initial={reduced ? false : 'hidden'} animate="visible" variants={fade} transition={{ delay: reduced ? 0 : Math.min(index * 0.12, 1.2) }} className="intro-person" key={player.id}><Avatar name={player.name} bot={player.bot} /><span>{player.name}</span></motion.div>)}</div>
  </Stage>
}

export function BroadcastLobby({ room }: { room: RoomView }) {
  return <Stage label="참가자 입장" title="대기실" variant="with-portal waiting-stage" copy={`입장 코드 ${room.code}`}>
    <div className="intro-roster">{room.roster.map(player => <div className="intro-person" key={player.id}>
      <Avatar name={player.name} bot={player.bot} /><span>{player.name}</span>
    </div>)}</div>
  </Stage>
}

function usePick(board: Board) {
  const [first, setFirst] = useState<number | null>(null)
  const [rect, setRect] = useState<Rect | null>(null)
  const selection = rect ? boardSelection(board, rect) : null
  const clear = () => { setFirst(null); setRect(null) }
  function choose(cell: number) {
    unlockAudio()
    cue('tap')
    if (first === null || rect) { setFirst(cell); setRect(null) }
    else setRect([first, cell])
  }
  function drag(start: number, end: number) {
    unlockAudio()
    cue('tap')
    setFirst(start)
    setRect([start, end])
  }
  return { first, rect, selection, clear, choose, drag }
}

function BoardGrid({ board, selected = [], anchor, choose, drag }: {
  board: Board; selected?: number[]; anchor?: number | null; choose?: (cell: number) => void; drag?: (start: number, end: number) => void
}) {
  const startCell = useRef<number | null>(null)
  const suppressClick = useRef(false)
  const [preview, setPreview] = useState<Rect | null>(null)

  function pointedCell(grid: HTMLDivElement, x: number, y: number) {
    const cell = document.elementFromPoint(x, y)?.closest('button[data-cell]')
    return cell instanceof HTMLButtonElement && grid.contains(cell) ? Number(cell.dataset.cell) : null
  }
  const shown = preview ? boardSelection(board, preview).cells : selected
  return <div className={`board-grid ${drag ? 'allows-drag' : ''}`} style={{ '--grid-size': board.size } as CSSProperties} aria-label="숫자 격자"
    onPointerDown={event => {
      startCell.current = drag && event.button === 0 ? pointedCell(event.currentTarget, event.clientX, event.clientY) : null
      suppressClick.current = false
    }}
    onPointerMove={event => {
      if (!drag || startCell.current === null || !event.buttons) return
      const cell = pointedCell(event.currentTarget, event.clientX, event.clientY)
      setPreview(cell === null || cell === startCell.current ? null : [startCell.current, cell])
    }}
    onPointerUp={event => {
      const start = startCell.current
      const end = pointedCell(event.currentTarget, event.clientX, event.clientY)
      startCell.current = null
      setPreview(null)
      if (drag && start !== null && end !== null && end !== start) {
        suppressClick.current = true
        drag(start, end)
      }
    }}
    onPointerCancel={() => { startCell.current = null; setPreview(null) }}
    onPointerLeave={event => { if (event.pointerType === 'mouse') { startCell.current = null; setPreview(null) } }}>
    {board.values.map((value, cell) => {
      const sealed = board.sealed?.includes(cell)
      const base = `board-cell ${shown.includes(cell) ? 'picked' : ''} ${anchor === cell ? 'anchor' : ''} ${value === 0 ? 'zero' : ''} ${sealed ? 'sealed' : ''}`
      const content = sealed ? <LockKeyhole size={16} /> : value
      return choose && !sealed
        ? <button key={cell} type="button" data-cell={cell} className={base} aria-label={`${Math.floor(cell / board.size) + 1}행 ${cell % board.size + 1}열 값 ${value}`} aria-pressed={shown.includes(cell) || anchor === cell} onClick={event => { if (!suppressClick.current || event.detail === 0) choose(cell); suppressClick.current = false }}>{content}</button>
        : <span key={cell} className={base} aria-label={sealed ? '봉인 칸' : undefined}>{content}</span>
    })}
  </div>
}

function PuzzleHeader({ room }: { room: RoomView }) {
  const game = room.game
  return <header className="puzzle-header">
    <div><p className="eyebrow">{room.duel?.reason === 'cutoff' ? '생존 데스매치' : room.duel ? '우승 결판'
      : `문제 ${game?.round} / ${game?.rounds}`}</p>
      <h1>격자 경매</h1></div><Clock room={room} />
  </header>
}

export function Play({ room, game, submit }: { room: RoomView; game: PuzzleView; submit: Submit }) {
  const pick = usePick(game.board)
  const [bid, setBid] = useState(0)
  const [highlight, setHighlight] = useState<string | null>(null)
  const busy = useChamber(state => state.busy)
  const mine = game.mine?.type === 'claim' ? game.mine.rect : null
  const isOpen = game.status === 'open'
  const locked = Boolean(room.viewer.id && game.submitted.includes(room.viewer.id))
  const canPlay = game.chips !== undefined && isOpen && !locked && room.clock.pausedMs === null
  const ownSelection = mine ? boardSelection(game.board, mine) : pick.selection
  const activeClaim = game.claims?.find(claim => claim.playerId === highlight)?.rect
  const selected = activeClaim ? boardSelection(game.board, activeClaim) : ownSelection
  const validArea = Boolean(pick.selection && pick.selection.area >= 2 && pick.selection.area <= game.board.limit && !pick.selection.sealed)
  const roster = room.roster.filter(player => !player.eliminated && (!room.duel || room.duel.players.includes(player.id)))
  const [passConfirm, setPassConfirm] = useState(false)

  return <section className="panel puzzle">
    <PuzzleHeader room={room} />
    <div className="puzzle-layout">
      <div className="target-card"><Crosshair size={18} /><span>목표 합</span><strong>{String(game.board.target).padStart(2, '0')}</strong></div>
      <div className="board-wrap">
        <BoardGrid board={game.board} selected={selected?.cells} anchor={isOpen ? pick.first : null} choose={canPlay ? pick.choose : undefined} drag={canPlay ? pick.drag : undefined} />
        <div className="board-footer"><Grid2X2 size={15} /> {canPlay ? '두 모서리 탭 또는 드래그' : `${game.board.size} × ${game.board.size}`} <span>영역 2–{game.board.limit}칸</span></div>
      </div>
      <div className="puzzle-controls">
        {!isOpen ? <section className="claim-list" aria-label="입찰 결과">
          <h3>입찰 공개</h3>
          {game.claims?.map(claim => <button type="button" className={`claim-row ${claim.verdict} ${claim.playerId === highlight ? 'highlight' : ''}`} key={claim.playerId} onClick={() => setHighlight(highlight === claim.playerId ? null : claim.playerId)}>
            <span><strong>{nameOf(room, claim.playerId)}</strong><small>{verdicts[claim.verdict]} {claim.rect && `· ${claim.bid}칩`}</small></span><b className="mono">{claim.verdict === 'won' ? `+${claim.area}` : '0'}</b>
          </button>)}
        </section> : <>
          {game.chips !== undefined && <div className="value-line"><span><CircleDollarSign size={15} /> 보유 칩</span><strong className="mono">{game.chips}</strong></div>}
          {game.chips !== undefined && <div className="value-line"><span>선택 합계 · 면적</span><strong className={`mono ${selected?.total === game.board.target ? 'valid' : ''}`}>{selected ? `${selected.total} / ${selected.area}칸` : '–'}</strong></div>}
          {canPlay && <>
            <div className="bid-box"><label htmlFor="bid">입찰 칩 <b className="mono">{bid}</b></label><input id="bid" type="range" min={0} max={game.chips ?? 0} value={bid} disabled={!game.chips} onChange={event => setBid(Number(event.target.value))} /><div className="bid-ends"><span>0</span><span>{game.chips}</span></div></div>
            <button className="button gold full" disabled={!validArea || busy} onClick={() => { if (pick.rect) void submit({ type: 'claim', rect: pick.rect, bid }) }}><LockKeyhole size={16} /> 비공개 제출</button>
            <div className="action-row"><button className="button subtle" onClick={pick.clear}><RotateCcw size={14} /> 초기화</button><button className="button subtle" disabled={busy} onClick={() => { if (passConfirm) void submit({ type: 'pass' }); else setPassConfirm(true) }}>{passConfirm ? '기권 확정' : '이번 문제 기권'}</button></div>
          </>}
          {locked && <p className="locked" role="status"><Check size={17} /> 제출이 잠겼습니다</p>}
          {!locked && !canPlay && <p className="fineprint">{room.clock.pausedMs !== null ? '타이머가 일시정지되었습니다.' : '참가자들의 제출을 기다리고 있습니다.'}</p>}
          {room.viewer.canHost && game.submissions && Object.keys(game.submissions).length > 0 && <div className="open-submissions"><h3>제출 세부 정보</h3>{Object.entries(game.submissions).map(([id, action]) => <p key={id}>{nameOf(room, id)} · {action.type !== 'claim' ? '기권' : `${boardSelection(game.board, action.rect).area}칸 · 합 ${boardSelection(game.board, action.rect).total} · ${action.bid}칩`}</p>)}</div>}
        </>}
      </div>
    </div>
    <div className="submission-strip" aria-label="참가자 제출 현황">{roster.map(player => <span key={player.id} className={game.submitted.includes(player.id) ? 'submitted' : ''}>{game.submitted.includes(player.id) ? <Check size={13} /> : <Hourglass size={12} />}{player.name}</span>)}</div>
  </section>
}

export function Results({ room, onAir = false, back }: { room: RoomView; onAir?: boolean; back?: () => void }) {
  const systemReduced = useReducedMotion()
  const userReduced = useChamber(state => state.preferences.reduced)
  const reduced = systemReduced || userReduced
  const busy = useChamber(state => state.busy)
  const survival = room.config.survival !== false
  const { gameId } = roomEpisodes(room.config)[room.episode]
  const placement = (row: RoomView['ranking'][number]) => row.rank ?? room.ranking.findIndex(item => item.points === row.points) + 1
  const unit = gameId === 'grid-auction' ? '칸' : gameId === 'limit-drive' ? '칩' : '점'
  const first = room.ranking[0]
  const leaders = room.ranking.filter(row => placement(row) === 1)
  const revealDelay = Math.max(0, (room.ranking.length - 1) * 0.42)
  return <section className={`panel results-panel ${onAir ? 'show-results' : ''}`}><hgroup>
    <p className="eyebrow">{survival ? `EPISODE ${epNumber(room)}` : games[gameId].name}</p><h1>경기 결과</h1>
    {survival && <p>이번 경기 승점이 시즌 순위에 반영됩니다.</p>}
    {onAir && first && <motion.div className="show-leader" initial={reduced ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }} transition={{ delay: reduced ? 0 : revealDelay + 0.18, duration: 0.42 }}>
      <Medal size={28} /><span>{leaders.length === 1 ? '경기 1위' : '경기 공동 1위'}</span>
      <strong>{leaders.map(row => nameOf(room, row.id)).join(' · ')}</strong>
      <b className="mono">{survival ? `+${first.points.toFixed(1)}` : `${first.score}${unit}`}</b>
    </motion.div>}
    {back && <button className="button gold" type="button" disabled={busy} onClick={back}>대기실로 돌아가기</button>}
    </hgroup>
    <div className="results-list">
      {room.ranking.map((rank, index) => {
        const participant = room.roster.find(player => player.id === rank.id)!
        const place = placement(rank)
        return <motion.div key={rank.id} initial={reduced ? false : 'hidden'} animate="visible" variants={fade}
          transition={{ delay: reduced ? 0 : (room.ranking.length - index - 1) * 0.42 }} className={`result-row ${place === 1 ? 'first' : ''}`}>
          <span className="result-index mono">{String(place).padStart(2, '0')}</span><Avatar name={participant.name} bot={participant.bot} />
          <div className="result-name"><strong>{participant.name}</strong>{survival && <small>{gameId === 'grid-auction' ? '획득 면적' : gameId === 'limit-drive' ? '최종 보유' : '경기 점수'} {rank.score}{unit} · 토큰 +{rank.tokens}</small>}</div>
          <div className="result-points"><strong className="mono">{survival ? `+${rank.points.toFixed(1)}` : `${rank.score}${unit}`}</strong>{survival && <small>누적 {participant.points.toFixed(1)}</small>}</div>
        </motion.div>
      })}
    </div>
  </section>
}

export function Elimination({ room }: { room: RoomView }) {
  const systemReduced = useReducedMotion()
  const userReduced = useChamber(state => state.preferences.reduced)
  const reduced = systemReduced || userReduced
  const remaining = room.roster.filter(player => !player.eliminated).length
  return <Stage variant="elimination-stage" label="생존 심사" title="탈락 발표" copy={`생존 ${remaining}명 · 탈락 ${room.elimination.length}명`}>
    <div className="elimination-roster">{room.elimination.map((id, index) => <motion.div key={id} className="elimination-person" initial={reduced ? false : { opacity: 0, y: 12, filter: 'brightness(1.5)' }} animate={{ opacity: 1, y: 0, filter: 'brightness(0.9)' }} transition={{ duration: reduced ? 0 : 0.95, delay: reduced ? 0 : 0.35 + index * 0.36 }}><Avatar name={nameOf(room, id)} size="large" /><strong>{nameOf(room, id)}</strong><span>시즌 종료</span></motion.div>)}</div>
  </Stage>
}

export function NextScene({ room }: { room: RoomView }) {
  const episode = roomEpisodes(room.config)[room.episode]
  const { options } = episode
  return <Stage variant={`with-portal ${episode.gameId}`} label={`UP NEXT · EPISODE ${epNumber(room)}`} title={games[episode.gameId].name} copy={`${levels[options.difficulty]} · ${episode.gameId === 'limit-drive' ? '칩 생존전' : episode.gameId === 'word-trace' ? '2라운드' : `${options.rounds}문제`} · ${games[episode.gameId].genre}`}><Flag className="cinema-symbol" size={35} /></Stage>
}

export function Ending({ room }: { room: RoomView }) {
  const winner = room.roster.find(player => player.id === room.winner)
  const systemReduced = useReducedMotion()
  const userReduced = useChamber(state => state.preferences.reduced)
  const reduced = systemReduced || userReduced
  const champion = winner ? winner.name : '우승자 확정'
  return <Stage variant="ending-stage with-portal" label="시즌 최종 우승자" title={champion} copy={winner ? `시즌 승점 ${winner.points.toFixed(1)} · 시즌 토큰 ${winner.tokens}` : undefined}>
    <motion.div initial={reduced ? false : { opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: reduced ? 0 : 0.8 }} className="trophy"><Trophy size={36} /></motion.div>
    {room.decision && <p className="fineprint">{room.decision}</p>}
    
  </Stage>
}

export function HostDesk({ room, command }: { room: RoomView; command: Command }) {
  const [target, setTarget] = useState('')
  const busy = useChamber(state => state.busy)
  const activeTarget = room.roster.find(player => player.id === target)
  const playing = room.phase === 'PLAY' && room.game?.status === 'open'
  const judging = room.config.survival !== false && (room.phase === 'RESULT' || room.phase === 'ELIMINATION')
  const paused = room.clock.pausedMs !== null
  const hasClock = paused || room.clock.deadline !== null
  const info = broadcast(room)
  const submitted = room.game?.submitted.length ?? 0
  const setter = room.game?.kind === 'word-trace' ? room.game.setter : undefined
  const expected = (room.duel?.players.length ?? room.roster.filter(player => !player.eliminated).length) - Number(Boolean(setter))
  const active = room.phase !== 'ENDING'
  const events = useMemo(() => [...room.audit].reverse(), [room.audit])
  return <section className="panel host-panel">
    <header className="panel-heading"><h3>사회자 콘솔</h3><span className="host-mode">{room.config.hostVisibility === 'fair' ? '공정 모드' : '전체 열람'}</span></header>
    <div className="editor-body">
      <div className={`broadcast-status ${paused ? 'paused' : ''}`}><i className={`presence ${paused || !active ? '' : 'on'}`} /><strong>{paused ? '진행 일시정지' : active ? '자동 진행 중' : '방송 종료'}</strong></div>
      <div className="host-transition"><span>현재 · {info.current}</span><strong>다음 · {info.next}</strong>{hasClock && <Clock room={room} sound={false} />}</div>
      {playing && <div className="host-submissions"><p className="submission-count">제출 완료 <strong className="mono">{submitted} / {expected}</strong></p><progress aria-label="제출 완료" max={Math.max(expected, 1)} value={submitted} /></div>}
      <blockquote>{info.line}</blockquote>
      {paused && <button className="button gold full" disabled={busy} onClick={() => command({ type: 'resume' })}>자동 진행 재개 <ArrowRight size={16} /></button>}
      {active && <details className="host-intervention">
        <summary>진행 개입</summary>
        <div className="host-intervention-body">
          {hasClock && <div className="action-row"><button className="button outline" disabled={busy} onClick={() => command({ type: paused ? 'resume' : 'pause' })}>{paused ? '타이머 재개' : '타이머 정지'}</button><button className="button outline" disabled={busy} onClick={() => command({ type: 'extend', seconds: 15 })}>15초 연장</button></div>}
          <button className="button subtle full" disabled={busy} onClick={() => command({ type: 'advance' })}>{info.next} 즉시 진행 <ArrowRight size={15} /></button>
          {playing && <button className="button subtle full" disabled={busy} onClick={() => command({ type: 'restart' })}><RotateCcw size={15} /> 문제 재시작</button>}
          {(playing || judging) && <div className="host-review">
            <label>판정 조정<select value={target} onChange={event => setTarget(event.target.value)}><option value="">참가자 선택</option>{room.roster.map(player => <option key={player.id} value={player.id}>{player.name}</option>)}</select></label>
            {playing && <button className="button outline full" disabled={!target || !room.game?.submitted.includes(target) || busy} onClick={() => command({ type: 'invalidate', id: target })}>제출 무효</button>}
            {judging && <button className="button outline full" disabled={!target || busy} onClick={() => command({ type: activeTarget?.eliminated ? 'restore' : 'eliminate', id: target })}>{activeTarget?.eliminated ? '생존 복구' : '강제 탈락'}</button>}
          </div>}
        </div>
      </details>}
      {events.length > 0 && <details className="audit"><summary>진행 기록</summary>{events.map((event, index) => <p key={`${event.at}-${index}`}>{event.message}</p>)}</details>}
    </div>
  </section>
}

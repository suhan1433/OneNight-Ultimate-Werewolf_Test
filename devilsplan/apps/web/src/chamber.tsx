'use client'

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowDownRight, ArrowRight, ArrowUpRight, AudioLines, CircleAlert, Grid2X2, LogOut, Maximize, Minimize, Radio, ScanLine, Settings2, Shield, SlidersHorizontal, Swords, Trophy, UsersRound, Volume2, VolumeX, X } from 'lucide-react'
import { MotionConfig } from 'framer-motion'
import { presets, type Control, type GameAction, type RoomView, type SeasonConfig } from '../../../packages/protocol'
import { cue, unlockAudio, useSceneAudio } from './audio'
import { broadcast, titles } from './copy'
import { Avatar, Lobby, Roster } from './lobby'
import { BroadcastLobby, Clock, Elimination, Ending, HostDesk, Intro, NextScene, Play, Results } from './scenes'
import { DriveScene, FenceScene, WordScene } from './expansion-scenes'
import { CodeScene, EchoScene } from './challenge-scenes'
import { initialize, leave, preference, readPreset, send, setError, useChamber } from './session'

type ModalName = 'create' | 'join' | 'settings'
const marks = [
  { name: '시즌 편성', info: '게임과 순서를 정하고, 코드 하나로 친구를 초대하세요.', icon: <UsersRound size={23} /> },
  { name: '실시간 경기', info: '입찰과 추리부터 위험 선택과 공간 설계까지. 종목마다 다른 전략이 필요합니다.', icon: <Swords size={23} /> },
  { name: '최종 심사', info: '매 경기 승점이 쌓입니다. 마지막 생존자 중 우승자가 결정됩니다.', icon: <Trophy size={23} /> },
]
function mark() { return <span className="brand-icon"><ScanLine size={23} strokeWidth={1.55} /></span> }
function Status({ status }: { status: 'connecting' | 'online' | 'offline' }) {
  return <span className="connection"><i className={`presence ${status === 'online' ? 'on' : ''}`} />{status === 'online' ? '온라인' : status === 'offline' ? '재연결 중' : '연결 중'}</span>
}

function Modal({ title, children, close, wide = false }: { title: string; children: ReactNode; close: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  return <dialog className={`chamber-dialog ${wide ? 'wide-dialog' : ''}`} ref={ref} onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === event.currentTarget) close() }} aria-labelledby="dialog-title">
    <div className="dialog-body"><div className="dialog-top"><h2 id="dialog-title">{title}</h2><button type="button" className="icon-button" onClick={close} aria-label="닫기"><X size={21} /></button></div>{children}</div>
  </dialog>
}

function ErrorBanner() {
  const error = useChamber(state => state.error)
  if (!error) return null
  return <div className="error-banner" role="alert"><CircleAlert size={17} /><span>{error}</span><button className="icon-button small" aria-label="오류 닫기" onClick={() => setError('')}><X size={15} /></button></div>
}

function Entry({ mode, defaults, onDone }: { mode: 'create' | 'join'; defaults: { code: string; watch: boolean; config?: SeasonConfig }; onDone: () => void }) {
  const [nickname, setNickname] = useState('')
  const [roomCode, setRoomCode] = useState(defaults.code)
  const [host, setHost] = useState(false)
  const [watch, setWatch] = useState(defaults.watch)
  const [preset, setPreset] = useState<SeasonConfig | undefined>(defaults.config)
  const [saved, setSaved] = useState<SeasonConfig>()
  const busy = useChamber(state => state.busy)
  const status = useChamber(state => state.status)
  useEffect(() => { try { setSaved(readPreset(localStorage.getItem('chamber.saved-preset'))) } catch {} }, [])
  async function enter(event: FormEvent) {
    event.preventDefault()
    unlockAudio()
    const name = nickname.trim()
    const ok = mode === 'create'
      ? await send('room:create', { name, host, config: preset ?? presets.standard })
      : await send('room:join', { name, code: roomCode, role: watch ? 'spectator' : 'player' })
    if (ok) onDone()
  }
  return <form className="entry-form" onSubmit={enter}>
    <label>닉네임<input autoFocus autoComplete="nickname" placeholder="참가자 이름" maxLength={18} required value={nickname} onChange={event => setNickname(event.target.value)} /></label>
    {mode === 'join' ? <>
      <label>입장 코드<input aria-label="입장 코드" className="mono code-field" autoCapitalize="characters" placeholder="5자리 코드" value={roomCode} onChange={event => setRoomCode(event.target.value.toUpperCase().replace(/[^A-Z2-9]/g, ''))} minLength={5} maxLength={5} required /></label>
      <label className="check-row"><span><strong>관전으로 입장</strong><small>공개 경기 화면과 순위표를 볼 수 있습니다.</small></span><input type="checkbox" checked={watch} onChange={event => setWatch(event.target.checked)} /></label>
    </> : <>
      <label className="check-row"><span><strong>사회자로 진행</strong><small>시즌은 자동으로 진행됩니다. 필요할 때 타이머와 판정에 개입할 수 있습니다.</small></span><input type="checkbox" checked={host} onChange={event => setHost(event.target.checked)} /></label>
      {preset && <p className="fineprint">선택된 프리셋 · {preset.episodes.length}경기</p>}
      {saved && <button type="button" className="button subtle" onClick={() => setPreset(saved)}>저장한 프리셋 불러오기</button>}
    </>}
    <ErrorBanner />
    <button className="button gold full" type="submit" disabled={busy || status !== 'online'}>{busy ? '접속 중…' : mode === 'create' ? '시즌 만들기' : '방에 입장'} <ArrowRight size={17} /></button>
  </form>
}

function Settings({ onLeave }: { onLeave?: () => void }) {
  const preferences = useChamber(state => state.preferences)
  const hostNarration = useChamber(state => {
    const viewer = state.room?.viewer
    return Boolean(viewer?.canHost || viewer?.role === 'display' || viewer?.role === 'spectator')
  })
  return <div className="entry-form">
    <label className="volume"><span>배경음 <b className="mono">{preferences.music}%</b></span><input type="range" min={0} max={100} value={preferences.music} onChange={event => { unlockAudio(); preference('music', Number(event.target.value)) }} /></label>
    <label className="volume"><span>효과음 <b className="mono">{preferences.effects}%</b></span><input type="range" min={0} max={100} value={preferences.effects} onChange={event => { unlockAudio(); preference('effects', Number(event.target.value)); cue('tap') }} /></label>
    <label className="check-row"><span><strong>연출 줄이기</strong><small>장면 이동과 순위 공개 모션을 줄입니다.</small></span><input type="checkbox" checked={preferences.reduced} onChange={event => preference('reduced', event.target.checked)} /></label>
    <label className="check-row"><span><strong>안내 음성</strong><small>장면이 바뀔 때 진행 안내를 읽어 줍니다.</small></span><input type="checkbox" checked={preferences.voice ?? hostNarration} onChange={event => preference('voice', event.target.checked)} /></label>
    {onLeave && <button className="button subtle" onClick={onLeave}><LogOut size={17} /> 방 나가기</button>}
  </div>
}

function Landing({ open }: { open: (mode: ModalName) => void }) {
  return <main className="landing frame">
    <section className="hero">
      <div className="hero-inner">
        <p className="eyebrow hero-kicker"><span /> 실시간 두뇌 서바이벌</p>
        <h1>심야<br /><em>심사실</em></h1>
        <p className="hero-line">마지막 자리까지, 당신의 선택이 남는다.</p>
        <div className="hero-actions"><button className="button gold" onClick={() => open('create')}>시즌 만들기 <ArrowRight size={18} /></button><button className="button outline" onClick={() => open('join')}>코드로 입장 <ArrowUpRight size={17} /></button></div>
      </div>
      <div className="hero-foot"><span><Radio size={15} /> LIVE MULTIPLAYER</span><span><UsersRound size={15} /> 2–12인 · 닉네임으로 입장</span></div>
    </section>
    <section id="season-guide" className="experience">
      <header className="section-title"><div><p className="eyebrow">THE SEASON</p><h2>시즌 진행</h2></div><ArrowDownRight size={23} /></header>
      <div className="entry-cards">{marks.map(item => <article key={item.name} className="entry-card"><div className="entry-icon">{item.icon}</div><div><h3>{item.name}</h3><p>{item.info}</p></div></article>)}</div>
    </section>
    <footer className="site-footer"><span>THE MIDNIGHT CHAMBER</span><span><Shield size={13} /> 비공개 제출 · 서버 판정</span></footer>
  </main>
}

function stamp(room: RoomView) {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
  const commandId = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
  return { sceneId: room.sceneId, commandId }
}

function gameSceneKey(room: RoomView) {
  const game = room.game
  if (game?.kind === 'limit-drive' && 'stage' in game && game.survival !== undefined) {
    return `${room.phase}-${room.episode}-${game.round}-${game.stage}-${game.status}`
  }
  return room.sceneId
}

function gameScreen(room: RoomView, submit: (action: GameAction) => Promise<boolean>) {
  const game = room.game
  const props = { room, submit }
  if (!game) return null
  switch (game.kind) {
    case 'grid-auction': return <Play key={room.sceneId} {...props} game={game} />
    case 'sealed-code': return <CodeScene key={room.sceneId} {...props} game={game} />
    case 'echo-archive': return <EchoScene key={room.sceneId} {...props} game={game} />
    case 'limit-drive': return <DriveScene key={gameSceneKey(room)} {...props} game={game} />
    case 'word-trace': return <WordScene key={room.sceneId} {...props} game={game} />
    case 'fenceworks': return <FenceScene key={room.sceneId} {...props} game={game} />
  }
}

function LiveLineup({ room }: { room: RoomView }) {
  const game = room.game
  if (!game) return null
  const contestants = room.roster.filter(seat => !seat.eliminated && (!room.duel || room.duel.players.includes(seat.id)))
  const drive = game.kind === 'limit-drive' && 'stage' in game ? game : undefined
  const turn = game.kind === 'word-trace' ? game.setter : drive?.turn
  const progressLabel = game.kind === 'word-trace' && (game.stage === 'envelopes' || game.stage === 'select-word') ? '선택 완료' : '제출 완료'
  return <section className="live-lineup" aria-label="방송 참가 현황">
    <div className="lineup-label"><span>{game.status === 'revealed' ? '판정' : '경기 현황'}</span><b>{contestants.length}명</b></div>
    {contestants.map(seat => {
      const current = game.status === 'open' && seat.id === turn
      const done = game.submitted.includes(seat.id)
      const folded = drive?.seats.find(player => player.playerId === seat.id)?.folded
      const notice = current ? game.kind === 'word-trace' ? '출제 중' : '진행 중'
        : folded ? '포기' : done ? progressLabel : game.status === 'observation' ? '관찰 중' : undefined
      return <div className="lineup-seat" key={seat.id} data-current={current}>
        <Avatar name={seat.name} bot={seat.bot} /><div><strong>{seat.name}</strong><small>{notice ?? `시즌 ${seat.points.toFixed(1)}점`}</small></div>
      </div>
    })}
  </section>
}

function Season({ room, openSettings }: { room: RoomView; openSettings: () => void }) {
  const status = useChamber(state => state.status)
  const [panel, setPanel] = useState<'standings' | 'console' | null>(null)
  const [inspect, setInspect] = useState(false)
  const [sound, setSound] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const lobby = room.phase === 'LOBBY'
  const playing = room.phase === 'PLAY'
  const survival = room.config.survival !== false
  const host = room.viewer.canHost
  const audience = room.viewer.role === 'display' || room.viewer.role === 'spectator'
  const onAir = audience || (host && !lobby)
  const live = broadcast(room)
  const publicRoom = onAir && room.broadcastGame ? { ...room, game: room.broadcastGame } : room
  const eliminated = room.viewer.role === 'player' && room.roster.find(player => player.id === room.viewer.id)?.eliminated
  const sceneKey = gameSceneKey(room)
  const clueCount = publicRoom.game?.kind === 'word-trace' && publicRoom.game.stage === 'hints' ? publicRoom.game.semanticHints?.length : undefined
  useSceneAudio(room.phase, sceneKey, live.line, host || (audience && sound), room.game?.status,
    !audience || sound, !playing || onAir, clueCount)

  useEffect(() => {
    const sync = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  useEffect(() => { if (!lobby) window.scrollTo({ top: 0, behavior: 'instant' }) }, [sceneKey, lobby])

  function command(command: Control) { unlockAudio(); void send('host:command', { ...stamp(room), command }) }
  async function submit(action: GameAction) {
    unlockAudio()
    const ok = await send('game:action', { ...stamp(room), action })
    if (ok) {
      if (action.type !== 'word-clue') cue('submit')
      if (typeof navigator.vibrate === 'function') navigator.vibrate(16)
    }
    return ok
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch { setError('이 브라우저에서 전체 화면을 시작할 수 없습니다.') }
  }
  const challenge = playing ? gameScreen(publicRoom, submit) : null
  const screens = {
    LOBBY: onAir ? <BroadcastLobby room={room} /> : <Lobby room={room} start={() => command({ type: 'start' })} />,
    INTRO: <Intro room={room} />,
    PLAY: challenge,
    RESULT: <Results room={room} onAir={onAir} back={!survival && room.viewer.canManage ? () => command({ type: 'lobby' }) : undefined} />,
    ELIMINATION: <Elimination room={room} />,
    NEXT: <NextScene room={room} />,
    ENDING: <Ending room={room} />,
  }
  function closePanel() { setPanel(null); setInspect(false) }

  return <main className={`season frame ${onAir ? 'broadcast-view display-view' : !lobby ? 'player-view' : ''} ${playing ? 'playing-view' : ''}`}
    data-phase={room.phase.toLowerCase()}>
    {status === 'offline' && <p className="offline-banner" role="status"><Radio size={16} /> 연결이 끊겼습니다. 같은 자리로 재접속 중입니다.</p>}
    {!panel && <ErrorBanner />}
    <div className="season-head">
      <div className="season-ident">
        {onAir && <span className="on-air"><i /> 방송</span>}
        <span className="room-code"><Grid2X2 size={15} /> {room.code}</span>
        <b>{titles[room.phase]}</b>
        {eliminated && room.phase !== 'ELIMINATION' && <span className="spectating">탈락 · 관전 중</span>}
      </div>
      <div className="season-tools">
        {!playing && <Clock room={room} />}
        {!lobby && survival && <button className="icon-button small" aria-label="시즌 순위" onClick={() => setPanel('standings')}><Trophy size={17} /></button>}
        {audience && <button className="icon-button small" aria-label="방송 소리" aria-pressed={sound}
          onClick={() => { if (!sound) unlockAudio(); setSound(!sound) }}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>}
        {onAir && <button className="icon-button small" aria-label={fullscreen ? '전체 화면 종료' : '전체 화면'}
          onClick={() => void toggleFullscreen()}>{fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}</button>}
        {(onAir || !lobby) && <button className="icon-button small" aria-label="환경 설정" onClick={openSettings}><Settings2 size={18} /></button>}
        {host && !lobby && <button className="button subtle desk-trigger" onClick={() => setPanel('console')}><SlidersHorizontal size={16} /> 진행 콘솔</button>}
      </div>
    </div>
    <div className={`main-stage ${onAir ? 'broadcast-stage' : ''}`} key={onAir ? sceneKey : `${room.phase}-${room.episode}`}>
      {screens[room.phase]}
      {onAir && playing && (publicRoom.game?.kind !== 'limit-drive' || !('stage' in publicRoom.game) || publicRoom.game.survival === undefined) && <LiveLineup room={publicRoom} />}
    </div>
    {panel === 'standings' && <Modal title="시즌 순위" close={closePanel}><Roster room={room} title="참가자 승점" compact /></Modal>}
    {panel === 'console' && host && <Modal title="진행 콘솔" close={closePanel} wide>
      <ErrorBanner />
      <HostDesk room={room} command={command} />
      {playing && room.broadcastGame && <details className="private-monitor" onToggle={event => setInspect(event.currentTarget.open)}>
        <summary>사회자 전용 제출 보기</summary>
        {inspect && gameScreen(room, submit)}
      </details>}
    </Modal>}
  </main>
}

export function Chamber() {
  const room = useChamber(state => state.room)
  const status = useChamber(state => state.status)
  const reduced = useChamber(state => state.preferences.reduced)
  const [modal, setModal] = useState<ModalName | null>(null)
  const [defaults, setDefaults] = useState<{ code: string; watch: boolean; config?: SeasonConfig }>({ code: '', watch: false })
  const [displayPending, setDisplayPending] = useState(false)
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const code = params.get('room') ?? ''
    const config = readPreset(params.get('preset'))
    setDefaults({ code, watch: params.has('watch'), config })
    setDisplayPending(params.has('display'))
    if (config) setModal('create')
    if (code) {
      let saved = false
      try { saved = Boolean(localStorage.getItem(`chamber.session.${code}`)) } catch {}
      if (!saved) setModal('join')
    }
    initialize()
  }, [])
  function open(mode: ModalName) { setError(''); unlockAudio(); setModal(mode) }
  function leaveRoom() { leave(); setDisplayPending(false); setModal(null) }
  const showModal = modal && (modal === 'settings' || !room)
  const mainNavigation = !room || (room.phase === 'LOBBY' && room.viewer.role !== 'display' && room.viewer.role !== 'spectator')
  return <MotionConfig reducedMotion={reduced ? 'always' : 'user'}>
    <div className={reduced ? 'reduce-motion app-shell' : 'app-shell'}>
      {mainNavigation && <header className="site-header"><div className="frame header-content">
        <a className="brand" href={`${process.env.NEXT_PUBLIC_CHAMBER_BASE_PATH || ''}/`} onClick={event => { if (room) event.preventDefault() }} aria-label="심야 심사실 홈">{mark()}<span><strong>심야 심사실</strong><small>THE MIDNIGHT CHAMBER</small></span></a>
        <nav aria-label="주 메뉴">
          {!room && <a className="guide-link" href="#season-guide">시즌 안내</a>}{!room && process.env.NEXT_PUBLIC_CHAMBER_BASE_PATH && <a className="guide-link" href="/">게임 목록</a>}
          <Status status={status} />
          <button type="button" className="icon-button" aria-label="환경 설정" onClick={() => open('settings')}><Settings2 size={19} /></button>
          {room && <button type="button" className="icon-button" aria-label="방 나가기" onClick={leaveRoom}><LogOut size={18} /></button>}
        </nav>
      </div></header>}
      {room ? <Season room={room} openSettings={() => open('settings')} /> : displayPending
        ? <main className="frame connecting-screen"><AudioLines size={32} /><h1>공개 화면 연결 중</h1><ErrorBanner /><button className="button outline" onClick={leaveRoom}>홈으로</button></main>
        : <Landing open={open} />}
      {showModal && <Modal title={modal === 'create' ? '시즌 만들기' : modal === 'join' ? '코드로 입장' : '환경 설정'} close={() => { setModal(null); setError('') }}>
        {modal === 'settings' ? <Settings onLeave={room ? leaveRoom : undefined} /> : <Entry mode={modal} defaults={defaults} onDone={() => setModal(null)} />}
      </Modal>}
      {!room && !modal && !displayPending && <div className="global-error"><ErrorBanner /></div>}
    </div>
  </MotionConfig>
}

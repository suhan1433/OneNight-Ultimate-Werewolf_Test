'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Bot, Check, ChevronRight, Clipboard, GripVertical, Link2, Monitor, Plus, Settings2, Trash2, UsersRound } from 'lucide-react'
import { gameIds, hitStayMaxPlayers, presets, roomEpisodes, type GameId, type RoomView, type SeasonConfig } from '../../../packages/protocol'
import { games } from '../../../packages/protocol/catalog'
import { eliminationNames, levels } from './copy'
import { send, sharePreset, useChamber } from './session'

export async function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text)
  const field = document.createElement('textarea')
  field.value = text
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.append(field)
  field.select()
  const copied = document.execCommand('copy')
  field.remove()
  if (!copied) throw new Error('클립보드에 복사할 수 없습니다.')
}
export function inviteUrl(code: string, type: 'room' | 'display' | 'watch') {
  const url = new URL(location.pathname, location.origin)
  url.searchParams.set(type === 'display' ? 'display' : 'room', code)
  if (type === 'watch') url.searchParams.set('watch', '1')
  return url.toString()
}

export function Avatar({ name, bot = false, size = 'normal' }: { name: string; bot?: boolean; size?: 'normal' | 'large' }) {
  return <span className={`avatar ${size}`} aria-hidden="true">{bot ? <Bot size={size === 'large' ? 26 : 16} /> : [...name][0]}</span>
}

export function Roster({ room, title = '참가자', compact = false }: { room: RoomView; title?: string; compact?: boolean }) {
  const people = room.phase === 'LOBBY' ? room.roster : [...room.roster].sort((a, b) => Number(a.eliminated) - Number(b.eliminated) || b.points - a.points)
  return <section className={`panel roster-panel ${compact ? 'compact' : ''}`}>
    <header className="panel-heading"><h3><UsersRound size={17} /> {title}</h3><span className="mono muted">{people.filter(p => !p.eliminated).length} / {room.phase === 'LOBBY' ? '12' : people.length}</span></header>
    <div className="roster-list">
      {people.map((player, index) => <div className={`roster-row ${player.eliminated ? 'out' : ''}`} key={player.id}>
        {room.phase !== 'LOBBY' && <span className="roster-index mono">{String(index + 1).padStart(2, '0')}</span>}
        <Avatar name={player.name} bot={player.bot} />
        <div className="roster-name"><strong>{player.name}</strong><span>{player.eliminated ? '탈락' : !player.connected ? '연결 끊김' : player.bot ? '봇' : room.viewer.id === player.id ? '나' : room.phase === 'LOBBY' ? '접속 중' : `토큰 ${player.tokens}`}{player.team && ` · ${player.team}팀`}</span></div>
        {room.phase === 'LOBBY' ? <i className={`presence ${player.connected ? 'on' : ''}`} aria-label={player.connected ? '접속 중' : '연결 끊김'} /> : <span className="point mono">{player.points.toFixed(1)}</span>}
      </div>)}
      {people.length === 0 && <p className="empty-roster">초대 링크를 보내 참가자를 모으세요.</p>}
    </div>
  </section>
}

function SeasonEditor({ room }: { room: RoomView }) {
  const [draft, setDraft] = useState(room.config)
  const [source, setSource] = useState<number | null>(null)
  const [saved, setSaved] = useState('')
  const busy = useChamber(state => state.busy)
  useEffect(() => setDraft(room.config), [room.config])
  const dirty = JSON.stringify(draft) !== JSON.stringify(room.config)
  const survival = draft.survival !== false
  const episodes = roomEpisodes(draft)
  function setEpisode(index: number, episode: SeasonConfig['episodes'][number]) {
    setDraft(previous => survival ? { ...previous, episodes: previous.episodes.map((item, i) => i === index ? episode : item) }
      : { ...previous, singleGame: episode })
  }
  const reorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= draft.episodes.length || to >= draft.episodes.length) return
    const episodes = [...draft.episodes]
    episodes.splice(to, 0, episodes.splice(from, 1)[0])
    setDraft({ ...draft, episodes })
  }
  const setOption = (index: number, options: SeasonConfig['episodes'][number]['options']) => {
    setEpisode(index, { ...episodes[index], options })
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (await send('season:configure', draft)) setSaved('설정을 저장했습니다.')
  }

  return <form className="panel season-editor" onSubmit={save}>
    <header className="panel-heading"><h3><Settings2 size={18} /> {survival ? '시즌 편성' : '게임 설정'}</h3></header>
    <div className="editor-body">
      <label className="check-row">
        <span><strong>서바이벌 모드</strong><small>끄면 선택한 게임 한 종목을 바로 시작합니다.</small></span>
        <input role="switch" aria-label="서바이벌 모드" type="checkbox" checked={survival}
          onChange={event => setDraft({ ...draft, survival: event.target.checked })} />
      </label>
      {survival && <div className="field-group preset-row" aria-label="시즌 프리셋">
        {(Object.keys(presets) as (keyof typeof presets)[]).map((preset, index) => <button type="button" key={preset} className={`pill ${JSON.stringify(draft) === JSON.stringify(presets[preset]) ? 'selected' : ''}`} onClick={() => { setDraft({ ...presets[preset], singleGame: draft.singleGame }); setSaved('') }}>{['입문', '표준', '하드코어', '신규 3종'][index]}</button>)}
      </div>}
      <div className="episodes">
        {episodes.map((episode, index) => <div className={`episode-editor ${source === index ? 'dragging' : ''}`} key={index} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (source !== null) reorder(source, index); setSource(null) }}>
          <div className="episode-line">
            {survival && <span className="drag-handle" draggable onDragStart={event => { event.dataTransfer.setData('text/plain', String(index)); setSource(index) }} onDragEnd={() => setSource(null)} title="끌어서 순서 변경"><GripVertical size={15} /></span>}
            {survival && <span className="mono muted">{String(index + 1).padStart(2, '0')}</span>}
            <select aria-label={survival ? `${index + 1}경기 게임` : '게임 선택'} value={episode.gameId} onChange={event => {
              const gameId = event.target.value as GameId
              setEpisode(index, { gameId, options: { ...episode.options, seconds: games[gameId].seconds } })
            }}>{gameIds.map(id => <option key={id} value={id}>{games[id].name}</option>)}</select>
            {survival && <div className="episode-buttons">
              <button type="button" className="icon-button small" aria-label={`${index + 1}경기 위로`} disabled={!index} onClick={() => reorder(index, index - 1)}><ArrowUp size={14} /></button>
              <button type="button" className="icon-button small" aria-label={`${index + 1}경기 아래로`} disabled={index === draft.episodes.length - 1} onClick={() => reorder(index, index + 1)}><ArrowDown size={14} /></button>
              <button type="button" className="icon-button small" aria-label={`${index + 1}경기 삭제`} disabled={draft.episodes.length === 1} onClick={() => setDraft({ ...draft, episodes: draft.episodes.filter((_, i) => index !== i) })}><Trash2 size={14} /></button>
            </div>}
          </div>
          <div className="episode-options">
            <label>난이도<select value={episode.options.difficulty} onChange={event => setOption(index, { ...episode.options, difficulty: event.target.value as keyof typeof levels })}>{Object.entries(levels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>
            <label>{episode.gameId === 'word-trace' ? '라운드 수' : episode.gameId === 'limit-drive' ? '방식' : '문제 수'}{episode.gameId === 'limit-drive' ? <span>칩 생존전</span> : <input aria-label={`${index + 1}경기 문제 수`} type="number" min={1} max={8} readOnly={episode.gameId === 'word-trace'} value={episode.gameId === 'word-trace' ? 2 : episode.options.rounds} onChange={event => setOption(index, { ...episode.options, rounds: event.target.valueAsNumber || 1 })} />}</label>
            <label>{episode.gameId === 'word-trace' ? '초 / 선택' : episode.gameId === 'limit-drive' ? '초 / 차례' : '초 / 문제'}<input aria-label={`${index + 1}경기 제한시간`} type="number" min={10} max={180} value={episode.options.seconds} onChange={event => setOption(index, { ...episode.options, seconds: event.target.valueAsNumber || 10 })} /></label>
          </div>
        </div>)}
      </div>
      {survival && <fieldset className="catalog-picker"><legend>게임 추가</legend><div className="catalog-primitives">{gameIds.map(id => <button className={`catalog-choice ${id}`} type="button" key={id} disabled={draft.episodes.length >= 8}
        onClick={() => setDraft({ ...draft, episodes: [...draft.episodes, { gameId: id, options: { seconds: games[id].seconds, rounds: 2, difficulty: 'standard' } }] })}>
        <strong>{games[id].name}<Plus size={14} /></strong><span>{games[id].genre}</span>
      </button>)}</div></fieldset>}
      <div className="setting-fields">
        {survival && <>
        <label>탈락 방식<select value={draft.elimination} onChange={event => setDraft({ ...draft, elimination: event.target.value as SeasonConfig['elimination'] })}>{Object.entries(eliminationNames).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>
        {draft.elimination === 'lowest' && <label>탈락 인원<input type="number" min={1} max={6} value={draft.cutoff} onChange={event => setDraft({ ...draft, cutoff: event.target.valueAsNumber || 1 })} /></label>}
        {draft.elimination === 'threshold' && <label>승점 커트라인<input type="number" min={0} max={80} value={draft.threshold} onChange={event => setDraft({ ...draft, threshold: event.target.valueAsNumber || 0 })} /></label>}
        <label>도중 이탈<select value={draft.disconnect} onChange={event => setDraft({ ...draft, disconnect: event.target.value as SeasonConfig['disconnect'] })}><option value="bot">봇이 자리 유지</option><option value="eliminate">다음 발표에서 탈락</option></select></label>
        </>}
        {room.hasHost && <label>사회자 공개 범위<select value={draft.hostVisibility} onChange={event => setDraft({ ...draft, hostVisibility: event.target.value as SeasonConfig['hostVisibility'] })}><option value="fair">공정 모드</option><option value="open">전체 열람</option></select></label>}
      </div>
      {survival && <p className="fineprint">격자 경매에서는 시즌 토큰을 최대 2개까지 입찰 칩으로 사용합니다. 탈락선 동점은 시즌 경기 1위 횟수, 직전 경기 승점, 추첨 순으로 정합니다. 우승 동점은 결판으로 해결합니다.</p>}
      <div className="action-row">
        <button className="button gold" type="submit" disabled={!dirty || busy}>설정 저장</button>
        <button className="button outline" type="button" onClick={async () => {
          try {
            const link = sharePreset(draft)
            await copyText(link)
            try { localStorage.setItem('chamber.saved-preset', new URL(link).searchParams.get('preset')!) } catch {}
            setSaved('프리셋을 저장하고 링크를 복사했습니다.')
          } catch { setSaved('링크를 복사하지 못했습니다.') }
        }}><Link2 size={15} /> 프리셋 저장·공유</button>
      </div>
      {saved && <p className="fineprint" role="status">{saved}</p>}
    </div>
  </form>
}

export function Lobby({ room, start }: { room: RoomView; start: () => void }) {
  const [copied, setCopied] = useState('')
  const busy = useChamber(state => state.busy)
  const bots = room.roster.filter(player => player.bot).length
  const humans = room.roster.length - bots
  const survival = room.config.survival !== false
  const episodes = roomEpisodes(room.config)
  const driveOverCapacity = room.roster.length > hitStayMaxPlayers && episodes.some(episode => episode.gameId === 'limit-drive')
  async function share(type: 'room' | 'watch') {
    try { await copyText(inviteUrl(room.code, type)); setCopied(type === 'room' ? '초대 링크 복사 완료' : '관전 링크 복사 완료') }
    catch { setCopied('클립보드를 사용할 수 없습니다.') }
  }
  return <div className="lobby-layout">
    <section className="room-banner">
      <div><p className="eyebrow">THE WAITING ROOM</p><h1>대기실</h1><p>{survival ? '참가자가 모이면 첫 경기를 시작하세요.' : `${games[episodes[0].gameId].name} · 참가자를 기다리는 중`}</p></div>
      <div className="invite-box"><span className="eyebrow">입장 코드</span><strong className="mono">{room.code}</strong><button className="button outline" onClick={() => void share('room')}><Clipboard size={15} /> 초대 링크 복사</button></div>
    </section>
    <div className="room-columns">
      <div className="stack">
        <Roster room={room} />
        <div className="panel lobby-actions">
          <div className="status-tags"><span>{room.hasHost ? '자동 진행 · 사회자 보조' : '자동 진행'}</span>{room.hasHost && <span>{room.config.hostVisibility === 'open' ? '제출 전체 열람' : '공정 모드'}</span>}</div>
          {room.viewer.canManage && <>
            <label className="bot-control"><span><Bot size={18} /> 봇 좌석</span><select value={bots} disabled={busy} onChange={event => void send('room:bot', { count: Number(event.target.value) })}>{Array.from({ length: 13 - humans }, (_, i) => <option key={i} value={i}>{i}명</option>)}</select></label>
            <button className="button gold full" onClick={start} disabled={room.roster.length < 2 || driveOverCapacity || busy}>{survival ? '시즌 시작' : '게임 시작'} <ChevronRight size={17} /></button>
            {driveOverCapacity && <p className="fineprint">HIT, STAY는 최대 {hitStayMaxPlayers}명이 참가할 수 있습니다.</p>}
            {room.roster.length < 2 && <p className="fineprint">사람 또는 봇을 포함해 2명부터 시작할 수 있습니다.</p>}
          </>}
          {!room.viewer.canManage && <p className="fineprint">{room.leaderName} 님이 시작하면 모든 화면이 함께 전환됩니다.</p>}
          <div className="action-row">
            <button className="button subtle" onClick={() => void share('watch')}><Link2 size={15} /> 관전 링크</button>
            <a className="button subtle" href={`?display=${room.code}`} rel="noopener" target="_blank"><Monitor size={16} /> TV 화면</a>
          </div>
          {copied && <p className="fineprint copied" role="status"><Check size={14} /> {copied}</p>}
        </div>
      </div>
      {room.viewer.canManage
        ? <SeasonEditor room={room} />
        : <section className="panel"><header className="panel-heading"><h3>{survival ? '편성표' : '선택한 게임'}</h3></header><div className="editor-body">
          {episodes.map((ep, index) => <div key={index} className="schedule-line"><span className="mono muted">{String(index + 1).padStart(2, '0')}</span><strong>{games[ep.gameId].name}</strong><span>{levels[ep.options.difficulty]} · {ep.gameId === 'limit-drive' ? '칩 생존전' : ep.gameId === 'word-trace' ? '2라운드' : `${ep.options.rounds}문제`}</span></div>)}
          {survival && <p className="fineprint">{eliminationNames[room.config.elimination]}</p>}
        </div></section>}
    </div>
  </div>
}

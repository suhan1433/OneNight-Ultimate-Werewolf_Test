'use client'

import { useState, type CSSProperties } from 'react'
import { ArrowRight, Check, Fingerprint, LockKeyhole, Mail, Radio } from 'lucide-react'
import type { GameAction, RoomView, WordView } from '../../../packages/protocol'
import { Avatar } from './lobby'
import { Clock } from './scenes'
import { useChamber } from './session'

type Submit = (action: GameAction) => Promise<boolean>
type Hint = NonNullable<WordView['semanticHints']>[number]
const nameOf = (room: RoomView, id?: string) => room.roster.find(player => player.id === id)?.name ?? '참가자'
const percent = (cosine: number) => (cosine * 100).toFixed(2)

export function WordStage({ room, game, submit }: { room: RoomView; game: WordView; submit: Submit }) {
  const busy = useChamber(state => state.busy)
  const [choice, setChoice] = useState('')
  const [input, setInput] = useState('')
  const editable = game.eligible && game.status === 'open' && room.clock.pausedMs === null
  const canSubmit = editable && !busy
  const isSetter = game.setter !== undefined && room.viewer.id === game.setter
  const selecting = game.stage === 'envelopes' || game.stage === 'select-word'
  const myEnvelope = game.myEnvelope
  const canGuess = game.stage === 'guess' && game.eligible && !game.result
  const canHint = game.stage === 'hints' && isSetter && !game.result
  const hasSide = canHint || canGuess || Boolean(game.result)
  const payout = (game.attempt ?? 1) * game.reward
  const totalGuessers = Object.keys(game.scores).length - 1
  const status = game.result ? '판정 공개' : game.stage === 'hints' ? '힌트 제시' : '정답 제출'

  return <section className={`word-stage phase-${game.stage}`} data-reveal={Boolean(game.result?.word)} aria-labelledby="word-stage-title">
    <header className="word-stage-hero">
      <div>
        <p className="word-round">라운드 {game.round} / {game.rounds}{game.round === 2 && <strong>배점 ×2</strong>}</p>
        <h1 id="word-stage-title">히든워드</h1>
      </div>
      <div className="word-stage-clock">
        {game.result && <span>다음 진행까지</span>}
        <Clock room={room} />
      </div>
    </header>
    {selecting ? <section className="word-selection">
      {game.stage === 'envelopes' ? <>
        <header className="word-section-label"><h2>봉투 고르기</h2><span>{game.submitted.length} / {game.envelopes?.length}명 선택</span></header>
        <div className="word-envelope-grid" aria-label="단어 봉투">
          {game.envelopes?.map(({ index, owner }) => (
            <button type="button" key={index} className="word-envelope" data-owned={Boolean(owner)} data-mine={Boolean(owner && owner === room.viewer.id)}
              aria-label={`${index + 1}번 봉투${owner ? ` · ${nameOf(room, owner)} 선택` : ''}`}
              disabled={!canSubmit || Boolean(myEnvelope) || Boolean(owner)}
              onClick={() => void submit({ type: 'word-envelope', envelope: index })}>
              <span className="word-envelope-paper" aria-hidden="true"><Mail size={21} strokeWidth={1.5} /></span>
              <strong className="mono">{String(index + 1).padStart(2, '0')}</strong>
              {owner && <small>{nameOf(room, owner)}</small>}
            </button>
          ))}
        </div>
        {myEnvelope && <p className="word-confirmed" role="status"><Check size={17} /> {myEnvelope.index + 1}번 봉투 선택 완료</p>}
      </> : <>
        <header className="word-section-label"><h2>출제 단어 고르기</h2><span>{game.submitted.length} / {game.turns}명 확정</span></header>
        {myEnvelope && game.eligible ? <div className="word-paper" key={myEnvelope.index}>
          <header><span>내 봉투</span><strong className="mono">{String(myEnvelope.index + 1).padStart(2, '0')}</strong></header>
          <div className="word-paper-choices" aria-label="내 봉투의 단어">
            {myEnvelope.words.map(({ text: word, used }) => (
              <button type="button" key={word} aria-pressed={(myEnvelope.selected ?? choice) === word}
                disabled={!canSubmit || used || Boolean(myEnvelope.selected)} onClick={() => setChoice(word)}>
                {word}{used && word !== myEnvelope.selected && <small>사용 완료</small>}
              </button>
            ))}
          </div>
          {myEnvelope.selected
            ? <p className="word-confirmed" role="status"><LockKeyhole size={16} /> 출제 단어 확정 완료</p>
            : <button className="button gold" type="button" disabled={!canSubmit || !choice}
                onClick={() => void submit({ type: 'word-select', word: choice })}>출제 단어 확정 <ArrowRight size={17} /></button>}
        </div> : <p className="word-waiting">참가자들이 봉투에서 단어를 고르고 있습니다.</p>}
      </>}
    </section> : <>
      <div className="word-turn" data-own={isSetter && !game.result}>
        <div className="word-turn-person">
          <Avatar name={nameOf(room, game.setter)} />
          <div><span>{isSetter ? '내 출제 차례' : '현재 출제자'}</span><strong>{nameOf(room, game.setter)}</strong></div>
        </div>
        <div className="word-turn-status">
          <span>{game.stage === 'guess' && !game.result ? `${game.submitted.length} / ${totalGuessers}명 제출` : `출제 ${game.turn} / ${game.turns}`}</span>
          <b>{game.attempt}차 {status}</b>
        </div>
      </div>
      <div className="word-stage-layout" data-side={hasSide}>
        <div className="word-stage-feed">
          {game.result?.word && <div className="word-answer-reveal" role="status">
            <span>정답</span><strong>{game.result.word}</strong>
          </div>}
          <HintBoard hints={game.semanticHints ?? []} cutoff={Boolean(game.hintCutoff)} attempt={game.attempt} motionEnabled={!game.result} />
        </div>
        {hasSide && <section className="word-action-panel" aria-label={game.result ? '추리 결과' : canHint ? '힌트 입력' : '정답 제출'}>
          {game.result ? <WordResult room={room} game={game} /> : <>
            <header className="word-section-label"><h2>{canHint ? '힌트 제시' : '정답 입력'}</h2>
              <span>{canHint ? `${game.hintsLeft}회 남음` : `정답 +${game.reward}점`}</span></header>
            {canHint && game.secretWord && <div className="private-word">
              <LockKeyhole aria-hidden="true" size={16} /><span>내 출제 단어</span><strong>{game.secretWord}</strong>
            </div>}
            {canGuess && game.mine ? <p className="word-confirmed" role="status"><LockKeyhole size={17} /> {game.mine.type === 'pass' ? '기권 완료' : '정답 제출 완료'}</p> :
              <form className="word-action-form" onSubmit={async event => {
                event.preventDefault()
                if (!canSubmit || !input.trim()) return
                if (await submit({ type: canHint ? 'word-clue' : 'word-text', text: input })) setInput('')
              }}>
                <label>{canHint ? '힌트 단어' : '추리한 단어'}
                  <input value={input} readOnly={!editable || busy} maxLength={40} autoComplete="off" spellCheck={false}
                    enterKeyHint={canHint ? 'send' : 'done'} placeholder="명사 하나를 입력하세요" onChange={event => setInput(event.target.value)} />
                </label>
                <button className="button gold" disabled={!canSubmit || !input.trim()}>{canHint ? '힌트 공개' : '단어 확정'} <ArrowRight size={17} /></button>
                {canGuess && <button className="word-pass" type="button" disabled={!canSubmit} onClick={() => void submit({ type: 'pass' })}>기권</button>}
              </form>}
          </>}
        </section>}
        {!game.result && <p className="word-stage-stakes">정답 <b>+{game.reward}점</b><span />정답자가 없으면 출제자 <b>+{payout}점</b></p>}
      </div>
    </>}
  </section>
}

function HintBoard({ hints, cutoff, attempt, motionEnabled }: { hints: Hint[]; cutoff: boolean; attempt?: number; motionEnabled: boolean }) {
  const newest = motionEnabled ? hints.at(-1) : undefined
  const history = (newest ? hints.slice(0, -1) : [...hints]).reverse()
  return <section className="word-hint-feed" aria-label="열린 단서">
    <header className="word-section-label"><h2>공개 힌트</h2>
      {cutoff ? <span className="word-threshold" role="status"><Check size={15} /> 95% 도달</span> : <span>{hints.length}개</span>}
    </header>
    {hints.length ? <>
      {newest && <article className="word-clue-card" key={newest.term} data-threshold={newest.cosine >= 0.95}>
        <div className="word-clue-text">
          <span>{newest.automatic ? '자동 힌트' : newest.attempt !== attempt ? `${newest.attempt}차 힌트` : '최근 힌트'}</span>
          <strong>{newest.term}</strong>
        </div>
        <div className="word-clue-score"><span>유사도</span><b className="mono">{percent(newest.cosine)}<small>%</small></b></div>
        <div className="word-clue-scale" aria-hidden="true" style={{ '--clue-level': Math.max(0, newest.cosine) } as CSSProperties}><i /><span /></div>
        <meter className="sr-only" aria-label="최근 힌트 유사도" min={-1} max={1} value={newest.cosine} />
      </article>}
      {history.length > 0 && <section className="word-hint-history" aria-label="이전 힌트">
        {newest && <header><h3>이전 힌트</h3><span>{history.length}개</span></header>}
        <ol className="word-history-list" tabIndex={history.length > 3 ? 0 : undefined}>
          {history.map(hint => <li key={hint.term} className="word-history-row">
            <span><strong>{hint.term}</strong>{(hint.automatic || hint.attempt !== attempt) && <small>{hint.automatic ? '자동' : `${hint.attempt}차`}</small>}</span>
            <b className="mono">{percent(hint.cosine)}%</b>
          </li>)}
        </ol>
      </section>}
    </> : <div className="word-empty-hints"><Radio size={25} aria-hidden="true" /><p>첫 힌트 대기 중</p></div>}
  </section>
}

function WordResult({ room, game }: { room: RoomView; game: WordView }) {
  const result = game.result
  if (!result) return null
  return <>
    <header className="word-section-label"><h2>추리 결과</h2></header>
    {!result.word && <p className="word-continue"><Fingerprint size={17} /> 정답자가 없어 같은 출제자가 다음 힌트를 냅니다.</p>}
    <ol className="word-result-list">
      {result.entries.map((row, index) => (
        <li key={row.playerId} className="word-result-row" data-scored={row.points > 0}
          style={{ '--word-row-delay': `${Math.min(index, 7) * 55}ms` } as CSSProperties}>
          <div><strong>{nameOf(room, row.playerId)}</strong><small>{row.playerId === game.setter ? '출제자' : row.guess ?? '미제출'}
            {row.cosine !== undefined && ` · ${percent(row.cosine)}%`}</small></div>
          <b className="mono">+{row.points}</b>
        </li>
      ))}
    </ol>
  </>
}

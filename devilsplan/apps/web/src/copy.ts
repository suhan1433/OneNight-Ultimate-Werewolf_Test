import { roomEpisodes, type Difficulty, type DriveStage, type Phase, type RoomView, type SeasonConfig } from '../../../packages/protocol'
import { games } from '../../../packages/protocol/catalog'

export const titles: Record<Phase, string> = {
  LOBBY: '대기실', INTRO: '참가자 입장',
  PLAY: '본 경기', RESULT: '결과 공개', ELIMINATION: '탈락 발표', NEXT: '다음 경기', ENDING: '최종 우승자',
}
export const levels: Record<Difficulty, string> = { easy: '입문', standard: '표준', hard: '고난도' }
export const eliminationNames: Record<SeasonConfig['elimination'], string> = {
  none: '전원 결승', lowest: '하위 순위 탈락', threshold: '승점 기준 탈락', duel: '하위 2인 데스매치', teams: '팀전 후 개인전',
}
export const verdicts = { won: '영역 획득', outbid: '입찰 패배', invalid: '합계 불일치', pass: '기권' } as const


export const driveStageNames: Record<DriveStage, string> = {
  lots: '선 플레이어 추첨', roll: '한계 숫자 추첨', 'open-card': '공개 카드 선택', 'first-bet': '1차 베팅', draw: 'HIT / STAY', 'second-bet': '2차 베팅', ready: '결과 대기',
}
const driveNext: Record<DriveStage, string> = {
  lots: '한계 숫자 추첨', roll: '공개 카드 선택', 'open-card': '1차 베팅', 'first-bet': 'HIT / STAY', draw: '2차 베팅', 'second-bet': '판정 공개', ready: '판정 공개',
}

export function broadcast(room: RoomView) {
  const survival = room.config.survival !== false
  const { gameId } = roomEpisodes(room.config)[room.episode]
  const game = games[gameId].name
  const observing = room.game?.status === 'observation'
  const reviewed = room.game?.status === 'revealed'
  const more = room.game?.hasNextRound ?? (room.game?.round !== room.game?.rounds)
  if (room.phase === 'PLAY' && room.game?.kind === 'word-trace' && room.game.stage && !reviewed) {
    switch (room.game.stage) {
      case 'envelopes': return { current: '봉투 고르기', next: '출제 단어 선택', line: '각 참가자는 아직 선택되지 않은 봉투를 하나 고르세요.' }
      case 'select-word': return { current: '출제 단어 선택', next: '힌트 제시', line: '자신의 봉투에서 이번 라운드에 사용할 단어를 고르세요.' }
      case 'hints': return { current: '힌트 제시', next: '정답 제출', line: '출제자가 힌트를 공개합니다. 유사도 95퍼센트에 도달하면 정답을 제출하세요.' }
      case 'guess': return { current: '정답 제출', next: '판정 공개', line: '출제자를 제외한 참가자는 정답을 제출하세요.' }
    }
  }
  if (room.phase === 'PLAY' && room.game?.kind === 'limit-drive' && 'stage' in room.game && !reviewed) {
    const stage = room.game.stage
    const line: Record<DriveStage, string> = {
      lots: '추첨으로 선 플레이어를 정합니다.',
      roll: '기본 베팅을 모았습니다. 이번 라운드의 한계를 정합니다.',
      'open-card': '기본 카드 세 장 중 한 장을 공개하세요.',
      'first-bet': '선 플레이어부터 첫 번째 베팅을 시작합니다.',
      draw: '차례대로 카드를 받거나 멈출지 결정하세요.',
      'second-bet': '마지막 베팅입니다.',
      ready: '패를 공개하고 판돈을 정산합니다.',
    }
    const next = stage === 'first-bet' || stage === 'draw' ? '현재 차례 마감'
      : stage === 'second-bet' ? '현재 베팅 차례 마감' : driveNext[stage]
    return { current: driveStageNames[stage], next, line: line[stage] }
  }
  switch (room.phase) {
    case 'INTRO': return { current: '오프닝', next: '본 경기 시작', line: '심야 심사실에 오신 여러분을 환영합니다. 첫 번째 경기를 준비합니다.' }
    case 'PLAY':
      if (observing) return { current: '기록판 관찰', next: '기록판 봉인 · 답안 입력', line: '기록판이 열렸습니다. 불이 꺼지기 전에 문양과 위치를 기억하세요.' }
      if (reviewed) return { current: '문제 판정 공개', next: more ? room.game?.kind === 'word-trace' && room.game.setter ? '다음 추리' : room.game?.kind === 'limit-drive' ? '다음 라운드' : '다음 문제' : '경기 결과', line: '제출이 마감됐습니다. 이번 문제의 판정을 공개합니다.' }
      return { current: room.duel ? '결판 진행' : '비공개 제출', next: '제출 마감 · 판정 공개', line: room.duel ? '이 문제에서 결판을 가립니다. 제한 시간 안에 답을 제출하세요.' : '제한 시간 안에 제출하세요. 마감과 함께 모든 판정이 공개됩니다.' }
    case 'RESULT':
      if (!survival) return { current: '경기 결과', next: '대기실', line: '이번 경기의 결과를 공개합니다.' }
      return { current: '승점 집계', next: room.episode === room.config.episodes.length - 1 ? '최종 우승 심사' : '생존 심사', line: '경기 점수를 시즌 승점에 반영했습니다. 잠시 뒤 다음 심사가 시작됩니다.' }
    case 'ELIMINATION': return { current: '탈락 발표', next: '다음 경기로 이동', line: '탈락이 확정되었습니다. 남은 참가자들은 다음 경기를 준비하세요.' }
    case 'NEXT': return { current: '다음 경기 예고', next: '본 경기 시작', line: `다음 경기는 ${game}입니다. 잠시 뒤 규칙을 공개합니다.` }
    case 'ENDING': return { current: '우승자 공개', next: '시즌 종료', line: '모든 심사가 끝났습니다. 최종 우승자를 발표합니다.' }
    default: return { current: '대기실', next: survival ? '오프닝' : '게임 시작', line: '참가자가 모이면 시즌을 시작하세요.' }
  }
}

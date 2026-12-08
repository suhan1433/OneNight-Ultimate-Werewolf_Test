import { echoArchive } from './echo-archive'
import { fenceworks } from './fenceworks'
import { legacyLimitDrive, limitDrive } from './limit-drive'
import { hitStay } from './hit-stay'
import { legacyWordTrace, stagedWordTrace, wordTrace } from './word-trace'
import { gridAuction } from './grid-auction'
import { registerGame } from './plugin'
import { sealedCode } from './sealed-code'

const word = registerGame(wordTrace)
const stagedWord = registerGame(stagedWordTrace)
const legacyWord = registerGame(legacyWordTrace)
const drive = registerGame(hitStay)
const limitedDrive = registerGame(limitDrive)
const legacyDrive = registerGame(legacyLimitDrive)

export const catalog = {
  'grid-auction': registerGame(gridAuction),
  'sealed-code': registerGame(sealedCode),
  'echo-archive': registerGame(echoArchive),
  'limit-drive': { ...drive, restore(record: Parameters<typeof drive.restore>[0]) {
    const state = record.state
    if (state && typeof state === 'object') {
      if ('out' in state) return drive.restore(record)
      if ('stage' in state) return limitedDrive.restore(record)
    }
    return legacyDrive.restore(record)
  } },
  'word-trace': { ...word, restore(record: Parameters<typeof word.restore>[0]) {
    const state = record.state
    if (state && typeof state === 'object') {
      if ('envelopes' in state) return word.restore(record)
      if ('attempt' in state) return stagedWord.restore(record)
    }
    return legacyWord.restore(record)
  } },
  'fenceworks': registerGame(fenceworks),
}

import { createMachine, createActor } from 'xstate'
import type { Phase } from '../../../packages/protocol'

export const sceneMachine = createMachine({
  initial: 'LOBBY',
  types: {} as { events: { type: 'BEGIN' | 'START_SINGLE' | 'RETURN_LOBBY' | 'CONTINUE' | 'ELIMINATE' | 'NEXT' | 'DUEL' | 'FINISH' } },
  states: {
    LOBBY: { on: { BEGIN: 'INTRO', START_SINGLE: 'PLAY' } },
    INTRO: { on: { CONTINUE: 'PLAY' } },
    PLAY: { on: { CONTINUE: 'RESULT' } },
    RESULT: { on: { RETURN_LOBBY: 'LOBBY', ELIMINATE: 'ELIMINATION', NEXT: 'NEXT', DUEL: 'PLAY', FINISH: 'ENDING' } },
    ELIMINATION: { on: { NEXT: 'NEXT', FINISH: 'ENDING' } },
    NEXT: { on: { CONTINUE: 'PLAY' } },
    ENDING: { type: 'final' },
  },
})

export const createScenes = (phase?: Phase) => createActor(sceneMachine, phase ? { snapshot: sceneMachine.resolveState({ value: phase, context: {} }) } : {}).start()
export type SceneEvent = Parameters<ReturnType<typeof createScenes>['send']>[0]['type']

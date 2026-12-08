'use client'

import { useEffect, useRef } from 'react'
import type { GameView, Phase } from '../../../packages/protocol'
import { useChamber } from './session'

let audio: AudioContext | undefined
let ambient: GainNode | undefined
let ambientSources: OscillatorNode[] = []

export function unlockAudio() {
  if (!('AudioContext' in window)) return
  try {
    audio ??= new AudioContext()
    void audio.resume().catch(() => {})
  } catch {}
}

function tone(freq: number, start: number, duration: number, volume: number, type: OscillatorType = 'sine') {
  if (!audio || audio.state !== 'running' || !volume) return
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  oscillator.type = type
  oscillator.frequency.value = freq
  gain.gain.setValueAtTime(0, start)
  gain.gain.linearRampToValueAtTime(volume, start + 0.024)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start(start)
  oscillator.stop(start + duration + 0.02)
}

export function cue(kind: 'tap' | 'submit' | 'scene' | 'danger' | 'win' | 'opening' | 'watch' | 'reveal' | 'clue') {
  if (!audio) return
  const strength = useChamber.getState().preferences.effects / 100
  const patterns = {
    tap: [380], submit: [280, 420, 560], scene: [98, 147, 220],
    danger: [110, 93], win: [196, 247, 294, 392],
    opening: [65, 98, 130, 196], watch: [165, 220, 330], reveal: [220, 165, 131], clue: [196, 294],
  }
  patterns[kind].forEach((note, index) => tone(note, audio!.currentTime + index * 0.085, kind === 'tap' ? 0.10 : kind === 'clue' ? 0.22 : 0.48, strength * 0.09))
}
function ambience(active: boolean, volume: number) {
  if (!audio || audio.state !== 'running') return
  if (!active || !volume) {
    ambientSources.forEach(source => source.stop())
    ambientSources = []
    ambient?.disconnect()
    ambient = undefined
    return
  }
  if (!ambient) {
    ambient = audio.createGain()
    ambient.connect(audio.destination)
    const output = ambient
    ambientSources = [49, 73.5, 97.5].map((freq, index) => {
      const node = audio!.createOscillator()
      const level = audio!.createGain()
      node.frequency.value = freq
      level.gain.value = [0.45, 0.24, 0.10][index]
      node.connect(level).connect(output)
      node.start()
      return node
    })
  }
  ambient.gain.setTargetAtTime(volume / 100 * 0.09, audio.currentTime, 0.3)
}

export function useSceneAudio(phase?: Phase, cueId?: number | string, line?: string, hostNarration = false, gamePhase?: GameView['status'], enabled = true, musicEnabled = true, clueCount?: number) {
  const music = useChamber(state => state.preferences.music)
  const voice = useChamber(state => state.preferences.voice)
  const lastClue = useRef<{ scene: typeof cueId; count?: number }>(undefined)
  useEffect(() => {
    const previous = lastClue.current
    if (enabled && previous?.scene === cueId && clueCount !== undefined && previous?.count !== undefined && clueCount > previous.count) cue('clue')
    lastClue.current = { scene: cueId, count: clueCount }
  }, [cueId, clueCount, enabled])
  useEffect(() => {
    ambience(Boolean(enabled && musicEnabled && phase && phase !== 'LOBBY' && phase !== 'ENDING'), music)
    return () => ambience(false, 0)
  }, [phase, music, enabled, musicEnabled])
  useEffect(() => {
    if (!enabled || !phase || phase === 'LOBBY') return
    const sound = phase === 'ENDING' ? 'win' : phase === 'ELIMINATION' ? 'danger' : phase === 'INTRO' ? 'opening'
      : gamePhase === 'observation' ? 'watch' : phase === 'RESULT' || gamePhase === 'revealed' ? 'reveal' : 'scene'
    cue(sound)
    if (line && (voice ?? hostNarration) && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
      const speech = new SpeechSynthesisUtterance(line)
      speech.lang = 'ko-KR'
      speech.rate = 0.91
      window.speechSynthesis.speak(speech)
    }
    return () => { if ('speechSynthesis' in window) window.speechSynthesis.cancel() }
  }, [phase, cueId, gamePhase, line, voice, hostNarration, enabled])
}

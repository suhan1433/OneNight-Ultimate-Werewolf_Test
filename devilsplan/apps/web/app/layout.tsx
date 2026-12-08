import type { Metadata } from 'next'
import type { CSSProperties, ReactNode } from 'react'
import './styles.css'
import './show.css'
import './word-stage.css'

export const metadata: Metadata = {
  title: '심야 심사실 | The Midnight Chamber',
  description: '친구와 플레이하는 실시간 두뇌 서바이벌. 마지막까지 생존해 시즌을 차지하세요.',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  const root = process.env.NEXT_PUBLIC_CHAMBER_BASE_PATH || ''
  const assets = {
    '--show-art': `url("${root}/broadcast-stage.jpg")`,
    '--chamber-art': `url("${root}/chamber.jpg")`,
    '--code-art': `url("${root}/sealed-code.jpg")`,
    '--echo-art': `url("${root}/echo-archive.jpg")`,
    '--drive-art': `url("${root}/limit-drive.jpg")`,
    '--word-stage-art': `url("${root}/word-stage-envelope.jpg")`,
    '--word-art': `url("${root}/word-trace.jpg")`,
    '--fence-art': `url("${root}/fenceworks.jpg")`,
  } as CSSProperties
  return <html lang="ko"><body style={assets}>{children}</body></html>
}

import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'

const source = new URL('./', import.meta.url)
const output = new URL('../apps/web/dist/', source)
const includeChamber = process.env.CHAMBER_SELECTOR !== 'disabled'
let html = await readFile(new URL('index.html', source), 'utf8')
if (!includeChamber) {
  html = html.replace(/<!-- chamber:begin -->[\s\S]*?<!-- chamber:end -->/g, '')
  html = html.replace(/(<script id="game-data" type="application\/json">)([\s\S]*?)(<\/script>)/, (_, open, json, close) => {
    const games = JSON.parse(json).filter(game => game.id !== 'devilsplan')
    return open + JSON.stringify(games) + close
  })
  html = html.replace('전체 <span>9</span>', '전체 <span>8</span>').replace('9개의 게임, 9가지 다른 밤.', '8개의 게임, 8가지 다른 밤.')
}
await mkdir(output, { recursive: true })
await Promise.all([
  writeFile(new URL('index.html', output), html),
  copyFile(new URL('launcher.css', source), new URL('launcher.css', output)),
  ...(includeChamber ? [copyFile(new URL('../devilsplan/apps/web/public/chamber.jpg', source), new URL('chamber-preview.jpg', output))] : []),
])

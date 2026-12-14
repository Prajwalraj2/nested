/**
 * Reusable: pull one Notion page-icon sheet to JSON.
 *   node scratch/_notion-pull.mjs <notionDbId> <outFile>
 */
import fs from 'node:fs'
for (const l of fs.readFileSync('.env','utf8').split('\n')) {
  const m = l.match(/^\s*NOTION_TOKEN\s*=\s*["']?([^"'\r]+)/); if (m) process.env.NOTION_TOKEN = m[1].trim()
}
const H = { Authorization:'Bearer '+process.env.NOTION_TOKEN, 'Notion-Version':'2022-06-28', 'Content-Type':'application/json' }
const [ID, OUT] = process.argv.slice(2)

const txt = p => !p ? '' : (p.type==='title'? p.title : p.type==='rich_text'? p.rich_text : [])
                        .map(t=>t.plain_text).join('').trim()
const sel = p => p?.select?.name ?? null

const meta = await (await fetch(`https://api.notion.com/v1/databases/${ID}`,{headers:H})).json()
console.log('db title:', (meta.title||[]).map(t=>t.plain_text).join(''))

let cursor, rows = []
do {
  const r = await fetch(`https://api.notion.com/v1/databases/${ID}/query`,
    { method:'POST', headers:H, body: JSON.stringify({ page_size:100, start_cursor:cursor }) })
  const j = await r.json()
  if (!r.ok) { console.error('ERR', j.code, j.message); process.exit(1) }
  for (const pg of j.results) {
    const P = pg.properties
    rows.push({ id:txt(P.id), title:txt(P.title), slug:txt(P.slug), icon:txt(P.icon),
                contentType:sel(P.contentType), status:sel(P.status), parentId:txt(P.parentId) })
  }
  cursor = j.has_more ? j.next_cursor : null
} while (cursor)

fs.writeFileSync(OUT, JSON.stringify(rows,null,2))
const w = rows.filter(r=>r.icon).length
console.log(`rows: ${rows.length}  with icon: ${w}  blank: ${rows.length-w}`)
console.log('wrote', OUT)

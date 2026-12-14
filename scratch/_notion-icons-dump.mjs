import fs from 'node:fs'
for (const l of fs.readFileSync('.env','utf8').split('\n')) {
  const m = l.match(/^\s*NOTION_TOKEN\s*=\s*["']?([^"'\r]+)/); if (m) process.env.NOTION_TOKEN = m[1].trim()
}
const H = { Authorization:'Bearer '+process.env.NOTION_TOKEN, 'Notion-Version':'2022-06-28', 'Content-Type':'application/json' }
const ID = '433af25cf6988071af30e1d371b42b63'

const txt = p => !p ? '' : (p.type==='title'? p.title : p.type==='rich_text'? p.rich_text : [])
                        .map(t=>t.plain_text).join('').trim()
const sel = p => p?.select?.name ?? null

let cursor, rows = []
do {
  const r = await fetch(`https://api.notion.com/v1/databases/${ID}/query`, {
    method:'POST', headers:H, body: JSON.stringify({ page_size:100, start_cursor:cursor })
  })
  const j = await r.json()
  if (!r.ok) { console.error('ERR', j.code, j.message); process.exit(1) }
  for (const pg of j.results) {
    const P = pg.properties
    rows.push({
      id: txt(P.id), title: txt(P.title), slug: txt(P.slug),
      icon: txt(P.icon), contentType: sel(P.contentType), status: sel(P.status),
      parentId: txt(P.parentId), order: P.order?.number ?? null,
    })
  }
  cursor = j.has_more ? j.next_cursor : null
} while (cursor)

fs.writeFileSync('scratch/_notion-icons.json', JSON.stringify(rows,null,2))
console.log('TOTAL ROWS:', rows.length)
const withIcon = rows.filter(r=>r.icon)
console.log('with icon  :', withIcon.length)
console.log('blank icon :', rows.length - withIcon.length)
console.log('\nDistinct icon values used:', [...new Set(withIcon.map(r=>r.icon))].length)
console.log('\n--- sample rows (first 15 with icons) ---')
for (const r of withIcon.slice(0,15))
  console.log(`  ${(r.icon||'').padEnd(26)} | ${r.contentType?.padEnd(16)} | ${r.title}`)

/**
 * Read the Notion database the user filled with page->icon decisions.
 * Step 1: just understand its SHAPE before trusting anything in it.
 */
import fs from 'node:fs'

// .env is gitignored; read NOTION_TOKEN out of it without printing the value.
for (const l of fs.readFileSync('.env','utf8').split('\n')) {
  const m = l.match(/^\s*NOTION_TOKEN\s*=\s*["']?([^"'\r]+)/)
  if (m) process.env.NOTION_TOKEN = m[1].trim()
}
if (!process.env.NOTION_TOKEN) { console.error('NOTION_TOKEN not found in .env'); process.exit(1) }

const H = { Authorization: 'Bearer ' + process.env.NOTION_TOKEN, 'Notion-Version': '2022-06-28' }
const ID = '433af25cf6988071af30e1d371b42b63'

// The URL is /p/<id> which may be a PAGE wrapping a database, or a database itself.
// Try data_source/database first, fall back to page.
let r = await fetch(`https://api.notion.com/v1/databases/${ID}`, { headers: H })
let j = await r.json()
console.log('GET /databases status:', r.status, j.object || j.code || '')
if (r.ok) {
  console.log('title:', (j.title||[]).map(t=>t.plain_text).join(''))
  console.log('\nPROPERTIES:')
  for (const [k,v] of Object.entries(j.properties)) console.log(`  ${k.padEnd(28)} ${v.type}`)
} else {
  const r2 = await fetch(`https://api.notion.com/v1/pages/${ID}`, { headers: H })
  const j2 = await r2.json()
  console.log('GET /pages status:', r2.status, j2.object || j2.code, j2.message || '')
  if (r2.ok) console.log(JSON.stringify(j2.properties, null, 2).slice(0, 1500))
}

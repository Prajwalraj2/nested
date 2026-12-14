import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const rows = JSON.parse(fs.readFileSync('scratch/_notion-icons.json','utf8'))
const have = new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const p = new PrismaClient()

// --- 1. Do the icon ids exist as SVG files? -------------------------------
const withIcon = rows.filter(r=>r.icon)
const missing = withIcon.filter(r=>!have.has(r.icon))
console.log(`=== ICON FILES ===`)
console.log(`assigned: ${withIcon.length}, resolve OK: ${withIcon.length-missing.length}, MISSING FILE: ${missing.length}`)
for (const m of missing) console.log(`  ✗ "${m.icon}"  <- ${m.title}`)

// --- 2. Do the page ids exist in the live DB, and in ONE domain? ----------
const ids = rows.map(r=>r.id).filter(Boolean)
const pages = await p.page.findMany({
  where:{ id:{ in: ids } },
  select:{ id:true, title:true, slug:true, icon:true, status:true, contentType:true,
           domain:{select:{slug:true,name:true}} }
})
console.log(`\n=== DB MATCH ===`)
console.log(`notion rows: ${rows.length}, ids present: ${ids.length}, found in DB: ${pages.length}`)
const found = new Set(pages.map(x=>x.id))
const notFound = rows.filter(r=>r.id && !found.has(r.id))
if (notFound.length) { console.log('NOT IN DB:'); notFound.forEach(r=>console.log(`  ${r.id} ${r.title}`)) }
console.log('domains touched:', [...new Set(pages.map(x=>x.domain.slug))].join(', '))

// --- 3. What would actually CHANGE? --------------------------------------
const byId = new Map(pages.map(x=>[x.id,x]))
let set=0, same=0, clear=0
for (const r of rows) {
  const db = byId.get(r.id); if (!db) continue
  const want = r.icon || null
  if (want === db.icon) same++
  else if (want) set++
  else if (db.icon) clear++
}
console.log(`\n=== CHANGE PREVIEW ===`)
console.log(`would SET/CHANGE icon : ${set}`)
console.log(`already correct       : ${same}`)
console.log(`blank in notion but SET in DB (would clear): ${clear}`)
await p.$disconnect()

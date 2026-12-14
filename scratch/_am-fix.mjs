/**
 * Apply the two decisions, then emit the review CSV.
 *   trends      -> trend        (plural typo; 4 other domains use `trend` on this exact title)
 *   marketplace -> (blank)      (no suitable file; user chose to defer)
 */
import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const D = 'ac9c7dd7-847a-47b0-8e04-d3e43fde17c6'
const rows = JSON.parse(fs.readFileSync('scratch/_am-raw.json','utf8'))

let fixed = 0, blanked = 0
for (const r of rows) {
  if (r.icon === 'trends')      { r.icon = 'trend';  fixed++ }
  else if (r.icon === 'marketplace') { r.icon_deferred = 'marketplace'; r.icon = ''; blanked++ }
}
console.log(`corrected trends->trend: ${fixed}   deferred marketplace: ${blanked}`)

const have = new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const bad = rows.filter(r=>r.icon && !have.has(r.icon))
console.log(`unresolved after fixes: ${bad.length}`)
if (bad.length) { bad.forEach(b=>console.log('  '+b.icon+' <- '+b.title)); process.exit(1) }

fs.writeFileSync('scratch/_am-fixed.json', JSON.stringify(rows,null,2))

// ---- review CSV -------------------------------------------------------
const pages = await p.page.findMany({ where:{ id:{ in: rows.map(r=>r.id) } },
  select:{ id:true,title:true,slug:true,icon:true,contentType:true,status:true,parentId:true } })
const byId = new Map(pages.map(x=>[x.id,x]))
const titleOf = new Map(pages.map(x=>[x.id,x.title]))
const esc = v => { const s=v==null?'':String(v); return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s }
const out = [['action','page_title','slug','content_type','status','parent','current_icon','new_icon','note'].join(',')]
let set=0, skip=0
for (const r of rows) {
  const db = byId.get(r.id); if(!db) continue
  const want = r.icon || null
  const action = want ? 'SET' : 'SKIP'
  want ? set++ : skip++
  out.push([action, db.title, db.slug, db.contentType, db.status,
    db.parentId ? (titleOf.get(db.parentId)||'-') : '(root)',
    db.icon || '-', want || '-',
    r.icon_deferred ? 'deferred: '+r.icon_deferred : ''].map(esc).join(','))
}
fs.writeFileSync('scratch/affiliate-marketing-icons-preview.csv', out.join('\n'),'utf8')
console.log(`\nSET ${set}   SKIP ${skip}   total ${rows.length}`)
console.log('wrote scratch/affiliate-marketing-icons-preview.csv')
await p.$disconnect()

/**
 * Build the review CSV. NOTHING is written to the database here.
 * One row per Notion row, showing exactly what would change.
 */
import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const rows = JSON.parse(fs.readFileSync('scratch/_em-fixed.json','utf8'))

const pages = await p.page.findMany({
  where:{ id:{ in: rows.map(r=>r.id) } },
  select:{ id:true,title:true,slug:true,icon:true,contentType:true,status:true,parentId:true }
})
const byId = new Map(pages.map(x=>[x.id,x]))
// parent title, so you can see where each page sits
const parents = new Map(pages.map(x=>[x.id,x.title]))

const esc = v => { const s = v==null?'':String(v); return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s }
const out = [['action','page_title','slug','content_type','status','parent','current_icon','new_icon','icon_file','notion_said'].join(',')]

let set=0, same=0, skip=0
for (const r of rows) {
  const db = byId.get(r.id); if (!db) continue
  const want = r.icon || null
  let action
  if (!want)                 { action='SKIP (no icon)';  skip++ }
  else if (want === db.icon) { action='UNCHANGED';       same++ }
  else                       { action='SET';             set++ }
  out.push([
    action, db.title, db.slug, db.contentType, db.status,
    db.parentId ? (parents.get(db.parentId)||'—') : '(root)',
    db.icon || '—', want || '—',
    want ? `public/icons/${want}.svg` : '—',
    r.icon_original || r.icon || '—',
  ].map(esc).join(','))
}
fs.writeFileSync('scratch/email-marketing-icons-preview.csv', out.join('\n'), 'utf8')
console.log(`SET: ${set}   UNCHANGED: ${same}   SKIP: ${skip}   total: ${rows.length}`)
console.log('wrote scratch/email-marketing-icons-preview.csv')
await p.$disconnect()

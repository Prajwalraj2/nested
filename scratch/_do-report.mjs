import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const D = '72212e02-d60c-4e5c-b42b-f64b411cc3a6'
const pages = await p.page.findMany({
  where: { domainId: D },
  select: { id:true, title:true, slug:true, icon:true, contentType:true, status:true, parentId:true },
  orderBy: { title: 'asc' },
})
const titleOf = new Map(pages.map(x => [x.id, x.title]))
const esc = v => { const s = v==null?'':String(v); return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s }
const out = [['state','page_title','slug','content_type','status','parent','icon_now'].join(',')]
for (const x of pages) {
  out.push([ x.icon ? 'HAS ICON' : 'BLANK', x.title, x.slug, x.contentType, x.status,
    x.parentId ? (titleOf.get(x.parentId)||'-') : '(root)', x.icon || '-' ].map(esc).join(','))
}
fs.writeFileSync('scratch/devops-icons-APPLIED.csv', out.join('\n'), 'utf8')
console.log('wrote scratch/devops-icons-APPLIED.csv\n')
console.log('=== WHAT IS NOW IN THE DATABASE ===\n')
let n = 0
for (const x of pages.filter(x=>x.icon)) console.log(`  ${String(++n).padStart(2)}. ${x.icon.padEnd(24)} -> ${x.title}`)
console.log('\n=== LEFT BLANK ===')
for (const x of pages.filter(x=>!x.icon)) console.log(`      ${'(none)'.padEnd(24)} -> ${x.title}`)
await p.$disconnect()

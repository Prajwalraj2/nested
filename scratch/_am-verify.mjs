import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const D = 'ac9c7dd7-847a-47b0-8e04-d3e43fde17c6'
const rows = JSON.parse(fs.readFileSync('scratch/_am-fixed.json','utf8'))
const pages = await p.page.findMany({ where:{ domainId:D },
  select:{ id:true,title:true,icon:true,status:true,parentId:true } })
const byId = new Map(pages.map(x=>[x.id,x]))

let ok=0, blank=0, bad=[]
for (const r of rows) {
  const db = byId.get(r.id); if(!db) continue
  const want = r.icon || null
  if (db.icon === want) { want ? ok++ : blank++ }
  else bad.push(`${db.title}: want ${want} got ${db.icon}`)
}
console.log(`icons correct : ${ok}`)
console.log(`blank as meant: ${blank}`)
console.log(`MISMATCHES    : ${bad.length}`); bad.forEach(b=>console.log('  '+b))

const have = new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
console.log(`orphaned ids  : ${pages.filter(x=>x.icon && !have.has(x.icon)).length}`)

const tot = await p.page.count({ where:{ icon:{ not:null } } })
console.log(`\nSITE-WIDE pages with icon: ${tot}   (was 587, expect 644)`)
console.log(`domain: ${pages.filter(x=>x.icon).length} / ${pages.length} have icons`)

// confirm the deferred page is genuinely blank
const defer = rows.find(r=>r.icon_deferred)
if (defer) console.log(`\ndeferred "${defer.icon_deferred}" -> "${byId.get(defer.id).title}" icon is now: ${byId.get(defer.id).icon}`)
await p.$disconnect()

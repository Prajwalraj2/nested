import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const D = '72212e02-d60c-4e5c-b42b-f64b411cc3a6'
const rows = JSON.parse(fs.readFileSync('scratch/_do-raw.json','utf8'))

const d = await p.domain.findUnique({where:{id:D},select:{slug:true,name:true,pageType:true}})
console.log('DOMAIN:', JSON.stringify(d))

// gate 1 — icon files
const have = new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const withIcon = rows.filter(r=>r.icon)
const miss = withIcon.filter(r=>!have.has(r.icon))
console.log(`\n=== ICON FILES === assigned ${withIcon.length}, missing ${miss.length}`)
miss.forEach(m=>console.log(`  ✗ "${m.icon}"  <- ${m.title}`))

// gate 2 — db + domain
const pages = await p.page.findMany({where:{id:{in:rows.map(r=>r.id).filter(Boolean)}},
  select:{id:true,title:true,icon:true,domainId:true}})
const byId = new Map(pages.map(x=>[x.id,x]))
console.log(`\n=== DB MATCH === notion ${rows.length}, found ${pages.length}, wrongDomain ${pages.filter(x=>x.domainId!==D).length}`)
rows.filter(r=>r.id&&!byId.has(r.id)).forEach(r=>console.log(`  NOT IN DB: ${r.id} ${r.title}`))
const total = await p.page.count({where:{domainId:D}})
console.log(`domain has ${total} pages; sheet covers ${rows.length}`)

// gate 3 — emoji trap
const EMOJI=/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/u
const trap = rows.filter(r=>r.icon&&byId.get(r.id)&&EMOJI.test(byId.get(r.id).title))
console.log(`\n=== EMOJI TRAP === ${trap.length}`)
trap.forEach(r=>console.log(`  ${r.icon.padEnd(22)} | ${byId.get(r.id).title}`))

// overwrite check
const over = rows.filter(r=>r.icon&&byId.get(r.id)?.icon&&byId.get(r.id).icon!==r.icon)
console.log(`\n=== ALREADY HAS A DIFFERENT ICON === ${over.length}`)
over.forEach(r=>console.log(`  ${byId.get(r.id).icon} -> ${r.icon}   ${r.title}`))

// already correct
const same = rows.filter(r=>r.icon&&byId.get(r.id)?.icon===r.icon)
console.log(`already correct: ${same.length}`)

// missing page
const ids=new Set(rows.map(r=>r.id))
const all=await p.page.findMany({where:{domainId:D},select:{id:true,title:true,slug:true,parentId:true}})
console.log(`\n=== in DB but NOT in sheet ===`)
all.filter(x=>!ids.has(x.id)).forEach(x=>console.log(`  ${x.slug} "${x.title}" root=${!x.parentId}`))
await p.$disconnect()

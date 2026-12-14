import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const D='ac9c7dd7-847a-47b0-8e04-d3e43fde17c6'
const rows=JSON.parse(fs.readFileSync('scratch/_am-raw.json','utf8'))

const d=await p.domain.findUnique({where:{id:D},select:{slug:true,name:true,pageType:true}})
console.log('DOMAIN:',JSON.stringify(d))

// 1. icon files
const have=new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const withIcon=rows.filter(r=>r.icon)
const miss=withIcon.filter(r=>!have.has(r.icon))
console.log(`\n=== ICON FILES ===  assigned ${withIcon.length}, missing file: ${miss.length}`)
const byIcon={}; miss.forEach(m=>{(byIcon[m.icon]=byIcon[m.icon]||[]).push(m.title)})
for(const [ic,ts] of Object.entries(byIcon)) console.log(`  ✗ "${ic}"  (${ts.length})  e.g. ${ts[0]}`)

// 2. db match + domain
const pages=await p.page.findMany({where:{id:{in:rows.map(r=>r.id).filter(Boolean)}},
  select:{id:true,title:true,icon:true,domainId:true,status:true}})
const byId=new Map(pages.map(x=>[x.id,x]))
console.log(`\n=== DB MATCH ===  notion ${rows.length}, found ${pages.length}, wrongDomain ${pages.filter(x=>x.domainId!==D).length}`)
const nf=rows.filter(r=>r.id&&!byId.has(r.id))
if(nf.length){console.log('NOT IN DB:');nf.forEach(r=>console.log(`  ${r.id} ${r.title}`))}
const total=await p.page.count({where:{domainId:D}})
console.log(`domain has ${total} pages; sheet covers ${rows.length}`)

// 3. emoji trap
const EMOJI=/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/u
const trap=rows.filter(r=>r.icon&&byId.get(r.id)&&EMOJI.test(byId.get(r.id).title))
console.log(`\n=== EMOJI TRAP === ${trap.length}`)
trap.slice(0,15).forEach(r=>console.log(`  ${r.icon.padEnd(24)} | ${byId.get(r.id).title}`))

// 4. would overwrite?
const over=rows.filter(r=>r.icon&&byId.get(r.id)?.icon&&byId.get(r.id).icon!==r.icon)
console.log(`\n=== ALREADY HAS A DIFFERENT ICON === ${over.length}`)
over.slice(0,10).forEach(r=>console.log(`  ${byId.get(r.id).icon} -> ${r.icon}   ${r.title}`))
await p.$disconnect()

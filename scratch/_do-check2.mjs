import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p=new PrismaClient()
const D='72212e02-d60c-4e5c-b42b-f64b411cc3a6'
const rows=JSON.parse(fs.readFileSync('scratch/_do-raw2.json','utf8'))
const have=new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const miss=rows.filter(r=>r.icon&&!have.has(r.icon))
console.log(`unresolved now: ${miss.length}`)
miss.forEach(m=>console.log(`  ✗ ${m.icon} <- ${m.title}`))

// DUPLICATE icons inside this one domain — same picture twice in one tree
const counts={}
rows.filter(r=>r.icon).forEach(r=>{(counts[r.icon]=counts[r.icon]||[]).push(r.title)})
const dups=Object.entries(counts).filter(([,t])=>t.length>1)
console.log(`\n=== icons used more than once in THIS domain (${dups.length}) ===`)
dups.forEach(([ic,ts])=>{console.log(`  ${ic}  x${ts.length}`);ts.forEach(t=>console.log(`      ${t}`))})

// re-run the other gates
const pages=await p.page.findMany({where:{id:{in:rows.map(r=>r.id)}},select:{id:true,title:true,icon:true,domainId:true}})
const byId=new Map(pages.map(x=>[x.id,x]))
const EMOJI=/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/u
console.log(`\nfound in DB: ${pages.length}/${rows.length}  wrongDomain: ${pages.filter(x=>x.domainId!==D).length}`)
console.log(`emoji trap : ${rows.filter(r=>r.icon&&byId.get(r.id)&&EMOJI.test(byId.get(r.id).title)).length}`)
console.log(`overwrites : ${rows.filter(r=>r.icon&&byId.get(r.id)?.icon&&byId.get(r.id).icon!==r.icon).length}`)
await p.$disconnect()

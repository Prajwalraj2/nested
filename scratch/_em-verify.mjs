import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const D='20791886-1106-4710-83c4-c1c66c4e69c0'
const rows=JSON.parse(fs.readFileSync('scratch/_em-fixed.json','utf8'))
const pages=await p.page.findMany({where:{domainId:D},select:{id:true,title:true,icon:true,status:true}})
const byId=new Map(pages.map(x=>[x.id,x]))
let ok=0,bad=[],blank=0
for(const r of rows){const db=byId.get(r.id); if(!db)continue
  const want=r.icon||null
  if(db.icon===want){ want?ok++:blank++ } else bad.push(`${db.title}: want ${want} got ${db.icon}`)}
console.log(`icons correct : ${ok}`)
console.log(`blank as meant: ${blank}`)
console.log(`MISMATCHES    : ${bad.length}`); bad.forEach(b=>console.log('  '+b))
// orphan check: every stored icon must resolve to a file
const have=new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const orph=pages.filter(x=>x.icon&&!have.has(x.icon))
console.log(`orphaned ids  : ${orph.length}`)
// domain-wide totals, to confirm nothing leaked elsewhere
const tot=await p.page.count({where:{icon:{not:null}}})
console.log(`\nSITE-WIDE pages with icon: ${tot}  (was 551, expect 587)`)
console.log(`domain pages with icon  : ${pages.filter(x=>x.icon).length} / ${pages.length}`)
await p.$disconnect()

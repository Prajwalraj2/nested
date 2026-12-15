import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const prisma = new PrismaClient()
const DOMAIN_ID='5f7d9942-eb4d-4073-aaa9-793a03540d15', BEFORE=823, EXPECT=132
const rows = JSON.parse(fs.readFileSync('scratch/_ds-raw.json','utf8'))
const have = new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const site = await prisma.page.count({ where:{ icon:{not:null} } })
const dom  = await prisma.page.count({ where:{ domainId:DOMAIN_ID, icon:{not:null} } })
console.log(`site-wide AFTER ${site}  (expected ${BEFORE+EXPECT}, delta ${site-BEFORE})`)
console.log(`datascience AFTER ${dom}  (expected ${EXPECT})`)
const pages = await prisma.page.findMany({ where:{domainId:DOMAIN_ID}, select:{id:true,title:true,icon:true} })
const byId = new Map(pages.map(p=>[p.id,p]))
const mismatch = rows.filter(r => (byId.get(r.id)?.icon ?? null) !== (r.icon || null))
console.log(`mismatches vs sheet: ${mismatch.length}`)
mismatch.forEach(r=>console.log(`  ${r.title}: sheet=${r.icon} db=${byId.get(r.id)?.icon}`))
const all = await prisma.page.findMany({ where:{icon:{not:null}}, select:{icon:true} })
const orphans = [...new Set(all.map(a=>a.icon))].filter(i=>!have.has(i))
console.log(`site-wide orphan icon ids: ${orphans.length}${orphans.length?' -> '+orphans.join(', '):''}`)
await prisma.$disconnect()

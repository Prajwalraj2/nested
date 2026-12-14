import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p=new PrismaClient()
const rows=JSON.parse(fs.readFileSync('scratch/_am-raw.json','utf8'))
const ids=new Set(rows.map(r=>r.id))
const all=await p.page.findMany({where:{domainId:'ac9c7dd7-847a-47b0-8e04-d3e43fde17c6'},
  select:{id:true,title:true,slug:true,contentType:true,status:true,parentId:true}})
console.log('=== in DB but NOT in sheet ===')
all.filter(x=>!ids.has(x.id)).forEach(x=>console.log(`  ${x.slug}  "${x.title}"  ${x.contentType}  ${x.status}  root=${!x.parentId}`))
await p.$disconnect()

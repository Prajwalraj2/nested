import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const rows = JSON.parse(fs.readFileSync('scratch/_em-fixed.json','utf8'))
const ids = new Set(rows.map(r=>r.id))
const all = await p.page.findMany({
  where:{ domainId:'20791886-1106-4710-83c4-c1c66c4e69c0' },
  select:{ id:true,title:true,slug:true,icon:true,contentType:true,status:true,parentId:true }
})
console.log('=== page in DB but NOT in the Notion sheet ===')
all.filter(x=>!ids.has(x.id)).forEach(x=>
  console.log(JSON.stringify({title:x.title,slug:x.slug,contentType:x.contentType,status:x.status,icon:x.icon,isRoot:!x.parentId},null,1)))
await p.$disconnect()

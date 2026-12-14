import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const DOMAIN_ID = '20791886-1106-4710-83c4-c1c66c4e69c0'

const d = await p.domain.findUnique({ where:{id:DOMAIN_ID}, select:{id:true,slug:true,name:true,pageType:true} })
console.log('DOMAIN:', JSON.stringify(d))

const rows = JSON.parse(fs.readFileSync('scratch/_notion-icons.json','utf8'))
// apply the two corrections
const FIX = { internships:'internship', verification:'verfication' }
rows.forEach(r => { if (FIX[r.icon]) r.icon = FIX[r.icon] })

const have = new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const bad = rows.filter(r=>r.icon && !have.has(r.icon))
console.log('\nunresolved icons after fixes:', bad.length, bad.map(b=>b.icon).join(', '))

// every notion row must belong to THIS domain
const pages = await p.page.findMany({
  where:{ id:{ in: rows.map(r=>r.id) } },
  select:{ id:true,title:true,icon:true,domainId:true,status:true,contentType:true }
})
const wrongDomain = pages.filter(x=>x.domainId !== DOMAIN_ID)
console.log('rows found in DB:', pages.length, '| belonging to OTHER domains:', wrongDomain.length)

// does this domain have pages NOT in the notion sheet?
const all = await p.page.count({ where:{ domainId: DOMAIN_ID } })
console.log(`domain has ${all} pages total; notion sheet covers ${rows.length}`)

// EMOJI TRAP: rows getting an icon whose title still carries an emoji
const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/u
const byId = new Map(pages.map(x=>[x.id,x]))
const trap = rows.filter(r => r.icon && byId.get(r.id) && emoji.test(byId.get(r.id).title))
console.log('\n=== EMOJI TRAP: getting an icon but title still has emoji ===')
console.log('count:', trap.length)
trap.forEach(r=>console.log(`  ${r.icon.padEnd(24)} | ${byId.get(r.id).title}`))
fs.writeFileSync('scratch/_em-fixed.json', JSON.stringify(rows,null,2))
await p.$disconnect()

import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const prisma = new PrismaClient()
const DOMAIN_ID = '8b02979f-53c1-46a1-bf77-3118235394f4'
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/u
const rows = JSON.parse(fs.readFileSync('scratch/_vfx-raw.json','utf8'))
const have = new Set(fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,'')))
const pages = await prisma.page.findMany({ where:{ domainId: DOMAIN_ID }, select:{id:true,title:true,icon:true,domainId:true} })
const byId = new Map(pages.map(p=>[p.id,p]))

const missingDb = rows.filter(r=>!byId.has(r.id))
const wrongDom = rows.filter(r=>byId.get(r.id) && byId.get(r.id).domainId!==DOMAIN_ID)
const unresolved = rows.filter(r=>r.icon && !have.has(r.icon))
const emojiTrap = rows.filter(r=>r.icon && byId.get(r.id) && EMOJI.test(byId.get(r.id).title))
const overwrite = rows.filter(r=>r.icon && byId.get(r.id)?.icon && byId.get(r.id).icon!==r.icon)
const already  = rows.filter(r=>r.icon && byId.get(r.id)?.icon===r.icon)

console.log(`rows ${rows.length} | with icon ${rows.filter(r=>r.icon).length} | blank ${rows.filter(r=>!r.icon).length}`)
console.log(`domain pages ${pages.length} | matched ${rows.length-missingDb.length}/${rows.length} | wrongDomain ${wrongDom.length}`)
console.log(`UNRESOLVED ${unresolved.length} | EMOJI TRAP ${emojiTrap.length} | WOULD OVERWRITE ${overwrite.length} | already correct ${already.length}`)
if (unresolved.length) { console.log('\n-- UNRESOLVED --'); unresolved.forEach(r=>console.log(`  ${r.icon.padEnd(24)} ${byId.get(r.id)?.title}`)) }
if (emojiTrap.length)  { console.log('\n-- EMOJI TRAP --'); emojiTrap.forEach(r=>console.log(`  ${r.icon.padEnd(24)} ${byId.get(r.id)?.title}`)) }
const dup = new Map()
rows.filter(r=>r.icon).forEach(r=>{ if(!dup.has(r.icon)) dup.set(r.icon,[]); dup.get(r.icon).push(byId.get(r.id)?.title) })
const dups=[...dup].filter(([,v])=>v.length>1)
if (dups.length){ console.log('\n-- IN-DOMAIN DUPLICATES --'); dups.forEach(([k,v])=>console.log(`  ${k} x${v.length}: ${v.join(' | ')}`)) }
console.log('\n-- BLANK ROWS --')
rows.filter(r=>!r.icon).forEach(r=>console.log(`  ${byId.get(r.id)?.title}`))
await prisma.$disconnect()

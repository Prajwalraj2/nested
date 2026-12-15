import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const prisma = new PrismaClient()
const have = fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,''))

console.log('=== PEER USAGE: what do other domains use for these exact titles? ===')
for (const t of ['Newsletters','Array & Tensor','Programming Languages']) {
  const pages = await prisma.page.findMany({ where:{ title:{contains:t}, icon:{not:null} }, select:{title:true,icon:true} })
  const tally = {}
  pages.forEach(p=>{ tally[p.icon]=(tally[p.icon]||0)+1 })
  console.log(`\n"${t}" ->`, Object.entries(tally).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${k} x${v}`).join(', ') || '(none)')
}

console.log('\n=== CANDIDATE FILES ON DISK ===')
for (const q of ['newsletter','arrow','code','array','tensor','program','language']) {
  console.log(`  ${q.padEnd(10)}: ${have.filter(h=>h.includes(q)).join(', ') || '(none)'}`)
}
await prisma.$disconnect()

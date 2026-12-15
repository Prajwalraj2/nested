import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
// What icon do OTHER domains use for these exact page titles?
const titles = ['Hackathons | Competitions | Challenges','Metrics & Monitoring',
  'Open Source Contribution ( Programs | Helper Websites )','SRE & Reliability Tools',
  'YouTube Channels','Freelance Platforms','Podcasts','CI/CD Platforms']
for (const t of titles) {
  const rows = await p.page.findMany({ where:{ title:t, icon:{not:null} },
    select:{ icon:true, domain:{select:{slug:true}} } })
  const counts = {}
  rows.forEach(r=>counts[r.icon]=(counts[r.icon]||0)+1)
  const top = Object.entries(counts).sort((a,b)=>b[1]-a[1])
  console.log(`\n"${t}"`)
  if (!top.length) console.log('   (no other domain has set an icon for this title)')
  top.forEach(([ic,n])=>console.log(`   ${ic.padEnd(26)} x${n}`))
}
await p.$disconnect()

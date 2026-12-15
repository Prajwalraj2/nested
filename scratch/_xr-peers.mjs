import { PrismaClient } from '../src/generated/prisma/index.js'
const p=new PrismaClient()
for (const t of ['Podcasts / Interviews','Podcasts','Image & Marker-Based Tracking',
                 'Haptic Feedback & Interaction','Voice Input & Speech Commands']) {
  const rows=await p.page.findMany({where:{title:t,icon:{not:null}},select:{icon:true}})
  const c={};rows.forEach(r=>c[r.icon]=(c[r.icon]||0)+1)
  const top=Object.entries(c).sort((a,b)=>b[1]-a[1])
  console.log(`"${t}" -> ${top.length?top.map(([i,n])=>`${i} x${n}`).join(', '):'(none elsewhere)'}`)
}
// is xr-sdk / shapes-xr already used anywhere?
for (const ic of ['xr-sdk','shapes-xr','hand','motion','audio','photo','scan','package','layer']) {
  const n=await p.page.count({where:{icon:ic}})
  console.log(`  ${ic.padEnd(12)} used on ${n} page(s)`)
}
await p.$disconnect()

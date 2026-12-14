import { PrismaClient } from '../src/generated/prisma/index.js'
const p = new PrismaClient()
const [dT,dI,pT,pI,pPub,rT,rI] = await Promise.all([
  p.domain.count(), p.domain.count({where:{icon:{not:null}}}),
  p.page.count(), p.page.count({where:{icon:{not:null}}}),
  p.page.count({where:{icon:{not:null},status:'PUBLISHED'}}),
  p.roadmapNode.count(), p.roadmapNode.count({where:{icon:{not:null}}}),
])
const pct=(a,b)=>b?((a/b)*100).toFixed(1)+'%':'-'
console.log(`Domains      ${dI}/${dT}  (${pct(dI,dT)})`)
console.log(`Pages        ${pI}/${pT}  (${pct(pI,pT)})   published w/ icon: ${pPub}`)
console.log(`RoadmapNodes ${rI}/${rT}  (${pct(rI,rT)})`)
const emoji=/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u
const ds=await p.domain.findMany({where:{icon:{not:null}},select:{name:true}})
const ps=await p.page.findMany({where:{icon:{not:null}},select:{title:true}})
const dBad=ds.filter(d=>emoji.test(d.name))
const pBad=ps.filter(x=>emoji.test(x.title))
console.log(`\nEMOJI TRAP (icon set + emoji still in name):`)
console.log(`  domains: ${dBad.length}  ${dBad.slice(0,6).map(d=>d.name).join(' | ')}`)
console.log(`  pages:   ${pBad.length}  ${pBad.slice(0,6).map(x=>x.title).join(' | ')}`)
// orphans: icon id stored that no longer resolves
const { ICON_MANIFEST } = await import('../src/lib/icon-manifest.ts').catch(()=>({ICON_MANIFEST:null}))
await p.$disconnect()

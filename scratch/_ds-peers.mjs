import fs from 'node:fs'
import { PrismaClient } from '../src/generated/prisma/index.js'
const prisma = new PrismaClient()
const have = fs.readdirSync('public/icons').filter(f=>f.endsWith('.svg')).map(f=>f.replace(/\.svg$/,''))

// each unresolved id -> search stems to look for on disk
const probes = {
  'ollama':['ollama','llama','lama','llm'],
  'neon4j':['neo','neon','graph'],
  'langchain':['lang','chain'],
  'pincone':['pine','pinecone','vector','search'],
  'newsletter':['newsletter'],
  'lamaindex':['llama','lama','index','rag'],
  'search-1':['search','anomaly','alert'],
  'text':['text','regex','string'],
  'webiste':['website','webs'],
  'table':['table','sheet','spreadsheet','excel'],
  'huggingface':['hugging','hugg','face'],
  'hash':['hash','uuid','key','id-'],
  'd3js':['d3','chartjs','viz','visual'],
  'photo-edit':['photo','image','img','edit'],
  'api-1':['api'],
}
console.log('=== DISK CANDIDATES ===')
for (const [bad, stems] of Object.entries(probes)) {
  const hits = [...new Set(stems.flatMap(s=>have.filter(h=>h.includes(s))))]
  console.log(`  ${bad.padEnd(13)} -> ${hits.join(', ') || '(none)'}`)
}

console.log('\n=== PEER USAGE (same title elsewhere) ===')
const titles = ['Open-Source LLMs','Graph Databases','LLM Application Frameworks','Vector Search','Newsletters',
 'Retrieval-Augmented','Anomaly Detection','AI Agent Frameworks','Regex','Learning References',
 'Spreadsheet Automation','Foundation Models','UUID','JavaScript Visualization','Image Processing','API Development']
for (const t of titles) {
  const pages = await prisma.page.findMany({ where:{ title:{contains:t}, icon:{not:null} }, select:{icon:true} })
  const tally={}; pages.forEach(p=>tally[p.icon]=(tally[p.icon]||0)+1)
  const s=Object.entries(tally).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${k} x${v}`).join(', ')
  console.log(`  ${t.padEnd(26)} -> ${s || '(none)'}`)
}
await prisma.$disconnect()

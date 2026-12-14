/**
 * Apply page icons to ONE domain, from a Notion-exported JSON file.
 * ============================================================================
 *
 * WHAT THIS WRITES: `Page.icon`, and nothing else.
 *
 * It never touches titles, status, contentType, parentId or any content row. That matters
 * because `Page.icon` is the one field here that is safe to change in bulk: it is cosmetic,
 * it is reversible by setting it back to null, and an unresolvable value renders as nothing
 * rather than breaking a page (see ItemIcon.tsx).
 *
 * WHY A SCRIPT RATHER THAN THE ADMIN PANEL:
 * The admin icon picker is one page at a time. 36 pages is 36 edit-save cycles, and the
 * failure mode of doing that by hand is the one ICON-GUIDE.md §9 warns about — you miss some,
 * and the rows you miss are the ones nobody looks at, so nobody reports them.
 *
 * SAFETY MODEL — three gates, all of which must pass before a single row is written:
 *   1. Every icon id must resolve to a real file in public/icons/. An id that does not
 *      resolve would store a value that renders nothing, silently.
 *   2. Every page id must exist AND belong to the --domain passed on the command line.
 *      This is what stops a mis-pasted export from scattering icons across other domains.
 *   3. No page receiving an icon may still have an emoji in its title (ICON-GUIDE.md §7),
 *      or the visitor sees two icons side by side.
 *
 * Any failure aborts the whole run before the transaction opens. Partial application is
 * worse than none, because it leaves no record of how far it got.
 *
 * USAGE:
 *   node scripts/roadmap/import-icons.mjs --domain <id> --file <json>              (dry run)
 *   node scripts/roadmap/import-icons.mjs --domain <id> --file <json> --commit     (writes)
 *   ... --force    allow overwriting an icon that is already set
 */
import fs from 'node:fs'
import { PrismaClient } from '../../src/generated/prisma/index.js'

// ---------------------------------------------------------------- arguments
const argv = process.argv.slice(2)
const arg = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null }
const DOMAIN_ID = arg('--domain')
const FILE      = arg('--file')
const COMMIT    = argv.includes('--commit')
const FORCE     = argv.includes('--force')

if (!DOMAIN_ID || !FILE) {
  console.error('usage: --domain <domainId> --file <rows.json> [--commit] [--force]')
  process.exit(1)
}

const prisma = new PrismaClient()

// Emoji detection. Deliberately broad: pictographs, dingbats, arrows, variation
// selectors and ZWJ, because titles here use sequences like 👩‍💻 (ZWJ) and ☎️ (VS16).
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/u

async function main() {
  // ----------------------------------------------------------- load + domain
  const rows = JSON.parse(fs.readFileSync(FILE, 'utf8'))
  const domain = await prisma.domain.findUnique({
    where: { id: DOMAIN_ID },
    select: { id: true, slug: true, name: true },
  })
  if (!domain) { console.error(`✗ no domain with id ${DOMAIN_ID}`); process.exit(1) }

  console.log(`domain : ${domain.name}  (${domain.slug})`)
  console.log(`file   : ${FILE}  —  ${rows.length} rows`)
  console.log(`mode   : ${COMMIT ? 'COMMIT (will write)' : 'DRY RUN (no writes)'}${FORCE ? ' --force' : ''}\n`)

  // --------------------------------------------- GATE 1: icon files resolve
  const have = new Set(
    fs.readdirSync('public/icons').filter(f => f.endsWith('.svg')).map(f => f.replace(/\.svg$/, ''))
  )
  const unresolved = rows.filter(r => r.icon && !have.has(r.icon))

  // --------------------------------------- GATE 2: pages exist, right domain
  const pages = await prisma.page.findMany({
    where: { id: { in: rows.map(r => r.id).filter(Boolean) } },
    select: { id: true, title: true, slug: true, icon: true, domainId: true },
  })
  const byId = new Map(pages.map(p => [p.id, p]))
  const notFound   = rows.filter(r => r.id && !byId.has(r.id))
  const wrongDom   = rows.filter(r => byId.get(r.id) && byId.get(r.id).domainId !== DOMAIN_ID)

  // ------------------------------------------------ GATE 3: the emoji trap
  const emojiTrap = rows.filter(r => r.icon && byId.get(r.id) && EMOJI.test(byId.get(r.id).title))

  const problems = [
    ['icon file missing',        unresolved, r => `"${r.icon}"  ${r.title}`],
    ['page id not in database',  notFound,   r => `${r.id}  ${r.title}`],
    ['page belongs to another domain', wrongDom, r => `${r.title}`],
    ['emoji still in title',     emojiTrap,  r => `${r.icon} -> ${byId.get(r.id).title}`],
  ].filter(([, list]) => list.length > 0)

  if (problems.length) {
    console.error('✗ ABORTED — nothing was written.\n')
    for (const [label, list, fmt] of problems) {
      console.error(`  ${label}  (${list.length})`)
      list.forEach(r => console.error(`      ${fmt(r)}`))
    }
    process.exit(1)
  }

  // ------------------------------------------------------- plan the changes
  const toSet = [], unchanged = [], skipped = [], wouldOverwrite = []
  for (const r of rows) {
    const db = byId.get(r.id); if (!db) continue
    const want = r.icon || null
    if (!want)                  skipped.push({ db })
    else if (want === db.icon)  unchanged.push({ db, want })
    else if (db.icon && !FORCE) wouldOverwrite.push({ db, want })
    else                        toSet.push({ db, want })
  }

  if (wouldOverwrite.length) {
    console.error(`✗ ABORTED — ${wouldOverwrite.length} page(s) already have a different icon.`)
    console.error('  Re-run with --force to replace them:\n')
    wouldOverwrite.forEach(({ db, want }) =>
      console.error(`      ${db.icon} -> ${want}   ${db.title}`))
    process.exit(1)
  }

  console.log(`SET ${toSet.length}   UNCHANGED ${unchanged.length}   SKIP ${skipped.length}\n`)
  toSet.forEach(({ db, want }, i) =>
    console.log(`  ${String(i + 1).padStart(2)}. ${want.padEnd(26)} -> ${db.title}`))

  if (!COMMIT) {
    console.log('\nDRY RUN — nothing written. Re-run with --commit to apply.')
    return
  }

  // ------------------------------------------------------------ write
  // One transaction: either all 36 land or none do, so a mid-run failure cannot
  // leave the domain half-iconned with no record of where it stopped.
  await prisma.$transaction(
    toSet.map(({ db, want }) =>
      prisma.page.update({ where: { id: db.id }, data: { icon: want } }))
  )
  console.log(`\n✓ COMMITTED — ${toSet.length} page(s) updated.`)
}

main()
  .catch(e => { console.error('✗', e.message); process.exit(1) })
  .finally(() => prisma.$disconnect())

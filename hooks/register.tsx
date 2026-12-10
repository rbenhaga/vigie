import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Busy, DiskProbe, FastProbe } from '../types'

// vigie: shows what Claude takes up on the machine. Read-only: the mod measures
// and warns, it deletes nothing and stops no process.

const PANE = 'vigie'
const TITLE = 'Vigie'

// Sessions share the measurements through `$.store`: a single probe runs at a
// time on the machine, however many sessions are open.
const FAST_EVERY_MS = 2 * 60_000
const FAST_FRESH_MS = 100_000
const FAST_CLAIM_MS = 45_000
const DISK_CHECK_MS = 30 * 60_000
const DISK_FRESH_MS = 6 * 60 * 60_000
const DISK_CLAIM_MS = 12 * 60_000

// Alert thresholds.
const TREE_MAX_MB = 8 * 1024
const CLAUDE_TEMP_MAX_MB = 5 * 1024
const PROFILES_MAX_MB = 2 * 1024
const CROWD_MAX = 1000

// The colours of a bar's parts, in order; the rest is grey.
const HUES = ['#2c84db', '#e8743b', '#12b5a0', '#e5a50a', '#8a63d2']
const REST = '#8c8c8c'
const FREE = '#c9c9c9'

const fast = atom({ plugin: 'vigie', key: 'fast' } as const, null, {
  shape: 'fast-1',
})
const disk = atom({ plugin: 'vigie', key: 'disk' } as const, null, {
  shape: 'disk-1',
})
const busy = atom(
  { plugin: 'vigie', key: 'busy' } as const,
  { fast: false, disk: false },
  { shape: 'busy-1' },
)

// The mod speaks English or French. Its `language` option names one, or
// `auto` (the default) follows the language of the machine. Following the
// machine also covers a copy of the mod loaded under another name, whose
// stored option the engine does not find.
type Lang = 'en' | 'fr'
let lang: Lang = 'en'
let choice: unknown = 'auto'

const pickLang = (named?: string): Lang => {
  if (choice === 'fr' || choice === 'en') return choice
  if (named) return /^fr([_.@-]|$)/i.test(named) ? 'fr' : 'en'
  try {
    return /^fr\b/i.test(new Intl.DateTimeFormat().resolvedOptions().locale) ? 'fr' : 'en'
  } catch {
    return 'en'
  }
}

// The language the environment names, as POSIX reads it: LC_ALL, then
// LC_MESSAGES, then LANG. `C` and `POSIX` name none.
const named = (...values: (string | undefined)[]): string | undefined =>
  values.find(v => v && !/^(C|POSIX)(\.|$)/.test(v))

const group = (n: number, sep: string): string =>
  String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, sep)

const EN = {
  decimal: '.',
  thousands: ',',
  gb: 'GB',
  mb: 'MB',
  percent: (n: string) => `${n}%`,
  justNow: 'just now',
  minAgo: (n: number) => `${n} min ago`,
  hoursAgo: (n: number) => `${n} h ago`,
  daysAgo: (n: number) => `${n} d ago`,
  command:
    'What Claude takes up on this machine: memory, processes, open servers, temporary files',
  alertTree: (n: number, s: string) => `Claude and its ${n} processes use ${s} of memory.`,
  alertTemp: (s: string) => `Claude's temporary files take up ${s}.`,
  alertProfiles: (n: string, s: string) =>
    `${n} forgotten test browser profiles take up ${s}.`,
  alertCrowd: (n: string, name: string) =>
    `${n} temporary folders named “${name}” were never cleaned up.`,
  failed: 'The measurement failed.',
  failedWith: 'The measurement failed: ',
  first: 'Vigie is taking its first measurement.',
  allGood: 'All good: nothing is overflowing on this machine.',
  memoryGood: 'Nothing is overflowing in memory, and the disk has not been measured yet.',
  others: (n: number) =>
    n === 1 ? 'Vigie also notes one other point.' : `Vigie also notes ${n} other points.`,
  servers: (n: number) =>
    n === 0 ? 'No server is open.' : n === 1 ? 'One server is open.' : `${n} servers are open.`,
  memoryLine: (free: string, total: string, tree: string, n: number) =>
    `There is ${free} of memory left out of ${total}, and Claude uses ${tree} across ${n} processes.`,
  diskLine: (total: string, temp: string) =>
    `Claude takes up ${total} on disk, including ${temp} of temporary files.`,
  measuring: 'Vigie is measuring the disk, which can take a few minutes.',
  detail: 'The details are in the Vigie pane.',
  procs: (name: string, n: number) => `${name}, ${n} ${n === 1 ? 'process' : 'processes'}`,
  otherProcs: 'Other processes started by Claude',
  partHome: "Claude's history and settings",
  partApp: 'App data',
  partTemp: "Claude's temporary files",
  partProfiles: 'Test browser profiles',
  toastOne: (text: string) => `Vigie: ${text}`,
  toastMany: (n: number) => `Vigie found ${n} points worth a look, detailed in /vigie.`,
  memory: 'Memory',
  memoryRead: (ago: string) => `read ${ago}`,
  forClaude: (s: string) => `${s} for Claude`,
  ofTotal: (pct: number, total: string) => `${pct}% of ${total}`,
  memoryAlt: (s: string) => `Claude and what it started use ${s} of memory.`,
  memoryNote: (n: number, free: string) =>
    `Claude and what it started count ${n} processes. ${free} is still free on this machine.`,
  disk: 'Disk',
  diskRead: (ago: string) => `measured ${ago}`,
  diskAlt: (s: string) => `Claude takes up ${s} on disk.`,
  diskNote: (free: string) => `${free} is still free on the disk.`,
  diskNotYet: 'The disk has not been measured yet.',
  openServers: 'Open servers',
  noServer: 'No development server is open.',
  port: (n: number) => `Port ${n}`,
  toLookAt: 'Worth a look',
  refresh: 'Refresh memory',
  measureDisk: 'Measure the disk',
  footer: 'Vigie measures without deleting anything.',
}

const FR: typeof EN = {
  decimal: ',',
  thousands: ' ',
  gb: 'Go',
  mb: 'Mo',
  percent: n => `${n} %`,
  justNow: "à l'instant",
  minAgo: n => `il y a ${n} min`,
  hoursAgo: n => `il y a ${n} h`,
  daysAgo: n => `il y a ${n} j`,
  command:
    'Ce que Claude occupe sur le poste : mémoire, processus, serveurs ouverts, fichiers temporaires',
  alertTree: (n, s) => `Claude et ses ${n} processus occupent ${s} de mémoire vive.`,
  alertTemp: s => `Les fichiers temporaires de Claude pèsent ${s}.`,
  alertProfiles: (n, s) => `${n} profils de navigateur de test oubliés occupent ${s}.`,
  alertCrowd: (n, name) => `${n} dossiers temporaires « ${name} » n'ont jamais été nettoyés.`,
  failed: 'La mesure a échoué.',
  failedWith: 'La mesure a échoué : ',
  first: 'Vigie prend sa première mesure.',
  allGood: 'Tout va bien : rien ne déborde sur ce poste.',
  memoryGood: "Rien ne déborde en mémoire, et le disque n'est pas encore mesuré.",
  others: n =>
    n === 1 ? 'Vigie relève aussi un autre point.' : `Vigie relève aussi ${n} autres points.`,
  servers: n =>
    n === 0
      ? "Aucun serveur n'est ouvert."
      : n === 1
        ? 'Un serveur est ouvert.'
        : `${n} serveurs sont ouverts.`,
  memoryLine: (free, total, tree, n) =>
    `Il reste ${free} de mémoire vive sur ${total}, et Claude en occupe ${tree} avec ${n} processus.`,
  diskLine: (total, temp) =>
    `Claude occupe ${total} sur le disque, dont ${temp} de fichiers temporaires.`,
  measuring: 'Vigie mesure le disque, cela peut prendre quelques minutes.',
  detail: 'Le détail est dans le panneau Vigie.',
  procs: (name, n) => `${name}, ${n} processus`,
  otherProcs: 'Autres processus lancés par Claude',
  partHome: 'Historique et réglages de Claude',
  partApp: "Données de l'application",
  partTemp: 'Temporaires de Claude',
  partProfiles: 'Profils de navigateur de test',
  toastOne: text => `Vigie : ${text}`,
  toastMany: n => `Vigie relève ${n} points à regarder, détaillés dans /vigie.`,
  memory: 'Mémoire vive',
  memoryRead: ago => `relevée ${ago}`,
  forClaude: s => `${s} pour Claude`,
  ofTotal: (pct, total) => `${pct} % des ${total}`,
  memoryAlt: s => `Claude et ce qu'il a lancé occupent ${s} de mémoire vive.`,
  memoryNote: (n, free) =>
    `Claude et ce qu'il a lancé comptent ${n} processus. Il reste ${free} libres sur le poste.`,
  disk: 'Disque',
  diskRead: ago => `mesuré ${ago}`,
  diskAlt: s => `Claude occupe ${s} sur le disque.`,
  diskNote: free => `Il reste ${free} libres sur le disque.`,
  diskNotYet: "Le disque n'est pas encore mesuré.",
  openServers: 'Serveurs ouverts',
  noServer: "Aucun serveur de développement n'est ouvert.",
  port: n => `Port ${n}`,
  toLookAt: 'À regarder',
  refresh: 'Actualiser la mémoire',
  measureDisk: 'Mesurer le disque',
  footer: 'Vigie mesure sans rien supprimer.',
}

const t = (): typeof EN => (lang === 'fr' ? FR : EN)

const size = (mb: number): string =>
  mb >= 1024
    ? `${(mb / 1024).toFixed(1).replace('.', t().decimal)} ${t().gb}`
    : `${Math.round(mb)} ${t().mb}`

const gigas = (gb: number): string => `${Math.round(gb)} ${t().gb}`

const count = (n: number): string => group(n, t().thousands)

const share = (part: number, whole: number): string =>
  whole > 0 ? t().percent(((100 * part) / whole).toFixed(1).replace('.', t().decimal)) : ''

const ago = (at: number, now: number): string => {
  const min = Math.max(0, Math.round((now - at) / 60_000))
  if (min < 1) return t().justNow
  if (min < 60) return t().minAgo(min)
  const h = Math.floor(min / 60)

  return h < 24 ? t().hoursAgo(h) : t().daysAgo(Math.floor(h / 24))
}

// An alert is a whole sentence, with its figure.
type Alert = { key: string; text: string }

const alerts = (f: FastProbe | null, d: DiskProbe | null): Alert[] => {
  const list: Alert[] = []
  // Only what comes from Claude: the rest of the machine raises no alert.
  if (f) {
    if (f.treeMb > TREE_MAX_MB)
      list.push({ key: 'tree', text: t().alertTree(f.treeCount, size(f.treeMb)) })
  }
  if (d) {
    if (d.claudeTempMb > CLAUDE_TEMP_MAX_MB)
      list.push({ key: 'claude-temp', text: t().alertTemp(size(d.claudeTempMb)) })
    if (d.profileMb > PROFILES_MAX_MB)
      list.push({
        key: 'profiles',
        text: t().alertProfiles(count(d.profileCount), size(d.profileMb)),
      })
    for (const g of d.tempCrowd ?? [])
      if (g.count >= CROWD_MAX)
        list.push({ key: `crowd:${g.name}`, text: t().alertCrowd(count(g.count), g.name) })
  }

  return list
}

// The top sentence of /vigie: the state of the machine in one line.
const headline = (f: FastProbe | null, d: DiskProbe | null, b: Busy): string => {
  if (!f && !d) return b.error ? t().failed : t().first
  const warn = alerts(f, d)
  if (warn.length > 0) return warn[0]!.text

  return d ? t().allGood : t().memoryGood
}

// The answer of /vigie: a few lines, the detail is in the pane.
const report = (f: FastProbe | null, d: DiskProbe | null, b: Busy): string => {
  const warn = alerts(f, d)
  const lines = [headline(f, d, b)]
  if (warn.length > 1) lines.push(t().others(warn.length - 1))
  if (f)
    lines.push(
      `${t().memoryLine(size(f.ramFreeMb), size(f.ramTotalMb), size(f.treeMb), f.treeCount)} ${t().servers(f.ports.length)}`,
    )
  lines.push(d ? t().diskLine(size(diskTotal(d)), size(d.claudeTempMb)) : t().measuring)
  lines.push(t().detail)

  return lines.join('\n')
}

// One part of a bar: its name, its weight, its colour.
type Part = { name: string; mb: number; color: string; isWarned?: boolean }

// Claude's memory only: its processes and those it started, grouped by name.
const memParts = (f: FastProbe): Part[] => {
  const mine = f.procs
    .filter(p => p.underClaude > 0)
    .map(p => ({
      name: p.name,
      count: p.underClaude,
      // An old measurement lacks Claude's share: take the whole group.
      mb: Math.min(f.treeMb, p.claudeMb ?? p.mb),
    }))
    .sort((a, b) => b.mb - a.mb)
    .slice(0, 4)
  const named = mine.reduce((sum, p) => sum + p.mb, 0)
  const rest = Math.max(0, f.treeMb - named)

  return [
    ...mine.map((p, i) => ({
      name: t().procs(p.name, p.count),
      mb: p.mb,
      color: HUES[i]!,
    })),
    ...(rest >= 1 ? [{ name: t().otherProcs, mb: rest, color: REST }] : []),
  ]
}

const diskTotal = (d: DiskProbe): number =>
  d.homeMb + d.appMb + d.claudeTempMb + d.profileMb

// Claude's disk only: what it wrote and left behind.
const diskParts = (d: DiskProbe): Part[] => {
  return [
    { name: t().partHome, mb: d.homeMb, color: HUES[0]! },
    { name: t().partApp, mb: d.appMb, color: HUES[1]! },
    {
      name: t().partTemp,
      mb: d.claudeTempMb,
      color: HUES[2]!,
      isWarned: d.claudeTempMb > CLAUDE_TEMP_MAX_MB,
    },
    {
      name: t().partProfiles,
      mb: d.profileMb,
      color: HUES[3]!,
      isWarned: d.profileMb > PROFILES_MAX_MB,
    },
  ]
}

// The stacked bar, drawn as a vector: thin, rounded, one part per colour.
const barSvg = (parts: Part[], whole: number): string => {
  const W = 600
  const H = 10
  let x = 0
  const rects = parts
    .filter(p => p.mb > 0)
    .map(p => {
      const w = Math.max(3, (W * p.mb) / Math.max(1, whole))
      const rect = `<rect x="${x.toFixed(1)}" y="0" width="${Math.max(1, w - 2).toFixed(1)}" height="${H}" rx="2" fill="${p.color}"${p.color === FREE ? ' fill-opacity="0.45"' : ''}/>`
      x += w

      return rect
    })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${rects.join('')}</svg>`
}

async function probe($: EngineInterface, mode: 'fast' | 'disk'): Promise<unknown> {
  // Windows has its PowerShell probe; Linux and macOS share a shell probe.
  const { platform } = await $.session.info()
  const isUnix = platform === 'macos' || platform === 'linux' || platform === 'wsl'
  const ran = await $.process.run(
    isUnix
      ? ['sh', `${$.plugin.root}/scripts/probe.sh`, mode]
      : [
          'powershell.exe',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          `${$.plugin.root}/scripts/probe.ps1`,
          '-Mode',
          mode,
        ],
    { timeoutMs: mode === 'fast' ? 60_000 : 10 * 60_000 },
  )
  const start = ran.stdout.indexOf('{')
  if (ran.exitCode !== 0 || start < 0)
    throw new Error(`${mode} probe: exit ${ran.exitCode} ${ran.stderr.slice(0, 200)}`)

  return JSON.parse(ran.stdout.slice(start))
}

async function put($: EngineInterface, mode: 'fast' | 'disk', value: unknown): Promise<void> {
  if (mode === 'fast') await update($, fast, () => value as FastProbe)
  else await update($, disk, () => value as DiskProbe)
}

// Two measurements that end together announce one after the other: without
// this queue each would read the list before the other wrote it, and the same
// alert would show twice.
let queue: Promise<void> = Promise.resolve()

function announce($: EngineInterface): Promise<void> {
  queue = queue.then(() => tell($)).catch(() => undefined)

  return queue
}

async function tell($: EngineInterface): Promise<void> {
  const f = await read($, fast)
  const d = await read($, disk)
  // Nothing stays on screen: a new alert shows once, in one short message, and
  // the detail waits in /vigie. The list of what was already said is kept
  // across sessions and reloads.
  const now = alerts(f, d)
  const kept = (await $.store.get('told')) as string[] | undefined
  const told = Array.isArray(kept) ? kept : []
  const fresh = now.filter(a => !told.includes(a.key))
  // An alert that went away is forgotten, to be said again if it comes back;
  // but a probe not read yet makes nothing forgotten.
  const keys = [
    ...now.map(a => a.key),
    ...told.filter(k => (k === 'tree' ? !f : !d) && !now.some(a => a.key === k)),
  ]
  if (fresh.length === 0 && keys.length === told.length) return
  await $.store.set('told', keys)
  if (fresh.length === 1) $.ui.toast(t().toastOne(fresh[0]!.text))
  else if (fresh.length > 1) $.ui.toast(t().toastMany(fresh.length))
}

// One measurement: takes another session's if it is fresh, else claims the
// probe (so a single one runs) and starts it.
async function refresh(
  $: EngineInterface,
  mode: 'fast' | 'disk',
  isForced: boolean,
): Promise<void> {
  const fresh = mode === 'fast' ? FAST_FRESH_MS : DISK_FRESH_MS
  const claim = mode === 'fast' ? FAST_CLAIM_MS : DISK_CLAIM_MS
  try {
    const now = await $.clock.now()
    const kept = (await $.store.get(mode)) as { at?: number } | undefined
    if (kept && typeof kept.at === 'number') {
      await put($, mode, kept)
      if (!isForced && now - kept.at < fresh) return void (await announce($))
    }
    // A measurement asked by hand goes past the fast probe's claim (five
    // seconds); the disk one, long, stays alone.
    const claimed = Number((await $.store.get(`${mode}-claim`)) ?? 0)
    const isHeld = now - claimed < claim
    if (isHeld && !(isForced && mode === 'fast')) return void (await announce($))
    await $.store.set(`${mode}-claim`, now)
    await update($, busy, (b: Busy) => ({ ...b, [mode]: true, error: undefined }))
    try {
      const got = (await probe($, mode)) as Record<string, unknown>
      const value = { ...got, at: await $.clock.now() }
      await $.store.set(mode, value)
      await put($, mode, value)
    } finally {
      await $.store.set(`${mode}-claim`, 0)
      await update($, busy, (b: Busy) => ({ ...b, [mode]: false }))
    }
    await announce($)
  } catch (error) {
    await update($, busy, (b: Busy) => ({
      ...b,
      [mode]: false,
      error: String(error instanceof Error ? error.message : error).slice(0, 300),
    }))
  }
}

export const register: Register = (on, options) => {
  choice = (options as { language?: unknown } | undefined)?.language
  lang = pickLang()

  on('session.start', async ($, e, next) => {
    lang = pickLang(
      named(await $.env.get('LC_ALL'), await $.env.get('LC_MESSAGES'), await $.env.get('LANG')),
    )
    await $.command.register({ name: 'vigie', description: t().command })
    $.clock.after(2_000, () => void refresh($, 'fast', false))
    $.clock.every(FAST_EVERY_MS, () => void refresh($, 'fast', false))
    $.clock.after(20_000, () => void refresh($, 'disk', false))
    $.clock.every(DISK_CHECK_MS, () => void refresh($, 'disk', false))

    return next(e)
  })

  on('command.run', { command: 'vigie' }, async ($, _e) => {
    void $.ui.open({ id: PANE, title: TITLE })
    await refresh($, 'fast', true)
    const f = await read($, fast)
    const d = await read($, disk)
    if (!d) void refresh($, 'disk', false)

    return { text: report(f, d, await read($, busy)) }
  })

  // The pane follows the shape of Claude's own "Context" panel: a figure and
  // its total, a stacked bar, an aligned legend.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e)
    const { Box, Text, Button, Progress } = kit
    const Svg = 'Svg' in kit ? kit.Svg : undefined
    const f = await read($, fast)
    const d = await read($, disk)
    const b = await read($, busy)
    const now = await $.clock.now()
    const warn = alerts(f, d)

    // A section's title, and what is read on the right of the same line.
    const title = (name: string, aside: string) => (
      <Box flexDirection="row" justifyContent="space-between" gap={2}>
        <Text weight="medium">{name}</Text>
        <Text size="caption" dimColor>
          {aside}
        </Text>
      </Box>
    )

    // A section: the figure, the total on the right, the bar, the legend.
    const gauge = (used: string, total: string, parts: Part[], whole: number, alt: string) => (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" gap={2}>
            <Text weight="medium" tabular>
              {used}
            </Text>
            <Text tabular dimColor>
              {total}
            </Text>
          </Box>
          {Svg ? (
            <Svg source={barSvg(parts, whole)} alt={alt} />
          ) : (
            <Box flexDirection="row">
              {parts
                .filter(p => p.mb > 0)
                .map(p => (
                  <Box flexGrow={Math.max(1, Math.round(p.mb))} height={1} backgroundColor={p.color} />
                ))}
            </Box>
          )}
        </Box>
        <Box flexDirection="column">
          {parts.map(p => (
            <Box flexDirection="row" gap={1}>
              <Text color={p.color}>■</Text>
              <Box flexGrow={1} flexShrink={1}>
                <Text dimColor wrap="truncate-end">
                  {p.name}
                </Text>
              </Box>
              {p.isWarned ? (
                <Text tabular color="warning">
                  {size(p.mb)}
                </Text>
              ) : (
                <Text tabular>{size(p.mb)}</Text>
              )}
              <Box width={7} justifyContent="flex-end">
                <Text tabular>{share(p.mb, whole)}</Text>
              </Box>
            </Box>
          ))}
        </Box>
      </Box>
    )

    const memory = f && (
      <Box flexDirection="column" gap={1}>
        {title(t().memory, t().memoryRead(ago(f.at, now)))}
        {gauge(
          t().forClaude(size(f.treeMb)),
          t().ofTotal(Math.round((100 * f.treeMb) / Math.max(1, f.ramTotalMb)), size(f.ramTotalMb)),
          memParts(f),
          f.treeMb,
          t().memoryAlt(size(f.treeMb)),
        )}
        <Text size="caption" dimColor>
          {t().memoryNote(f.treeCount, size(f.ramFreeMb))}
        </Text>
      </Box>
    )

    const storage = d ? (
      <Box flexDirection="column" gap={1}>
        {title(t().disk, t().diskRead(ago(d.at, now)))}
        {gauge(
          t().forClaude(size(diskTotal(d))),
          t().ofTotal(
            Math.round((100 * diskTotal(d)) / Math.max(1, d.diskTotalGb * 1024)),
            gigas(d.diskTotalGb),
          ),
          diskParts(d),
          diskTotal(d),
          t().diskAlt(size(diskTotal(d))),
        )}
        <Text size="caption" dimColor>
          {t().diskNote(gigas(d.diskFreeGb))}
        </Text>
      </Box>
    ) : (
      <Box flexDirection="column">
        {title(t().disk, '')}
        {!b.disk && <Text dimColor>{t().diskNotYet}</Text>}
      </Box>
    )

    const servers = f && (
      <Box flexDirection="column">
        {title(t().openServers, String(f.ports.length))}
        {f.ports.length === 0 && <Text dimColor>{t().noServer}</Text>}
        {f.ports.map(p => (
          <Box flexDirection="row" justifyContent="space-between" gap={2}>
            <Text dimColor>{t().port(p.port)}</Text>
            <Text tabular>
              {p.name}, PID {p.pid}
            </Text>
          </Box>
        ))}
      </Box>
    )

    return (
      <Box flexDirection="column" gap={2}>
        {!f && !b.error && <Text dimColor>{t().first}</Text>}
        {b.error && <Text color="error">{`${t().failedWith}${b.error}`}</Text>}
        {memory}
        {storage}
        {b.disk && <Progress label={t().measuring} />}
        {servers}
        {warn.length > 0 && (
          <Box flexDirection="column">
            {title(t().toLookAt, String(warn.length))}
            {warn.slice(0, 6).map(a => (
              <Text dimColor>{a.text}</Text>
            ))}
          </Box>
        )}
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1}>
            <Button key="fast" variant="secondary" onPress={() => refresh($, 'fast', true)}>
              {t().refresh}
            </Button>
            <Button key="disk" variant="secondary" onPress={() => void refresh($, 'disk', true)}>
              {t().measureDisk}
            </Button>
          </Box>
          <Text size="caption" dimColor>
            {t().footer}
          </Text>
        </Box>
      </Box>
    )
  })
}

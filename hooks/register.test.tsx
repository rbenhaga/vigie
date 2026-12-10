import { expect, test } from 'claude-code/testing'

const FAST = {
  mode: 'fast',
  ramTotalMb: 32127,
  ramFreeMb: 7215,
  treeCount: 101,
  treeMb: 6883,
  procs: [
    { name: 'claude', count: 19, mb: 4029, underClaude: 19, claudeMb: 4029 },
    { name: 'node', count: 29, mb: 1848, underClaude: 27, claudeMb: 1700 },
    { name: 'chrome', count: 12, mb: 2100, underClaude: 0, claudeMb: 0 },
  ],
  ports: [{ port: 8790, name: 'node', pid: 19496, underClaude: false }],
  otherPorts: 15,
}

const DISK = {
  mode: 'disk',
  tookSec: 120,
  diskTotalGb: 952,
  diskFreeGb: 205,
  homeMb: 16920,
  homeFiles: 18827,
  homeTop: [{ name: 'projects', mb: 16751, files: 10849, scripts: 12 }],
  appMb: 13554,
  appFiles: 40099,
  tempMb: 22004,
  tempFiles: 224371,
  tempScripts: 32691,
  tempDirs: 45000,
  looseMb: 10,
  looseFiles: 30,
  claudeTempMb: 6560,
  claudeTempFiles: 58696,
  claudeTempScripts: 19357,
  tempTop: [{ name: 'claude', count: 1, mb: 6560, files: 58696, days: 0 }],
  tempCrowd: [{ name: 'build*', count: 28754, mb: 300, files: 90000, days: 0 }],
  profileCount: 904,
  profileMb: 6019,
  binMb: 487,
  binFiles: 594,
}

const out = (value: unknown) => ({
  value: {
    exitCode: 0,
    stdout: JSON.stringify(value),
    stderr: '',
    isStdoutTruncated: false,
    isStderrTruncated: false,
  },
})

test('/vigie follows the language of the machine when none is chosen', async ($, on) => {
  let machine = ''
  on('env.get', (_, e) => ({ value: e.name === 'LANG' ? machine : undefined }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }))
  on('command.register', () => ({ value: { command: 'vigie' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('process.run', () => out(FAST))
  on('clock.now', () => ({ value: 1_797_000_123_456 }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.after', () => ({ value: undefined }))

  const said: string[] = []
  for (const locale of ['fr_CA.UTF-8', 'de_DE.UTF-8']) {
    machine = locale
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    const ran = await $.command.run({ command: 'vigie', args: '' } as never)
    said.push(String((ran as { text?: string }).text))
  }

  expect(said[0]).toContain('Claude en occupe 6,7 Go avec 101 processus.')
  expect(said[1]).toContain('Claude uses 6.7 GB across 101 processes.')
})

test('/vigie answers and draws in English when asked', { options: { language: 'en' } }, async ($, on) => {
  const kept = new Map<string, unknown>()
  const toasts: string[] = []
  on('env.get', () => ({ value: undefined }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }))
  on('command.register', () => ({ value: { command: 'vigie' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))

    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('store.get', (_, e) => ({ value: kept.get(e.key) }))
  on('store.set', (_, e) => {
    kept.set(e.key, e.value)

    return { value: undefined }
  })
  const argvs: string[][] = []
  on('process.run', (_, e) => {
    argvs.push(e.argv.map(String))

    return out(FAST)
  })
  const NOW = 1_797_000_123_456
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.after', () => ({ value: undefined }))
  kept.set('disk', { ...DISK, at: NOW - 61_000 })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run({ command: 'vigie', args: '' } as never)
  const text = String((ran as { text?: string }).text)

  expect(text).toContain("Claude's temporary files take up 6.4 GB.")
  expect(text).toContain('Vigie also notes 2 other points.')
  expect(text).toContain('Claude uses 6.7 GB across 101 processes. One server is open.')
  expect(toasts).toEqual(['Vigie found 3 points worth a look, detailed in /vigie.'])
  expect(argvs.every(a => a[0] === 'powershell.exe')).toBe(true)

  const ui = await $.ui.mount({
    plugin: 'vigie',
    component: 'Pane',
    requestId: 'vigie',
    props: {
      title: 'Vigie',
      isFocused: false,
      bodyColumns: 40,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 20 },
      view: {},
    },
    surface: 'terminal',
  })
  const seen: [RegExp, string][] = [
    [/^6\.7 GB for/, '6.7 GB for Claude'],
    [/of 952 GB/, '4% of 952 GB'],
    [/^node, /, 'node, 27 processes'],
    [/build/, '28,754 temporary folders named “build*” were never cleaned up.'],
    [/^measured /, 'measured 1 min ago'],
    [/without deleting/, 'Vigie measures without deleting anything.'],
  ]
  for (const [pattern, whole] of seen)
    expect((await ui.find({ type: 'Text', text: pattern }))?.text).toBe(whole)
  await ui.unmount()
})

test('/vigie mesure, résume et dessine le panneau en français', { options: { language: 'fr' } }, async ($, on) => {
  const kept = new Map<string, unknown>()
  const modes: string[] = []
  const toasts: string[] = []
  const argvs: string[][] = []
  on('env.get', () => ({ value: undefined }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'linux' } }))
  on('command.register', () => ({ value: { command: 'vigie' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))

    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('store.get', (_, e) => ({ value: kept.get(e.key) }))
  on('store.set', (_, e) => {
    kept.set(e.key, e.value)

    return { value: undefined }
  })
  on('process.run', (_, e) => {
    const mode = String(e.argv[e.argv.length - 1])
    modes.push(mode)
    argvs.push(e.argv.map(String))

    return out(mode === 'disk' ? DISK : FAST)
  })

  // Une mesure du disque laissée par une autre session, encore fraîche.
  const NOW = 1_797_000_123_456
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.after', () => ({ value: undefined }))
  kept.set('disk', { ...DISK, at: NOW - 61_000 })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // Le moteur pose lui-même l'origine et la présentation de la commande.
  const ran = await $.command.run({ command: 'vigie', args: '' } as never)
  const text = String((ran as { text?: string }).text)

  expect(modes.includes('fast')).toBe(true)
  expect(modes.includes('disk')).toBe(false)
  expect(text.split('\n').length).toBe(5)
  expect(text).toContain('Les fichiers temporaires de Claude pèsent 6,4 Go.')
  expect(text).toContain('Vigie relève aussi 2 autres points.')
  expect(text).toContain('Claude en occupe 6,7 Go avec 101 processus. Un serveur est ouvert.')
  expect(text).toContain('Claude occupe 42,0 Go sur le disque, dont 6,4 Go de fichiers temporaires.')
  // Un seul message pour les trois alertes, et rien de plus à la mesure suivante.
  expect(toasts).toEqual(['Vigie relève 3 points à regarder, détaillés dans /vigie.'])
  expect(argvs.every(a => a[0] === 'sh' && String(a[1]).endsWith('/scripts/probe.sh'))).toBe(true)
  await $.command.run({ command: 'vigie', args: '' } as never)
  expect(toasts.length).toBe(1)

  // Ce que le panneau doit montrer, sur chaque surface.
  const seen: [RegExp, string][] = [
    [/^6,7 Go pour/, '6,7 Go pour Claude'],
    [/des 31,4 Go/, '21 % des 31,4 Go'],
    [/^42,0 Go pour/, '42,0 Go pour Claude'],
    [/des 952 Go/, '4 % des 952 Go'],
    [/^node, /, 'node, 27 processus'],
    [/^Autres processus/, 'Autres processus lancés par Claude'],
    [/^Profils de navigateur/, 'Profils de navigateur de test'],
    [/build/, "28 754 dossiers temporaires « build* » n'ont jamais été nettoyés."],
    [/^relevée/, "relevée à l'instant"],
    [/^mesuré /, 'mesuré il y a 1 min'],
    [/sans rien supprimer/, 'Vigie mesure sans rien supprimer.'],
  ]
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const)
    {
      const ui = await $.ui.mount({
        plugin: 'vigie',
        component: 'Pane',
        requestId: 'vigie',
        props: {
          title: 'Vigie',
          isFocused: false,
          bodyColumns: 40,
          placement: 'dock',
          scroll: { offset: 0, bodyRows: 20 },
          view: {},
        },
        surface,
      })
      for (const [pattern, whole] of seen)
        expect((await ui.find({ type: 'Text', text: pattern }))?.text).toBe(whole)
      await ui.unmount()
    }
})

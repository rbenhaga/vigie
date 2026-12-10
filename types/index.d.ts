/** Un groupe de processus du même nom. */
export type ProcGroup = {
  name: string
  count: number
  mb: number
  /** Combien descendent d'un claude.exe. */
  underClaude: number
  /** La mémoire de ceux-là seulement, en Mo (absente d'une mesure ancienne). */
  claudeMb?: number
}

/** Un port en écoute tenu par un outil de développement ou par Claude. */
export type OpenPort = {
  port: number
  name: string
  pid: number
  underClaude: boolean
}

/** La sonde rapide : mémoire vive, processus, ports. */
export type FastProbe = {
  at: number
  ramTotalMb: number
  ramFreeMb: number
  treeCount: number
  treeMb: number
  procs: ProcGroup[]
  ports: OpenPort[]
  otherPorts: number
}

export type DirRow = {
  name: string
  mb: number
  files: number
  scripts: number
}

/** Des dossiers temporaires de même préfixe, comptés ensemble. */
export type TempGroup = {
  name: string
  count: number
  mb: number
  files: number
  /** Âge en jours du plus récent. */
  days: number
}

/** La sonde disque : caches, temporaires, corbeille. */
export type DiskProbe = {
  at: number
  tookSec: number
  diskTotalGb: number
  diskFreeGb: number
  homeMb: number
  homeFiles: number
  homeTop: DirRow[]
  appMb: number
  appFiles: number
  tempMb: number
  tempFiles: number
  tempScripts: number
  tempDirs: number
  looseMb: number
  looseFiles: number
  claudeTempMb: number
  claudeTempFiles: number
  claudeTempScripts: number
  tempTop: TempGroup[]
  tempCrowd: TempGroup[]
  profileCount: number
  profileMb: number
  binMb: number
  binFiles: number
}

export type Busy = { fast: boolean; disk: boolean; error?: string }


declare module 'claude-code' {
  interface PluginState {
    vigie: {
      fast: Shaped<FastProbe | null>
      disk: Shaped<DiskProbe | null>
      busy: Shaped<Busy>
    }
  }
}

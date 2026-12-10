# Vigie

Vigie is a mod for Claude Code and the Claude desktop app. It shows what Claude
takes up on your machine: memory, processes, open servers, temporary files and
forgotten test browser profiles. Vigie is read-only: it measures and warns, it
deletes nothing and it stops no process.

*Vigie est un mod pour Claude Code et l'app Claude. Il montre ce que Claude
occupe sur votre poste : mémoire vive, processus, serveurs ouverts, fichiers
temporaires. Vigie mesure et prévient, il ne supprime rien.*

## What it does

- `/vigie` answers in a few lines and opens a pane beside the chat.
- The pane shows the memory used by Claude and by what Claude started, grouped
  by process name, then the disk space Claude takes up (history and settings,
  app data, temporary files, test browser profiles), then the development
  servers that are still listening.
- Vigie measures memory every two minutes and the disk every six hours. Sessions
  share the measurements, so a single probe runs at a time on the machine.
- When something overflows, Vigie says it once in a short message. Nothing stays
  on screen, and the detail waits in `/vigie`.

Vigie raises an alert when:

- Claude and its processes use more than 8 GB of memory;
- Claude's temporary files take up more than 5 GB;
- forgotten test browser profiles (Playwright, Puppeteer, Chrome) take up more
  than 2 GB;
- a family of temporary folders counts 1,000 folders or more.

## Install

In Claude Code, at the prompt:

```
/plugin install vigie --marketplace rbenhaga/vigie
```

From a shell:

```
claude plugin install vigie --marketplace rbenhaga/vigie
```

In the Claude desktop app: click **+** next to the prompt box, then **Plugins**,
then **Add marketplace** with `rbenhaga/vigie`, then **Add plugin**.

## Language

Vigie follows the language of the machine: French on a French machine, English
everywhere else. To choose yourself, set the `language` option to `en` or `fr`
when you install the mod, or later with:

```
claude plugin configure vigie
```

## Platforms

| Platform | Probe | Status |
| --- | --- | --- |
| Windows | `scripts/probe.ps1` (PowerShell) | tested |
| Linux and WSL | `scripts/probe.sh` (POSIX shell) | tested on Ubuntu |
| macOS | `scripts/probe.sh` | written, not tested yet |

If Vigie misbehaves on macOS, please open an issue with the output of
`sh scripts/probe.sh fast`.

## What Vigie reads

Vigie runs one of its two probe scripts and nothing else. The probes list
processes, listening ports and folder sizes under Claude's own folders and the
temporary folder; on Windows the probe also sizes your recycle bin. Nothing
leaves the machine: Vigie makes no network call.

## Develop

```
claude plugin test .
claude plugin validate .
```

## License

MIT

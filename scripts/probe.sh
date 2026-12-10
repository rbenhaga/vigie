#!/bin/sh
# Sonde du mod vigie pour Linux et macOS. Lecture seule : ne supprime, ne
# deplace et n'arrete rien, et n'ecrit aucun fichier.
#   probe.sh fast : memoire vive, processus, ports en ecoute.
#   probe.sh disk : taille des dossiers que Claude remplit.
# Ecrit un seul objet JSON sur la sortie standard.
MODE="${1:-fast}"
LC_ALL=C
export LC_ALL
OS="$(uname -s)"

if [ "$MODE" = "fast" ]; then
  if [ "$OS" = "Darwin" ]; then
    total=$(( $(sysctl -n hw.memsize) / 1048576 ))
    free=$(vm_stat | awk '
      /page size of/ { for (i = 1; i <= NF; i++) if ($i ~ /^[0-9]+$/) ps = $i }
      /^Pages free|^Pages inactive|^Pages speculative/ { v = $NF; gsub(/\./, "", v); n += v }
      END { if (ps == 0) ps = 4096; printf "%d", n * ps / 1048576 }')
  else
    total=$(awk '/^MemTotal:/ { printf "%d", $2 / 1024 }' /proc/meminfo)
    free=$(awk '/^MemAvailable:/ { printf "%d", $2 / 1024 }' /proc/meminfo)
  fi

  # Les ports en ecoute, une ligne "port pid" chacun.
  ports() {
    if [ "$OS" != "Darwin" ] && command -v ss >/dev/null 2>&1; then
      ss -ltnpH 2>/dev/null | awk '{
        n = split($4, a, ":"); pid = 0
        if (match($0, /pid=[0-9]+/)) pid = substr($0, RSTART + 4, RLENGTH - 4)
        print a[n], pid
      }'
    elif command -v lsof >/dev/null 2>&1; then
      lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR > 1 { n = split($9, a, ":"); print a[n], $2 }'
    fi
  }

  {
    echo "#PS"
    ps -axo pid=,ppid=,rss=,comm=
    echo "#ARGS"
    ps -axo pid=,args=
    echo "#PORTS"
    ports
  } 2>/dev/null | awk -v total="${total:-0}" -v free="${free:-0}" '
    function esc(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); gsub(/[\001-\037]/, " ", s); return s }
    function mb(kb) { return int(kb / 1024 + 0.5) }
    BEGIN {
      nw = split("claude node bun deno python python3 chrome chromium msedge chromedriver pwsh bash sh zsh git esbuild rg java php ruby dotnet", w, " ")
      for (i = 1; i <= nw; i++) watch[w[i]] = 1
      nd = split("claude node bun deno python python3 esbuild java php ruby dotnet chromedriver chrome chromium msedge", dv, " ")
      for (i = 1; i <= nd; i++) dev[dv[i]] = 1
    }
    /^#PS$/ { sec = 1; next }
    /^#ARGS$/ { sec = 2; next }
    /^#PORTS$/ { sec = 3; next }
    sec == 1 {
      pid = $1 + 0
      name = $0
      sub(/^[ \t]*[0-9]+[ \t]+[0-9]+[ \t]+[0-9]+[ \t]+/, "", name)
      sub(/.*\//, "", name)
      sub(/^-/, "", name)
      name = tolower(name)
      # Les processus auxiliaires de l application de bureau comptent avec elle.
      if (name ~ /^claude helper/) name = "claude"
      pids[++np] = pid; parent[pid] = $2 + 0; rss[pid] = $3 + 0; nm[pid] = name
      next
    }
    sec == 2 {
      # Claude installe par npm tourne sous le nom de node.
      if ($0 ~ /@anthropic-ai\/claude-code|claude-code\/cli\.js/) viaNode[$1 + 0] = 1
      next
    }
    sec == 3 { if ($1 + 0 >= 1024) { pp[++npp] = $1 + 0; po[npp] = $2 + 0 } next }
    END {
      # Tout ce qui descend de Claude : ce qu il a lance lui-meme.
      for (i = 1; i <= np; i++) {
        p = pids[i]
        if (nm[p] == "claude" || ((nm[p] == "node" || nm[p] == "bun") && (p in viaNode))) tree[p] = 1
      }
      changed = 1
      while (changed) {
        changed = 0
        for (i = 1; i <= np; i++) {
          p = pids[i]
          if (!(p in tree) && (parent[p] in tree)) { tree[p] = 1; changed = 1 }
        }
      }
      for (i = 1; i <= np; i++) {
        p = pids[i]; n = nm[p]; it = (p in tree)
        if (it) { treeCount++; treeKb += rss[p] }
        if (!(n in watch) && !it) continue
        if (!(n in gc)) { gnames[++ng] = n; gc[n] = 0 }
        gc[n]++; gkb[n] += rss[p]
        if (it) { gu[n]++; gukb[n] += rss[p] }
      }
      printf "{\"mode\":\"fast\",\"ramTotalMb\":%d,\"ramFreeMb\":%d,\"treeCount\":%d,\"treeMb\":%d,\"procs\":[", total, free, treeCount, mb(treeKb)
      for (k = 1; k <= 14 && k <= ng; k++) {
        best = ""
        for (i = 1; i <= ng; i++) { n = gnames[i]; if (!(n in used) && (best == "" || gkb[n] > gkb[best])) best = n }
        used[best] = 1
        printf "%s{\"name\":\"%s\",\"count\":%d,\"mb\":%d,\"underClaude\":%d,\"claudeMb\":%d}", (k > 1 ? "," : ""), esc(best), gc[best], mb(gkb[best]), gu[best], mb(gukb[best])
      }
      printf "],\"ports\":["
      shown = 0; others = 0
      for (k = 1; k <= npp; k++) {
        b = 0
        for (i = 1; i <= npp; i++) if (!(i in taken) && (b == 0 || pp[i] < pp[b])) b = i
        taken[b] = 1
        key = pp[b] "/" po[b]
        if (key in seen) continue
        seen[key] = 1
        n = (po[b] in nm) ? nm[po[b]] : "?"
        it = (po[b] in tree)
        if ((n in dev) || it) {
          if (shown < 20) printf "%s{\"port\":%d,\"name\":\"%s\",\"pid\":%d,\"underClaude\":%s}", (shown > 0 ? "," : ""), pp[b], esc(n), po[b], (it ? "true" : "false")
          shown++
        } else others++
      }
      printf "],\"otherPorts\":%d}\n", others
    }'
  exit 0
fi

# ---- Mode disk -------------------------------------------------------------
started=$(date +%s)
uid=$(id -u)

# La taille d un dossier en Ko ; 0 s il n existe pas.
kb() {
  if [ -d "$1" ]; then du -sk "$1" 2>/dev/null | awk '{ print $1 + 0; exit }'; else echo 0; fi
}

# ~/.claude, dossier par dossier.
homeJson=$(find -H "$HOME/.claude" -mindepth 1 -maxdepth 1 -type d -exec du -sk {} + 2>/dev/null | awk -F '\t' '
  function esc(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); gsub(/[\001-\037]/, " ", s); return s }
  { n = $2; sub(/.*\//, "", n); names[++c] = n; size[c] = $1 + 0; sum += $1 }
  END {
    printf "\"homeMb\":%d,\"homeFiles\":0,\"homeTop\":[", sum / 1024 + 0.5
    for (k = 1; k <= 5 && k <= c; k++) {
      b = 0
      for (i = 1; i <= c; i++) if (!(i in used) && (b == 0 || size[i] > size[b])) b = i
      used[b] = 1
      printf "%s{\"name\":\"%s\",\"mb\":%d,\"files\":0,\"scripts\":0}", (k > 1 ? "," : ""), esc(names[b]), size[b] / 1024 + 0.5
    }
    printf "]"
  }')

# Donnees de l application de bureau.
if [ "$OS" = "Darwin" ]; then
  appDir="$HOME/Library/Application Support/Claude"
else
  appDir="${XDG_CONFIG_HOME:-$HOME/.config}/Claude"
fi
appMb=$(( ($(kb "$appDir") + 512) / 1024 ))

# Dossiers temporaires de l utilisateur : $TMPDIR, et /tmp s il est distinct.
tmpA="${TMPDIR:-/tmp}"
tmpA="${tmpA%/}"
[ -n "$tmpA" ] || tmpA="/tmp"
temps() {
  find -H "$tmpA" -mindepth 1 -maxdepth 1 -type d -user "$uid" -exec du -sk {} + 2>/dev/null
  if [ "$tmpA" != "/tmp" ] && [ "$tmpA" != "/private/tmp" ]; then
    find -H /tmp -mindepth 1 -maxdepth 1 -type d -user "$uid" -exec du -sk {} + 2>/dev/null
  fi
}
tempJson=$(temps | awk -F '\t' '
  function esc(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); gsub(/[\001-\037]/, " ", s); return s }
  function mb(k) { return int(k / 1024 + 0.5) }
  function row(p, starred) {
    return sprintf("{\"name\":\"%s\",\"count\":%d,\"mb\":%d,\"files\":0,\"days\":0}", esc((starred || pc[p] > 1) ? p "*" : first[p]), pc[p], mb(pk[p]))
  }
  {
    n = $2; sub(/.*\//, "", n); k = $1 + 0
    dirs++; sum += k
    if (n == "claude" || n ~ /^claude-/) claude += k
    if (n ~ /^(pw-|scoped_dir|playwright|puppeteer|chrome_|\.org\.chromium|\.com\.google\.Chrome)/) { profCount++; prof += k }
    p = n; sub(/[-_0-9].*$/, "", p); if (p == "") p = n
    if (!(p in pc)) { prefixes[++np] = p; first[p] = n }
    pc[p]++; pk[p] += k
  }
  END {
    printf "\"tempMb\":%d,\"tempFiles\":0,\"tempScripts\":0,\"tempDirs\":%d,\"looseMb\":0,\"looseFiles\":0,", mb(sum), dirs
    printf "\"claudeTempMb\":%d,\"claudeTempFiles\":0,\"claudeTempScripts\":0,\"tempTop\":[", mb(claude)
    for (k = 1; k <= 10 && k <= np; k++) {
      b = ""
      for (i = 1; i <= np; i++) { p = prefixes[i]; if (!(p in usedTop) && (b == "" || pk[p] > pk[b])) b = p }
      usedTop[b] = 1
      printf "%s%s", (k > 1 ? "," : ""), row(b, 0)
    }
    printf "],\"tempCrowd\":["
    shown = 0
    for (k = 1; k <= np && shown < 6; k++) {
      b = ""
      for (i = 1; i <= np; i++) { p = prefixes[i]; if (!(p in usedCrowd) && pc[p] >= 50 && (b == "" || pc[p] > pc[b])) b = p }
      if (b == "") break
      usedCrowd[b] = 1
      printf "%s%s", (shown > 0 ? "," : ""), row(b, 1)
      shown++
    }
    printf "],\"profileCount\":%d,\"profileMb\":%d", profCount, mb(prof)
  }')

diskJson=$(df -Pk "$HOME" 2>/dev/null | awk 'NR == 2 { printf "\"diskTotalGb\":%d,\"diskFreeGb\":%d", $2 / 1048576 + 0.5, $4 / 1048576 + 0.5 }')
[ -n "$diskJson" ] || diskJson='"diskTotalGb":0,"diskFreeGb":0'

printf '{"mode":"disk","tookSec":%d,%s,%s,"appMb":%d,"appFiles":0,%s,"binMb":0,"binFiles":0}\n' \
  "$(( $(date +%s) - started ))" "$diskJson" "$homeJson" "$appMb" "$tempJson"

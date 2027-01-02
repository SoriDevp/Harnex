import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PROBE_TIMEOUT_MS = 8000;

function parseFirstValidPort(output: string): number | undefined {
  const ports = output
    .split(/\r?\n/)
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter((port) => Number.isInteger(port) && port >= 80 && port <= 65535)
    .sort((a, b) => a - b);

  return ports[0];
}

async function findWindowsTreeListeningPortsBatch(
  rootPids: readonly number[],
): Promise<Map<number, number>> {
  const result = new Map<number, number>();
  if (rootPids.length === 0) {
    return result;
  }

  const pidListLiteral = rootPids.join(',');
  const script = [
    '$procs = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId -ErrorAction SilentlyContinue',
    '$listen = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue',
    '$byParent = @{}',
    'foreach ($p in $procs) {',
    '  $ppid = [int]$p.ParentProcessId',
    '  if (-not $byParent.ContainsKey($ppid)) { $byParent[$ppid] = [System.Collections.Generic.List[int]]::new() }',
    '  $byParent[$ppid].Add([int]$p.ProcessId)',
    '}',
    '$portsByPid = @{}',
    'foreach ($c in $listen) {',
    '  $opid = [int]$c.OwningProcess',
    '  $lport = [int]$c.LocalPort',
    '  if ($lport -ge 80 -and $lport -le 65535) {',
    '    if (-not $portsByPid.ContainsKey($opid)) { $portsByPid[$opid] = [System.Collections.Generic.List[int]]::new() }',
    '    $portsByPid[$opid].Add($lport)',
    '  }',
    '}',
    `foreach ($root in @(${pidListLiteral})) {`,
    '  $set = [System.Collections.Generic.HashSet[int]]::new()',
    '  $queue = [System.Collections.Generic.Queue[int]]::new()',
    '  [void]$set.Add([int]$root)',
    '  $queue.Enqueue([int]$root)',
    '  while ($queue.Count -gt 0) {',
    '    $cur = $queue.Dequeue()',
    '    if ($byParent.ContainsKey($cur)) {',
    '      foreach ($child in $byParent[$cur]) {',
    '        if ($set.Add($child)) { $queue.Enqueue($child) }',
    '      }',
    '    }',
    '  }',
    '  $found = [System.Collections.Generic.List[int]]::new()',
    '  foreach ($pidItem in $set) {',
    '    if ($portsByPid.ContainsKey($pidItem)) { $found.AddRange($portsByPid[$pidItem]) }',
    '  }',
    '  if ($found.Count -gt 0) {',
    '    $found.Sort()',
    '    Write-Output "$root=$($found[0])"',
    '  }',
    '}',
  ].join('\n');

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: PROBE_TIMEOUT_MS, windowsHide: true },
    );
    for (const line of stdout.split(/\r?\n/)) {
      const match = /^(\d+)=(\d+)$/.exec(line.trim());
      if (!match?.[1] || !match[2]) {
        continue;
      }
      const rootPid = Number.parseInt(match[1], 10);
      const port = Number.parseInt(match[2], 10);
      if (
        Number.isInteger(rootPid) &&
        rootPid > 0 &&
        Number.isInteger(port) &&
        port >= 80 &&
        port <= 65535
      ) {
        result.set(rootPid, port);
      }
    }
  } catch {
    // Ignore transient probe error or timeout; next health tick retries.
  }

  return result;
}

async function collectPosixProcessTree(rootPid: number): Promise<number[]> {
  const seen = new Set<number>([rootPid]);
  const queue: number[] = [rootPid];

  while (queue.length > 0) {
    const current = queue.shift()!;
    try {
      const { stdout } = await execFileAsync('pgrep', ['-P', String(current)], {
        timeout: 1000,
      });
      for (const line of stdout.split(/\r?\n/)) {
        const childPid = Number.parseInt(line.trim(), 10);
        if (Number.isInteger(childPid) && childPid > 0 && !seen.has(childPid)) {
          seen.add(childPid);
          queue.push(childPid);
        }
      }
    } catch {
      // No children or pgrep unavailable.
    }
  }

  return Array.from(seen);
}

async function findPosixTreeListeningPort(rootPid: number): Promise<number | undefined> {
  const pids = await collectPosixProcessTree(rootPid);
  try {
    const { stdout } = await execFileAsync(
      'lsof',
      ['-Pan', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(',')],
      { timeout: PROBE_TIMEOUT_MS },
    );
    const ports: string[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const match = /:(\d{2,5})\s+\(LISTEN\)/.exec(line);
      if (match?.[1]) {
        ports.push(match[1]);
      }
    }
    return parseFirstValidPort(ports.join('\n'));
  } catch {
    return undefined;
  }
}

export async function findListeningPortsForProcessTrees(
  rootPids: readonly number[],
): Promise<Map<number, number>> {
  const validPids = rootPids.filter((pid) => Number.isInteger(pid) && pid > 0);
  if (validPids.length === 0) {
    return new Map();
  }
  if (process.platform === 'win32') {
    return findWindowsTreeListeningPortsBatch(validPids);
  }
  const map = new Map<number, number>();
  await Promise.all(
    validPids.map(async (pid) => {
      const port = await findPosixTreeListeningPort(pid);
      if (port !== undefined) {
        map.set(pid, port);
      }
    }),
  );
  return map;
}

export async function findListeningPortForProcessTree(
  rootPid: number,
): Promise<number | undefined> {
  const map = await findListeningPortsForProcessTrees([rootPid]);
  return map.get(rootPid);
}

export async function findPidByListeningPort(port: number): Promise<number | null> {
  if (!Number.isInteger(port) || port < 80 || port > 65535) {
    return null;
  }

  if (process.platform === 'win32') {
    const script =
      `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ` +
      'Select-Object -ExpandProperty OwningProcess -First 1';
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: PROBE_TIMEOUT_MS, windowsHide: true },
      );
      const pid = Number.parseInt(stdout.trim(), 10);
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }

  try {
    const { stdout } = await execFileAsync(
      'lsof',
      ['-t', `-iTCP:${port}`, '-sTCP:LISTEN'],
      { timeout: PROBE_TIMEOUT_MS },
    );
    const first = stdout.split(/\r?\n/)[0]?.trim() ?? '';
    const pid = Number.parseInt(first, 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

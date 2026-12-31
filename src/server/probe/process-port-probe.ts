import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PROBE_TIMEOUT_MS = 3500;

function parseFirstValidPort(output: string): number | undefined {
  const ports = output
    .split(/\r?\n/)
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter((port) => Number.isInteger(port) && port >= 80 && port <= 65535)
    .sort((a, b) => a - b);

  return ports[0];
}

async function findWindowsTreeListeningPort(rootPid: number): Promise<number | undefined> {
  const script = [
    '$procs = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId -ErrorAction SilentlyContinue',
    '$set = [System.Collections.Generic.HashSet[int]]::new()',
    '$queue = [System.Collections.Generic.Queue[int]]::new()',
    `[void]$set.Add(${rootPid})`,
    `$queue.Enqueue(${rootPid})`,
    'while ($queue.Count -gt 0) {',
    '  $cur = $queue.Dequeue()',
    '  foreach ($p in $procs) {',
    '    if ($p.ParentProcessId -eq $cur -and $set.Add([int]$p.ProcessId)) {',
    '      $queue.Enqueue([int]$p.ProcessId)',
    '    }',
    '  }',
    '}',
    'Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $set.Contains([int]$_.OwningProcess) } | Select-Object -ExpandProperty LocalPort',
  ].join('\n');

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: PROBE_TIMEOUT_MS, windowsHide: true },
    );
    return parseFirstValidPort(stdout);
  } catch {
    return undefined;
  }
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

export async function findListeningPortForProcessTree(
  rootPid: number,
): Promise<number | undefined> {
  if (!Number.isInteger(rootPid) || rootPid <= 0) {
    return undefined;
  }
  if (process.platform === 'win32') {
    return findWindowsTreeListeningPort(rootPid);
  }
  return findPosixTreeListeningPort(rootPid);
}

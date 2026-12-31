import { spawn } from 'node:child_process';

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function runTaskkill(pid: number, force: boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const args = force
      ? ['/pid', String(pid), '/T', '/F']
      : ['/pid', String(pid), '/T'];
    const killer = spawn('taskkill', args, {
      stdio: 'ignore',
      windowsHide: true,
    });
    killer.on('error', () => resolve(false));
    killer.on('close', (code) => resolve(code === 0));
  });
}

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !isProcessAlive(pid);
}

export async function killProcessTree(pid: number, graceMs = 2500): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0 || !isProcessAlive(pid)) {
    return;
  }

  if (process.platform === 'win32') {
    await runTaskkill(pid, false);
    const exited = await waitForExit(pid, graceMs);
    if (!exited) {
      await runTaskkill(pid, true);
      await waitForExit(pid, 1500);
    }
    return;
  }

  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return;
    }
  }

  const exited = await waitForExit(pid, graceMs);
  if (!exited) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Process already exited between checks.
      }
    }
  }
}

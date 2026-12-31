import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const DOCKER_PROBE_TIMEOUT_MS = 3000;

export async function getRunningComposeServices(
  cwd: string,
  composeFile: string,
): Promise<ReadonlySet<string>> {
  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['compose', '-f', composeFile, 'ps', '--status', 'running', '--format', '{{.Service}}'],
      {
        cwd,
        timeout: DOCKER_PROBE_TIMEOUT_MS,
        windowsHide: true,
      },
    );
    const names = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return new Set(names);
  } catch {
    return new Set();
  }
}

export async function stopComposeService(
  cwd: string,
  composeFile: string,
  serviceName: string,
): Promise<boolean> {
  try {
    await execFileAsync(
      'docker',
      ['compose', '-f', composeFile, 'stop', serviceName],
      {
        cwd,
        timeout: 15_000,
        windowsHide: true,
      },
    );
    return true;
  } catch {
    return false;
  }
}

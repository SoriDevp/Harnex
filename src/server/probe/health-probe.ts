import { HEALTH_STATUS, type HealthStatus, type ServiceDefinition, type ServiceStatus } from '../core/types.js';
import { isPortOpen } from './port-probe.js';

export async function probeHttpHealth(url: string, timeoutMs = 800): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    });
    return response.status >= 200 && response.status < 400;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function evaluateServiceHealth(
  service: ServiceDefinition,
  status: ServiceStatus,
): Promise<HealthStatus> {
  const port = service.detectedPort;

  if (status === 'stopped' || status === 'errored') {
    if (port !== undefined) {
      const occupied = await isPortOpen(port);
      if (occupied) {
        return HEALTH_STATUS.PORT_CONFLICT;
      }
    }
    return HEALTH_STATUS.UNKNOWN;
  }

  if (service.healthUrl !== undefined) {
    const ok = await probeHttpHealth(service.healthUrl);
    return ok ? HEALTH_STATUS.HEALTHY : HEALTH_STATUS.UNHEALTHY;
  }

  if (port !== undefined) {
    const open = await isPortOpen(port);
    return open ? HEALTH_STATUS.HEALTHY : HEALTH_STATUS.UNHEALTHY;
  }

  return status === 'running' ? HEALTH_STATUS.HEALTHY : HEALTH_STATUS.UNKNOWN;
}

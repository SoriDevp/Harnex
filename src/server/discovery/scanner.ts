import type { ServiceDefinition } from '../core/types.js';
import type { ServiceAdapter } from './adapter.js';
import { PackageJsonAdapter } from './package-json-adapter.js';
import { ComposeAdapter } from './compose-adapter.js';

export function createDefaultAdapters(): ServiceAdapter[] {
  return [new PackageJsonAdapter(), new ComposeAdapter()];
}

export async function discoverServices(
  rootDir: string,
  adapters: readonly ServiceAdapter[] = createDefaultAdapters(),
): Promise<ServiceDefinition[]> {
  const seen = new Set<string>();
  const discovered: ServiceDefinition[] = [];

  for (const adapter of adapters) {
    const items = await adapter.discover(rootDir);
    for (const item of items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        discovered.push(item);
      }
    }
  }

  return discovered.sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind.localeCompare(b.kind);
    }
    return a.name.localeCompare(b.name);
  });
}

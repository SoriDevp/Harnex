import type { ServiceDefinition } from '../core/types.js';

export interface ServiceAdapter {
  readonly name: string;
  discover(rootDir: string): Promise<ServiceDefinition[]>;
}

import { Injectable, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ConnectionStates, type Connection } from 'mongoose';
import config from './app/config';

export type HealthReport = {
  status: 'ok' | 'error';
  database: 'up' | 'down';
  uptimeSeconds: number;
};

@Injectable()
export class AppService {
  constructor(
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  getHello() {
    return {
      name: `${config.appName} API`,
      status: 'ok',
      databaseEnabled: config.isMongoEnabled,
      swaggerUrl: `/api/docs`,
      version: '1.0.0',
    };
  }

  /** Liveness + MongoDB reachability, for the load balancer and Docker healthcheck. */
  async health(): Promise<HealthReport> {
    const database = await this.pingDatabase();
    return {
      status: database === 'up' ? 'ok' : 'error',
      database,
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  private async pingDatabase(): Promise<'up' | 'down'> {
    const db = this.connection?.db;
    if (!db || this.connection?.readyState !== ConnectionStates.connected)
      return 'down';
    try {
      await Promise.race([
        db.admin().ping(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('ping timeout')), 2000),
        ),
      ]);
      return 'up';
    } catch {
      return 'down';
    }
  }
}

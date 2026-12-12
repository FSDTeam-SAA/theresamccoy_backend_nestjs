import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  SETTING_DEFINITIONS,
  SettingDefinition,
  SettingKey,
} from './settings.definitions';
import { Setting, SettingDocument } from './settings.entity';

const CACHE_MS = 30_000;

@Injectable()
export class SettingsService {
  private cache: { at: number; values: Map<string, unknown> } | null = null;

  constructor(
    @InjectModel(Setting.name) private readonly model: Model<SettingDocument>,
  ) {}

  private async values() {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS)
      return this.cache.values;
    const rows = await this.model.find().lean();
    const values = new Map(rows.map((r) => [r.key, r.value]));
    this.cache = { at: Date.now(), values };
    return values;
  }

  private definition(key: string): SettingDefinition {
    const def = (SETTING_DEFINITIONS as readonly SettingDefinition[]).find(
      (d) => d.key === key,
    );
    if (!def) throw new BadRequestException(`Unknown setting: ${key}`);
    return def;
  }

  /** The stored value, or the default when unset (or no longer valid). */
  async get(key: SettingKey): Promise<number> {
    const def = this.definition(key);
    const stored = (await this.values()).get(key);
    return typeof stored === 'number' && stored >= def.min && stored <= def.max
      ? stored
      : def.default;
  }

  async list() {
    const values = await this.values();
    return SETTING_DEFINITIONS.map((def) => {
      const stored = values.get(def.key);
      return {
        ...def,
        value:
          typeof stored === 'number' && stored >= def.min && stored <= def.max
            ? stored
            : def.default,
      };
    });
  }

  async update(changes: Record<string, unknown>) {
    const entries = Object.entries(changes);
    if (!entries.length) throw new BadRequestException('Nothing to update');
    for (const [key, value] of entries) {
      const def = this.definition(key);
      if (typeof value !== 'number' || !Number.isFinite(value))
        throw new BadRequestException(`${def.label} must be a number`);
      if (value < def.min || value > def.max)
        throw new BadRequestException(
          `${def.label} must be between ${def.min} and ${def.max}`,
        );
    }
    await this.model.bulkWrite(
      entries.map(([key, value]) => ({
        updateOne: {
          filter: { key },
          update: { $set: { value } },
          upsert: true,
        },
      })),
    );
    this.cache = null;
    return this.list();
  }
}

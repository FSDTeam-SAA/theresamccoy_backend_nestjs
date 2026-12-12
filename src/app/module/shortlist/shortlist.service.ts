import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Bookkeeper,
  BookkeeperStatus,
} from '../bookkeeper/entities/bookkeeper.entity';
import { ShortlistDocument, ShortlistEntry } from './shortlist.entity';

export const MAX_SHORTLIST = 20;

@Injectable()
export class ShortlistService {
  constructor(
    @InjectModel(ShortlistEntry.name)
    private readonly entries: Model<ShortlistDocument>,
    @InjectModel(Bookkeeper.name)
    private readonly bookkeepers: Model<Bookkeeper>,
  ) {}

  private oid(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid bookkeeper id');
    return new Types.ObjectId(id);
  }

  async add(userId: string, bookkeeperId: string) {
    const id = this.oid(bookkeeperId);
    const profile = await this.bookkeepers.exists({
      _id: id,
      status: BookkeeperStatus.APPROVED,
    });
    if (!profile) throw new NotFoundException('Bookkeeper not found');
    if (
      (await this.entries.countDocuments({ businessUserId: userId })) >=
      MAX_SHORTLIST
    )
      throw new ConflictException(
        `Your shortlist is full (${MAX_SHORTLIST}). Remove someone first.`,
      );
    try {
      await this.entries.create({ businessUserId: userId, bookkeeperId: id });
    } catch (e) {
      // Saving twice is harmless: treat it as success.
      if ((e as { code?: number }).code !== 11000) throw e;
    }
    return this.list(userId);
  }

  async remove(userId: string, bookkeeperId: string) {
    await this.entries.deleteOne({
      businessUserId: userId,
      bookkeeperId: this.oid(bookkeeperId),
    });
    return this.list(userId);
  }

  /** Bookkeeper profile ids, newest first. Profiles are loaded through the normal (contact-redacted) bookkeeper endpoint. */
  async list(userId: string) {
    const rows = await this.entries
      .find({ businessUserId: userId })
      .sort({ createdAt: -1 })
      .lean();
    return rows.map((r) => ({
      bookkeeperId: String(r.bookkeeperId),
      savedAt: r.createdAt,
    }));
  }
}

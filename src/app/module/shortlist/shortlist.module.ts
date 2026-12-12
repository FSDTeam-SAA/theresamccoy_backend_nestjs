import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Bookkeeper,
  BookkeeperSchema,
} from '../bookkeeper/entities/bookkeeper.entity';
import { ShortlistController } from './shortlist.controller';
import { ShortlistEntry, ShortlistSchema } from './shortlist.entity';
import { ShortlistService } from './shortlist.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ShortlistEntry.name, schema: ShortlistSchema },
      { name: Bookkeeper.name, schema: BookkeeperSchema },
    ]),
  ],
  controllers: [ShortlistController],
  providers: [ShortlistService],
})
export class ShortlistModule {}

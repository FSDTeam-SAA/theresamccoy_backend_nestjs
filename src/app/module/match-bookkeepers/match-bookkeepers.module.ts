import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Bookkeeper,
  BookkeeperSchema,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Businesswoner,
  BusinesswonerSchema,
} from '../businesswoner/entities/businesswoner.entity';
import { MatchBookkeepersService } from './match-bookkeepers.service';
import { MatchResult, MatchResultSchema } from './entities/match-result.entity';
import { MatchBookkeepersController } from './match-bookkeepers.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Bookkeeper.name, schema: BookkeeperSchema },
      { name: Businesswoner.name, schema: BusinesswonerSchema },
      { name: MatchResult.name, schema: MatchResultSchema },
    ]),
  ],
  controllers: [MatchBookkeepersController],
  providers: [MatchBookkeepersService],
})
export class MatchBookkeepersModule {}

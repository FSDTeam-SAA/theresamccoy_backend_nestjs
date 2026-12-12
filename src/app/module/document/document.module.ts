import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Engagement,
  EngagementSchema,
} from '../engagement/entities/engagement.entity';
import { DocumentController } from './document.controller';
import { VaultDocument, VaultDocumentSchema } from './document.entity';
import { DocumentService } from './document.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: VaultDocument.name, schema: VaultDocumentSchema },
      { name: Engagement.name, schema: EngagementSchema },
    ]),
  ],
  controllers: [DocumentController],
  providers: [DocumentService],
  exports: [DocumentService],
})
export class DocumentModule {}

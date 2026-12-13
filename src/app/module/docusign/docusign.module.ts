import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import config from '../../config';
import { DocumentModule } from '../document/document.module';
import { EngagementModule } from '../engagement/engagement.module';
import {
  Engagement,
  EngagementSchema,
} from '../engagement/entities/engagement.entity';
import { User, UserSchema } from '../user/entities/user.entity';
import { DocusignClient } from './docusign.client';
import { missingDocusignSettings } from './docusign.config';
import { DocusignController } from './docusign.controller';
import { DocusignService } from './docusign.service';

@Module({
  imports: [
    EngagementModule,
    DocumentModule,
    MongooseModule.forFeature([
      { name: Engagement.name, schema: EngagementSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [DocusignController],
  providers: [DocusignClient, DocusignService],
})
export class DocusignModule implements OnModuleInit {
  private readonly logger = new Logger(DocusignModule.name);

  onModuleInit() {
    if (!config.docusign.enabled) return;
    const missing = missingDocusignSettings();
    if (missing.length)
      this.logger.error(
        `DOCUSIGN_ENABLED=true but ${missing.join(', ')} not set: contracts fall back to typed signatures`,
      );
    else if (!config.docusign.connectUrl)
      this.logger.warn(
        'DOCUSIGN_CONNECT_URL not set: signatures are only picked up when a signer returns to the app',
      );
  }
}

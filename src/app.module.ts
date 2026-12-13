import { SupportModule } from './app/module/support/support.module';
import { ContentModule } from './app/module/content/content.module';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { throttlerOptions } from './app/throttle/throttle.config';
import { ScheduleModule } from '@nestjs/schedule';
import { EventsModule } from './app/events/events.module';
import { NotificationModule } from './app/module/notification/notification.module';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import config from './app/config';
import { ContactModule } from './app/module/contact/contact.module';
import { AuthModule } from './app/module/auth/auth.module';
import { UserModule } from './app/module/user/user.module';
import { DashboardModule } from './app/module/dashboard/dashboard.module';
import { SubscribeModule } from './app/module/subscribe/subscribe.module';
import { PaymentModule } from './app/module/payment/payment.module';
import { WebhookModule } from './app/module/webhook/webhook.module';
import { CourseModule } from './app/module/course/course.module';
import { BusinesswonerModule } from './app/module/businesswoner/businesswoner.module';
import { ApplicationFormModule } from './app/module/application/application-form.module';
import { BookkeeperModule } from './app/module/bookkeeper/bookkeeper.module';
import { CertificateModule } from './app/module/certificate/certificate.module';
import { MatchBookkeepersModule } from './app/module/match-bookkeepers/match-bookkeepers.module';
import { DocusignModule } from './app/module/docusign/docusign.module';
import { RealtimeModule } from './app/module/realtime/realtime.module';
import { TrackModule } from './app/module/track/track.module';
import { MentoringModule } from './app/module/mentoring/mentoring.module';
import { RequestModule } from './app/module/request/request.module';
import { MeetingScheduleModule } from './app/module/meeting-schedule/meeting-schedule.module';
import { EngagementModule } from './app/module/engagement/engagement.module';
import { ReviewModule } from './app/module/review/review.module';
import { AiModule } from './app/module/ai/ai.module';
import { DocumentModule } from './app/module/document/document.module';
import { SettingsModule } from './app/module/settings/settings.module';
import { DisputeModule } from './app/module/dispute/dispute.module';
import { AnalyticsModule } from './app/module/analytics/analytics.module';
import { BlogModule } from './app/module/blog/blog.module';
import { NewsletterModule } from './app/module/newsletter/newsletter.module';
import { ShortlistModule } from './app/module/shortlist/shortlist.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRoot(config.mongoUri),
    ThrottlerModule.forRoot(throttlerOptions()),
    ScheduleModule.forRoot(),
    EventsModule,
    NotificationModule,
    DocumentModule,
    SettingsModule,
    DisputeModule,
    AnalyticsModule,
    BlogModule,
    NewsletterModule,
    ShortlistModule,
    SupportModule,
    ContentModule,
    UserModule,
    AuthModule,
    ContactModule,
    DashboardModule,
    SubscribeModule,
    PaymentModule,
    WebhookModule,
    CourseModule,
    BusinesswonerModule,
    ApplicationFormModule,
    BookkeeperModule,
    CertificateModule,
    MatchBookkeepersModule,
    DocusignModule,
    RealtimeModule,
    TrackModule,
    MentoringModule,
    RequestModule,
    MeetingScheduleModule,
    EngagementModule,
    ReviewModule,
    AiModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}

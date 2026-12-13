import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { DomainEventMap } from '../../events/domain-events';
import {
  NOTIFICATION_CREATED,
  type NotificationInput,
} from '../notification/notification.service';
import { RealtimeService } from './realtime.service';

type EngagementEventName =
  | 'engagement.created'
  | 'engagement.signed'
  | 'engagement.declined'
  | 'engagement.payment_succeeded'
  | 'engagement.completed';

/** Turns domain events into realtime signals. */
@Injectable()
export class RealtimeListener {
  constructor(private readonly realtime: RealtimeService) {}

  @OnEvent(NOTIFICATION_CREATED, { async: true })
  onNotification(
    doc: { userId?: { toString(): string } } & Partial<NotificationInput>,
  ) {
    // The notification belongs to one user (an ObjectId in the stored document).
    if (doc?.userId)
      this.realtime.toUsers([doc.userId.toString()], 'notification', doc);
  }

  @OnEvent('engagement.message_sent', { async: true })
  onEngagementMessage(e: DomainEventMap['engagement.message_sent']) {
    // The sender's other devices refresh too.
    this.realtime.toUsers([e.recipientId, e.senderId], 'message', {
      engagementId: e.engagementId,
    });
  }

  @OnEvent('support.message_sent', { async: true })
  onSupportMessage(e: DomainEventMap['support.message_sent']) {
    if (e.fromAdmin)
      this.realtime.toUsers([e.userId], 'support', { userId: e.userId });
    else this.realtime.toAdmins('support', { userId: e.userId });
  }

  private engagementChanged(
    kind: EngagementEventName,
    e: DomainEventMap[EngagementEventName],
  ) {
    this.realtime.toUsers(
      [e.businessUserId, e.bookkeeperUserId],
      'engagement',
      {
        engagementId: e.engagementId,
        kind,
      },
    );
  }

  @OnEvent('engagement.created', { async: true })
  onCreated(e: DomainEventMap['engagement.created']) {
    this.engagementChanged('engagement.created', e);
  }
  @OnEvent('engagement.signed', { async: true })
  onSigned(e: DomainEventMap['engagement.signed']) {
    this.engagementChanged('engagement.signed', e);
  }
  @OnEvent('engagement.declined', { async: true })
  onDeclined(e: DomainEventMap['engagement.declined']) {
    this.engagementChanged('engagement.declined', e);
  }
  @OnEvent('engagement.payment_succeeded', { async: true })
  onPaid(e: DomainEventMap['engagement.payment_succeeded']) {
    this.engagementChanged('engagement.payment_succeeded', e);
  }
  @OnEvent('engagement.completed', { async: true })
  onCompleted(e: DomainEventMap['engagement.completed']) {
    this.engagementChanged('engagement.completed', e);
  }
}

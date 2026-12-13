import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

/**
 * Domain events for workflow automation (proposal: "Workflow Automation —
 * triggers, reminders, approval chains").
 *
 * Services emit facts *after* their write succeeds; listeners (notifications,
 * emails, realtime, later DocuSign/AI) react asynchronously. Ids are strings.
 * Naming: `<aggregate>.<past-tense-fact>`.
 *
 * Id conventions match the data model: Request/Meeting reference *profile* ids
 * (Bookkeeper/Businesswoner `_id`), Engagement references *User* ids.
 */
export interface DomainEventMap {
  'bookkeeper.application_submitted': { bookkeeperId: string; userId: string };
  'bookkeeper.reviewed': {
    bookkeeperId: string;
    userId: string;
    status: 'approved' | 'rejected' | 'pending';
    rejectionReason?: string;
  };
  'business.reviewed': {
    businessId: string;
    userId: string;
    status: 'approved' | 'rejected';
  };
  'business.application_submitted': {
    businessId: string;
    userId: string;
    businessName?: string;
  };
  /** An approved business changed answers the matcher uses; admins re-review. */
  'business.profile_changed': {
    businessId: string;
    userId: string;
    businessName?: string;
    changedFields: string[];
  };
  'assessment.scored': {
    submissionId: string;
    userId: string;
    formTitle?: string;
    score?: number;
  };
  'request.created': {
    requestId: string;
    businessUserId: string;
    bookkeeperUserId: string;
    projectTitle?: string;
  };
  'request.responded': {
    requestId: string;
    status: 'accepted' | 'rejected';
    businessProfileId: string;
    bookkeeperUserId: string;
    projectTitle?: string;
  };
  'meeting.scheduled': {
    meetingId: string;
    businessProfileId: string;
    bookkeeperProfileId: string;
    date: string;
    time: string;
    meetingLink: string;
  };
  'meeting.status_changed': {
    meetingId: string;
    status: 'completed' | 'cancelled';
    businessProfileId: string;
    bookkeeperProfileId: string;
  };
  'engagement.created': EngagementFact;
  'engagement.signed': EngagementFact & {
    signerRole: 'bookkeeper' | 'business';
    status: string;
  };
  'engagement.declined': EngagementFact & { declinedByUserId: string };
  'engagement.payment_succeeded': EngagementFact;
  'engagement.completed': EngagementFact;
  'engagement.message_sent': {
    engagementId: string;
    senderId: string;
    recipientId: string;
    projectTitle?: string;
  };
  'course.completed': {
    userId: string;
    courseId: string;
    courseName: string;
    /** Months certificates for this course stay valid; 0 or unset = never expire. */
    validityMonths?: number;
  };
  /** A card dispute (chargeback) was opened in Stripe. */
  'payment.disputed': {
    stripeDisputeId: string;
    paymentIntentId?: string;
    amountCents: number;
    reason: string;
    engagementId?: string;
  };
  'payment.refunded': {
    paymentIntentId: string;
    engagementId?: string;
  };
  'mentoring.booked': {
    sessionId: string;
    userId: string;
    mentorName: string;
    startsAt: string;
  };
  'mentoring.cancelled': {
    sessionId: string;
    userId: string;
    byAdmin: boolean;
    mentorName: string;
    startsAt: string;
  };
  'track.completed': {
    userId: string;
    trackId: string;
    trackName: string;
    certificateID: string;
  };
  'certificate.issued': {
    userId: string;
    certificateId: string;
    courseName: string;
  };
  'dispute.opened': {
    disputeId: string;
    engagementId: string;
    projectTitle?: string;
  };
  'dispute.resolved': {
    disputeId: string;
    engagementId: string;
    projectTitle?: string;
    refunded: boolean;
    participantUserIds: string[];
  };
  'support.message_sent': { userId: string; fromAdmin: boolean };
  'review.created': {
    reviewId: string;
    engagementId: string;
    revieweeId: string;
    rating: number;
  };
}

export interface EngagementFact {
  engagementId: string;
  businessUserId: string;
  bookkeeperUserId: string;
  projectTitle?: string;
}

export type DomainEventName = keyof DomainEventMap;

@Injectable()
export class DomainEvents {
  private readonly logger = new Logger(DomainEvents.name);

  constructor(private readonly emitter: EventEmitter2) {}

  /**
   * Fire-and-forget. Listeners run asynchronously and their failures are
   * logged, never propagated: a failed email must not roll back a signature.
   */
  emit<K extends DomainEventName>(name: K, payload: DomainEventMap[K]): void {
    try {
      this.emitter.emit(name, payload);
    } catch (error) {
      this.logger.error(`Emitting ${name} failed: ${String(error)}`);
    }
  }
}

/** Shorthand for ObjectId/populated refs → string. */
export const idOf = (ref: unknown): string =>
  typeof ref === 'object' && ref !== null && '_id' in ref
    ? String(ref._id)
    : String(ref);

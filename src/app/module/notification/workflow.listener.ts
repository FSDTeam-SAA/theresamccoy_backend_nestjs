import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  DomainEventMap,
  DomainEventName,
} from '../../events/domain-events';
import {
  Bookkeeper,
  BookkeeperDocument,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Businesswoner,
  BusinesswonerDocument,
} from '../businesswoner/entities/businesswoner.entity';
import { NotificationService } from './notification.service';

/**
 * App-relative deep links. Each recipient only ever receives links for the app
 * that serves their role (bookkeeper :3002, owner :3001, admin :3003).
 */
export const LINKS = {
  bookkeeper: {
    application: '/dashboard/application',
    profile: '/dashboard/profile',
    requests: '/dashboard/requests',
    meetings: '/dashboard/requests/meetings',
    contracts: '/dashboard/requests/contracts',
    engagement: (id: string) => `/dashboard/engagement/${id}`,
    messages: (id: string) => `/dashboard/messages/${id}`,
    support: '/dashboard/messages/support',
    reviews: '/dashboard/reviews',
    certificates: '/dashboard/certificates',
    mentoring: '/dashboard/mentoring',
  },
  business: {
    profile: '/dashboard/profile',
    matches: '/dashboard/matches',
    requests: '/dashboard/requests',
    meetings: '/dashboard/requests/meetings',
    engagement: (id: string) => `/dashboard/projects/${id}`,
    messages: (id: string) => `/dashboard/messages/${id}`,
    support: '/dashboard/messages/support',
    reviews: '/dashboard/reviews',
  },
  admin: {
    bookkeepers: '/bookkeepers',
    businessOwners: '/business-owners',
    submissions: '/applications',
    requests: '/requests',
    meetings: '/meetings',
    engagement: (id: string) => `/engagements/${id}`,
    disputes: '/disputes',
    mentoring: '/mentoring',
    payments: '/payments',
    support: '/support',
  },
} as const;

/** Workflow automation: turns domain events into notifications and emails. */
@Injectable()
export class WorkflowListener {
  private readonly logger = new Logger(WorkflowListener.name);

  constructor(
    private readonly notifications: NotificationService,
    @InjectModel(Bookkeeper.name)
    private readonly bookkeepers: Model<BookkeeperDocument>,
    @InjectModel(Businesswoner.name)
    private readonly businesses: Model<BusinesswonerDocument>,
  ) {}

  private async bookkeeperUserId(profileId: string) {
    const doc = await this.bookkeepers
      .findById(profileId)
      .select('userId')
      .lean();
    return doc ? String(doc.userId) : undefined;
  }
  private async businessUserId(profileId: string) {
    const doc = await this.businesses
      .findById(profileId)
      .select('userId')
      .lean();
    return doc ? String(doc.userId) : undefined;
  }

  /** Listener errors are logged, never thrown back into the emitting request. */
  private async safely(event: DomainEventName, work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      this.logger.error(`Workflow for ${event} failed: ${String(error)}`);
    }
  }

  @OnEvent('bookkeeper.application_submitted', { async: true })
  onApplicationSubmitted(
    e: DomainEventMap['bookkeeper.application_submitted'],
  ) {
    return this.safely('bookkeeper.application_submitted', () =>
      Promise.all([
        this.notifications.notify([e.userId], {
          type: 'bookkeeper.application_submitted',
          title: 'Application received',
          body: 'Our team will review your application and assessment results.',
          link: LINKS.bookkeeper.application,
        }),
        this.notifications.notifyAdmins(
          {
            type: 'bookkeeper.application_submitted',
            title: 'New bookkeeper application to review',
            link: LINKS.admin.bookkeepers,
            data: { bookkeeperId: e.bookkeeperId },
          },
          { email: true },
        ),
      ]),
    );
  }

  @OnEvent('bookkeeper.reviewed', { async: true })
  onBookkeeperReviewed(e: DomainEventMap['bookkeeper.reviewed']) {
    if (e.status === 'pending') return;
    const approved = e.status === 'approved';
    return this.safely('bookkeeper.reviewed', () =>
      this.notifications.notify(
        [e.userId],
        {
          type: 'bookkeeper.reviewed',
          title: approved
            ? 'You are approved — your profile is live in the marketplace'
            : 'Your application was not approved',
          body: approved ? undefined : e.rejectionReason,
          link: approved
            ? LINKS.bookkeeper.profile
            : LINKS.bookkeeper.application,
        },
        { email: true },
      ),
    );
  }

  @OnEvent('business.application_submitted', { async: true })
  onBusinessApplicationSubmitted(
    e: DomainEventMap['business.application_submitted'],
  ) {
    return this.safely('business.application_submitted', () =>
      Promise.all([
        this.notifications.notify([e.userId], {
          type: 'business.application_submitted',
          title: 'Application received',
          body: 'Our team will review your requirements and release your bookkeeper matches.',
          link: LINKS.business.profile,
        }),
        this.notifications.notifyAdmins(
          {
            type: 'business.application_submitted',
            title: 'New business application to review',
            body: e.businessName,
            link: LINKS.admin.businessOwners,
            data: { businessId: e.businessId },
          },
          { email: true },
        ),
      ]),
    );
  }

  @OnEvent('business.profile_changed', { async: true })
  onBusinessProfileChanged(e: DomainEventMap['business.profile_changed']) {
    return this.safely('business.profile_changed', () =>
      this.notifications.notifyAdmins({
        type: 'business.profile_changed',
        title: 'An approved business changed its requirements',
        body: `${e.businessName ?? 'A business'} updated: ${e.changedFields.join(', ')}`,
        link: LINKS.admin.businessOwners,
        data: { businessId: e.businessId },
      }),
    );
  }

  @OnEvent('business.reviewed', { async: true })
  onBusinessReviewed(e: DomainEventMap['business.reviewed']) {
    const approved = e.status === 'approved';
    return this.safely('business.reviewed', () =>
      this.notifications.notify(
        [e.userId],
        {
          type: 'business.reviewed',
          title: approved
            ? 'Your business is approved — view your bookkeeper matches'
            : 'Your business application was not approved',
          link: approved ? LINKS.business.matches : LINKS.business.profile,
        },
        { email: true },
      ),
    );
  }

  @OnEvent('payment.disputed', { async: true })
  onPaymentDisputed(e: DomainEventMap['payment.disputed']) {
    return this.safely('payment.disputed', () =>
      this.notifications.notifyAdmins(
        {
          type: 'payment.disputed',
          title: 'A card payment was disputed in Stripe',
          body: `${(e.amountCents / 100).toFixed(2)} USD, reason: ${e.reason}. Respond in the Stripe dashboard before the deadline.`,
          link: e.engagementId
            ? LINKS.admin.engagement(e.engagementId)
            : LINKS.admin.payments,
          data: { stripeDisputeId: e.stripeDisputeId },
        },
        { email: true },
      ),
    );
  }

  @OnEvent('mentoring.booked', { async: true })
  onMentoringBooked(e: DomainEventMap['mentoring.booked']) {
    return this.safely('mentoring.booked', () =>
      Promise.all([
        this.notifications.notify(
          [e.userId],
          {
            type: 'mentoring.booked',
            title: 'Mentoring session booked',
            body: `With ${e.mentorName} on ${new Date(e.startsAt).toUTCString()}.`,
            link: LINKS.bookkeeper.mentoring,
            data: { sessionId: e.sessionId },
          },
          { email: true },
        ),
        this.notifications.notifyAdmins({
          type: 'mentoring.booked',
          title: 'A mentoring slot was booked',
          body: `${e.mentorName}, ${new Date(e.startsAt).toUTCString()}`,
          link: LINKS.admin.mentoring,
          data: { sessionId: e.sessionId },
        }),
      ]),
    );
  }

  @OnEvent('mentoring.cancelled', { async: true })
  onMentoringCancelled(e: DomainEventMap['mentoring.cancelled']) {
    return this.safely('mentoring.cancelled', () =>
      e.byAdmin
        ? this.notifications.notify(
            [e.userId],
            {
              type: 'mentoring.cancelled',
              title: 'Your mentoring session was cancelled',
              body: `${e.mentorName}, ${new Date(e.startsAt).toUTCString()}. Please book another slot.`,
              link: LINKS.bookkeeper.mentoring,
              data: { sessionId: e.sessionId },
            },
            { email: true },
          )
        : this.notifications.notifyAdmins({
            type: 'mentoring.cancelled',
            title: 'A mentoring booking was cancelled',
            body: `${e.mentorName}, ${new Date(e.startsAt).toUTCString()} is open again.`,
            link: LINKS.admin.mentoring,
            data: { sessionId: e.sessionId },
          }),
    );
  }

  @OnEvent('track.completed', { async: true })
  onTrackCompleted(e: DomainEventMap['track.completed']) {
    return this.safely('track.completed', () =>
      this.notifications.notify(
        [e.userId],
        {
          type: 'track.completed',
          title: `You completed the ${e.trackName} track`,
          body: `Your credential ID is ${e.certificateID}.`,
          link: LINKS.bookkeeper.certificates,
          data: { certificateID: e.certificateID },
        },
        { email: true },
      ),
    );
  }

  @OnEvent('certificate.issued', { async: true })
  onCertificateIssued(e: DomainEventMap['certificate.issued']) {
    return this.safely('certificate.issued', () =>
      this.notifications.notify(
        [e.userId],
        {
          type: 'certificate.issued',
          title: 'You earned a certificate',
          body: e.courseName,
          link: LINKS.bookkeeper.certificates,
          data: { certificateId: e.certificateId },
        },
        { email: true },
      ),
    );
  }

  @OnEvent('assessment.scored', { async: true })
  onAssessmentScored(e: DomainEventMap['assessment.scored']) {
    const score =
      e.score !== undefined ? ` — score ${Math.round(e.score)}` : '';
    return this.safely('assessment.scored', () =>
      Promise.all([
        this.notifications.notify([e.userId], {
          type: 'assessment.scored',
          title: `Assessment results are ready${score}`,
          body: e.formTitle,
          link: LINKS.bookkeeper.application,
          data: { submissionId: e.submissionId },
        }),
        this.notifications.notifyAdmins({
          type: 'assessment.scored',
          title: `Assessment submitted for review${score}`,
          body: e.formTitle,
          link: LINKS.admin.submissions,
          data: { submissionId: e.submissionId },
        }),
      ]),
    );
  }

  @OnEvent('request.created', { async: true })
  onRequestCreated(e: DomainEventMap['request.created']) {
    return this.safely('request.created', () =>
      Promise.all([
        this.notifications.notify(
          [e.bookkeeperUserId],
          {
            type: 'request.created',
            title: 'New interview request',
            body: e.projectTitle,
            link: LINKS.bookkeeper.requests,
            data: { requestId: e.requestId },
          },
          { email: true },
        ),
        this.notifications.notifyAdmins({
          type: 'request.created',
          title: 'New interview request between a business and a bookkeeper',
          body: e.projectTitle,
          link: LINKS.admin.requests,
          data: { requestId: e.requestId },
        }),
      ]),
    );
  }

  @OnEvent('request.responded', { async: true })
  onRequestResponded(e: DomainEventMap['request.responded']) {
    const accepted = e.status === 'accepted';
    return this.safely('request.responded', async () => {
      const businessUserId = await this.businessUserId(e.businessProfileId);
      await Promise.all([
        this.notifications.notify(
          [businessUserId],
          {
            type: 'request.responded',
            title: accepted
              ? 'Your interview request was accepted'
              : 'Your interview request was declined',
            body: accepted
              ? 'Our team will schedule the interview and share the meeting link.'
              : e.projectTitle,
            link: LINKS.business.requests,
            data: { requestId: e.requestId },
          },
          { email: true },
        ),
        accepted &&
          this.notifications.notifyAdmins(
            {
              type: 'request.responded',
              title: 'Interview request accepted — schedule the meeting',
              body: e.projectTitle,
              link: LINKS.admin.requests,
              data: { requestId: e.requestId },
            },
            { email: true },
          ),
      ]);
    });
  }

  @OnEvent('meeting.scheduled', { async: true })
  onMeetingScheduled(e: DomainEventMap['meeting.scheduled']) {
    return this.safely('meeting.scheduled', async () => {
      const [bookkeeperUserId, businessUserId] = await Promise.all([
        this.bookkeeperUserId(e.bookkeeperProfileId),
        this.businessUserId(e.businessProfileId),
      ]);
      const input = (link: string) => ({
        type: 'meeting.scheduled',
        title: `Interview scheduled for ${e.date} at ${e.time}`,
        body: 'Open your dashboard for the meeting link.',
        link,
        data: { meetingId: e.meetingId },
      });
      await Promise.all([
        this.notifications.notify(
          [bookkeeperUserId],
          input(LINKS.bookkeeper.meetings),
          { email: true },
        ),
        this.notifications.notify(
          [businessUserId],
          input(LINKS.business.meetings),
          { email: true },
        ),
      ]);
    });
  }

  @OnEvent('meeting.status_changed', { async: true })
  onMeetingStatusChanged(e: DomainEventMap['meeting.status_changed']) {
    const completed = e.status === 'completed';
    return this.safely('meeting.status_changed', async () => {
      const [bookkeeperUserId, businessUserId] = await Promise.all([
        this.bookkeeperUserId(e.bookkeeperProfileId),
        this.businessUserId(e.businessProfileId),
      ]);
      const title = completed ? 'Interview completed' : 'Interview cancelled';
      await Promise.all([
        this.notifications.notify([bookkeeperUserId], {
          type: 'meeting.status_changed',
          title,
          link: LINKS.bookkeeper.meetings,
        }),
        this.notifications.notify([businessUserId], {
          type: 'meeting.status_changed',
          title,
          link: LINKS.business.meetings,
        }),
        this.notifications.notifyAdmins(
          {
            type: 'meeting.status_changed',
            title: completed
              ? 'Interview completed — create the engagement contract'
              : 'Interview cancelled',
            link: LINKS.admin.meetings,
            data: { meetingId: e.meetingId },
          },
          { email: completed },
        ),
      ]);
    });
  }

  @OnEvent('engagement.created', { async: true })
  onEngagementCreated(e: DomainEventMap['engagement.created']) {
    return this.safely('engagement.created', () =>
      Promise.all([
        this.notifications.notify(
          [e.bookkeeperUserId],
          {
            type: 'engagement.created',
            title: 'Your contract is ready to sign',
            body: e.projectTitle,
            link: LINKS.bookkeeper.contracts,
            data: { engagementId: e.engagementId },
          },
          { email: true },
        ),
        this.notifications.notify([e.businessUserId], {
          type: 'engagement.created',
          title: 'Contract sent — the bookkeeper signs first',
          body: e.projectTitle,
          link: LINKS.business.engagement(e.engagementId),
          data: { engagementId: e.engagementId },
        }),
      ]),
    );
  }

  @OnEvent('engagement.signed', { async: true })
  onEngagementSigned(e: DomainEventMap['engagement.signed']) {
    return this.safely('engagement.signed', () =>
      e.signerRole === 'bookkeeper'
        ? this.notifications.notify(
            [e.businessUserId],
            {
              type: 'engagement.signed',
              title: 'The bookkeeper signed — your signature is needed',
              body: e.projectTitle,
              link: LINKS.business.engagement(e.engagementId),
              data: { engagementId: e.engagementId },
            },
            { email: true },
          )
        : Promise.all([
            this.notifications.notify(
              [e.businessUserId],
              {
                type: 'engagement.signed',
                title: 'Contract signed — pay the platform fee to start',
                body: e.projectTitle,
                link: LINKS.business.engagement(e.engagementId),
                data: { engagementId: e.engagementId },
              },
              { email: true },
            ),
            this.notifications.notify([e.bookkeeperUserId], {
              type: 'engagement.signed',
              title: 'Contract fully signed — awaiting the business payment',
              body: e.projectTitle,
              link: LINKS.bookkeeper.engagement(e.engagementId),
              data: { engagementId: e.engagementId },
            }),
          ]),
    );
  }

  @OnEvent('engagement.declined', { async: true })
  onEngagementDeclined(e: DomainEventMap['engagement.declined']) {
    const other =
      e.declinedByUserId === e.businessUserId
        ? {
            id: e.bookkeeperUserId,
            link: LINKS.bookkeeper.engagement(e.engagementId),
          }
        : {
            id: e.businessUserId,
            link: LINKS.business.engagement(e.engagementId),
          };
    return this.safely('engagement.declined', () =>
      Promise.all([
        this.notifications.notify(
          [other.id],
          {
            type: 'engagement.declined',
            title: 'The contract was declined',
            body: e.projectTitle,
            link: other.link,
            data: { engagementId: e.engagementId },
          },
          { email: true },
        ),
        this.notifications.notifyAdmins({
          type: 'engagement.declined',
          title: 'A contract was declined',
          body: e.projectTitle,
          link: LINKS.admin.engagement(e.engagementId),
        }),
      ]),
    );
  }

  @OnEvent('engagement.payment_succeeded', { async: true })
  onPaymentSucceeded(e: DomainEventMap['engagement.payment_succeeded']) {
    return this.safely('engagement.payment_succeeded', () =>
      Promise.all([
        this.notifications.notify(
          [e.bookkeeperUserId],
          {
            type: 'engagement.payment_succeeded',
            title: 'Your engagement is active — messaging is unlocked',
            body: e.projectTitle,
            link: LINKS.bookkeeper.messages(e.engagementId),
            data: { engagementId: e.engagementId },
          },
          { email: true },
        ),
        this.notifications.notify(
          [e.businessUserId],
          {
            type: 'engagement.payment_succeeded',
            title: 'Payment received — your engagement is active',
            body: e.projectTitle,
            link: LINKS.business.engagement(e.engagementId),
            data: { engagementId: e.engagementId },
          },
          { email: true },
        ),
        this.notifications.notifyAdmins({
          type: 'engagement.payment_succeeded',
          title: 'Platform fee paid — engagement activated',
          body: e.projectTitle,
          link: LINKS.admin.engagement(e.engagementId),
        }),
      ]),
    );
  }

  @OnEvent('dispute.opened', { async: true })
  onDisputeOpened(e: DomainEventMap['dispute.opened']) {
    return this.safely('dispute.opened', () =>
      this.notifications.notifyAdmins(
        {
          type: 'dispute.opened',
          title: 'A dispute was opened',
          body: e.projectTitle,
          link: LINKS.admin.disputes,
          data: { disputeId: e.disputeId, engagementId: e.engagementId },
        },
        { email: true },
      ),
    );
  }

  @OnEvent('dispute.resolved', { async: true })
  onDisputeResolved(e: DomainEventMap['dispute.resolved']) {
    return this.safely('dispute.resolved', () =>
      this.notifications.notify(
        e.participantUserIds,
        {
          type: 'dispute.resolved',
          title: e.refunded
            ? 'Your dispute was resolved and the platform fee refunded'
            : 'Your dispute was resolved',
          body: e.projectTitle,
          link: '/dashboard',
          data: { disputeId: e.disputeId, engagementId: e.engagementId },
        },
        { email: true },
      ),
    );
  }

  @OnEvent('engagement.completed', { async: true })
  onEngagementCompleted(e: DomainEventMap['engagement.completed']) {
    const input = (link: string) => ({
      type: 'engagement.completed',
      title: 'Engagement completed — please leave a review',
      body: e.projectTitle,
      link,
      data: { engagementId: e.engagementId },
    });
    return this.safely('engagement.completed', () =>
      Promise.all([
        this.notifications.notify(
          [e.bookkeeperUserId],
          input(LINKS.bookkeeper.reviews),
          {
            email: true,
          },
        ),
        this.notifications.notify(
          [e.businessUserId],
          input(LINKS.business.reviews),
          {
            email: true,
          },
        ),
      ]),
    );
  }

  @OnEvent('engagement.message_sent', { async: true })
  onMessageSent(e: DomainEventMap['engagement.message_sent']) {
    return this.safely('engagement.message_sent', async () => {
      // Recipient's role decides which app's link to use.
      const isBookkeeper = await this.bookkeepers.exists({
        userId: e.recipientId,
      });
      await this.notifications.notify([e.recipientId], {
        type: 'engagement.message_sent',
        title: 'New message',
        body: e.projectTitle,
        link: isBookkeeper
          ? LINKS.bookkeeper.messages(e.engagementId)
          : LINKS.business.messages(e.engagementId),
        data: { engagementId: e.engagementId },
      });
    });
  }

  @OnEvent('support.message_sent', { async: true })
  onSupportMessage(e: DomainEventMap['support.message_sent']) {
    return this.safely('support.message_sent', async () => {
      if (!e.fromAdmin) {
        await this.notifications.notifyAdmins({
          type: 'support.message_sent',
          title: 'New platform support message',
          link: LINKS.admin.support,
          data: { userId: e.userId },
        });
        return;
      }
      const isBookkeeper = await this.bookkeepers.exists({ userId: e.userId });
      await this.notifications.notify([e.userId], {
        type: 'support.message_sent',
        title: 'Platform Support replied',
        link: isBookkeeper ? LINKS.bookkeeper.support : LINKS.business.support,
      });
    });
  }

  @OnEvent('review.created', { async: true })
  onReviewCreated(e: DomainEventMap['review.created']) {
    return this.safely('review.created', async () => {
      const isBookkeeper = await this.bookkeepers.exists({
        userId: e.revieweeId,
      });
      await this.notifications.notify([e.revieweeId], {
        type: 'review.created',
        title: `You received a ${e.rating}-star review`,
        link: isBookkeeper ? LINKS.bookkeeper.reviews : LINKS.business.reviews,
        data: { reviewId: e.reviewId },
      });
    });
  }
}

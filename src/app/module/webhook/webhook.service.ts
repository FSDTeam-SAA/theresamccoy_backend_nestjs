import { EngagementService } from '../engagement/engagement.service';
import { CoursePaymentService } from '../course/course-payment.service';
import { DomainEvents } from '../../events/domain-events';
import { subscriptionExpiry } from '../payment/subscription-rules';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';
import config from 'src/app/config';
import { InjectModel } from '@nestjs/mongoose';
import { User, UserDocument } from '../user/entities/user.entity';
import { Model } from 'mongoose';
import { Payment, PaymentDocument } from '../payment/entities/payment.entity';
import {
  Subscribe,
  SubscribeDocument,
} from '../subscribe/entities/subscribe.entity';
import type { Response } from 'express';

@Injectable()
export class WebhookService {
  private readonly stripe?: Stripe;
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    private readonly engagements: EngagementService,
    private readonly coursePayments: CoursePaymentService,
    private readonly events: DomainEvents,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,

    @InjectModel(Payment.name)
    private readonly paymentModel: Model<PaymentDocument>,

    @InjectModel(Subscribe.name)
    private readonly subscribeModel: Model<SubscribeDocument>,
  ) {
    if (config.stripe.secretKey) {
      this.stripe = new Stripe(config.stripe.secretKey);
    }
  }

  async handleWebhook(rawBody: Buffer, sig: string, res: Response) {
    if (!this.stripe || !config.stripe.webhookSecret) {
      return res
        .status(500)
        .json({ message: 'Stripe webhook is not configured' });
    }

    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(
        rawBody,
        sig,
        config.stripe.webhookSecret,
      );
    } catch (err: any) {
      this.logger.error(`Webhook signature error: ${err.message}`);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    try {
      switch (event.type) {
        case 'payment_intent.succeeded':
          await this.handlePaymentIntentSucceeded(event, res);
          break;

        case 'payment_intent.payment_failed':
          await this.handlePaymentIntentFailed(event, res);
          break;

        case 'charge.refunded':
          await this.handleChargeRefunded(event, res);
          break;

        case 'charge.dispute.created':
          await this.handleDisputeCreated(event, res);
          break;

        default:
          this.logger.log(`Unhandled event type: ${event.type}`);
          return res.json({ received: true });
      }
    } catch (err: any) {
      this.logger.error(`Handler error: ${err.message}`);
      return res.status(500).send(`Webhook Handler Error: ${err.message}`);
    }
  }

  // ── payment_intent.succeeded ───────────────────────────────────────────────
  private async handlePaymentIntentSucceeded(
    event: Stripe.Event,
    res: Response,
  ) {
    const intent = event.data.object as Stripe.PaymentIntent;

    if (intent.metadata?.paymentType === 'platform_fee') {
      await this.engagements.confirmPayment(intent);
      return res.json({ received: true });
    }
    if (intent.metadata?.paymentType === 'course') {
      await this.coursePayments.confirmPayment(intent);
      return res.json({ received: true });
    }
    const payment = await this.paymentModel.findOne({
      stripePaymentIntentId: intent.id,
    });
    if (!payment) return res.json({ received: true });

    if (
      intent.status !== 'succeeded' ||
      intent.currency !== 'usd' ||
      intent.amount_received !== Math.round(payment.amount * 100) ||
      intent.amount !== Math.round(payment.amount * 100) ||
      intent.metadata.userId !== String(payment.user)
    ) {
      throw new BadRequestException('Payment amount or owner does not match');
    }

    const paymentType = intent.metadata?.paymentType ?? payment.paymentType;

    if (paymentType === 'subscription') {
      const subscribeId =
        payment.subscribe?.toString() ?? intent.metadata?.subscribeId;
      if (!subscribeId) return res.json({ received: true });

      const plan = await this.subscribeModel.findById(subscribeId);
      if (!plan) throw new BadRequestException('Subscription plan missing');

      await this.subscribeModel.updateOne(
        { _id: plan._id },
        { $addToSet: { user: payment.user } },
      );
      // A repeated webhook must not push the expiry out again.
      await this.paymentModel.updateOne(
        { _id: payment._id, status: { $ne: 'completed' } },
        {
          $set: {
            status: 'completed',
            ...(subscriptionExpiry(new Date(), plan.durationDays)
              ? { expiresAt: subscriptionExpiry(new Date(), plan.durationDays) }
              : {}),
          },
        },
      );

      return res.json({
        received: true,
        type: 'subscription',
        userId: payment.user,
        planId: plan._id,
      });
    }

    return res.json({ received: true });
  }

  // ── charge.refunded ────────────────────────────────────────────────────────
  /**
   * Keeps our records in step with refunds made in Stripe. Only a full refund
   * changes anything; partial refunds are left for an admin to judge.
   */
  private async handleChargeRefunded(event: Stripe.Event, res: Response) {
    const charge = event.data.object as Stripe.Charge;
    const intentId =
      typeof charge.payment_intent === 'string'
        ? charge.payment_intent
        : charge.payment_intent?.id;
    if (!intentId || !charge.refunded) return res.json({ received: true });

    await this.paymentModel.updateMany(
      { stripePaymentIntentId: intentId, status: 'completed' },
      { $set: { status: 'refunded' } },
    );
    const engagementId = await this.engagements.syncRefund(intentId);
    if (engagementId)
      this.events.emit('payment.refunded', {
        paymentIntentId: intentId,
        engagementId,
      });
    return res.json({ received: true });
  }

  // ── charge.dispute.created ─────────────────────────────────────────────────
  /** A cardholder disputed a charge: tell the admins now, the response deadline is short. */
  private async handleDisputeCreated(event: Stripe.Event, res: Response) {
    const dispute = event.data.object as Stripe.Dispute;
    const intentId =
      typeof dispute.payment_intent === 'string'
        ? dispute.payment_intent
        : dispute.payment_intent?.id;
    const engagementId = intentId
      ? await this.engagements.idByPaymentIntent(intentId)
      : null;
    this.events.emit('payment.disputed', {
      stripeDisputeId: dispute.id,
      paymentIntentId: intentId,
      amountCents: dispute.amount,
      reason: dispute.reason,
      engagementId: engagementId ?? undefined,
    });
    return res.json({ received: true });
  }

  // ── payment_intent.payment_failed ──────────────────────────────────────────
  private async handlePaymentIntentFailed(event: Stripe.Event, res: Response) {
    const intent = event.data.object as Stripe.PaymentIntent;

    const payment = await this.paymentModel.findOne({
      stripePaymentIntentId: intent.id,
    });
    if (payment) {
      // A delayed failure event must never undo a completed payment.
      await this.paymentModel.updateOne(
        { _id: payment._id, status: { $ne: 'completed' } },
        { $set: { status: 'failed' } },
      );
    }

    return res.json({ received: true });
  }
}

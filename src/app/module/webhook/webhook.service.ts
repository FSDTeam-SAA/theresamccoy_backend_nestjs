import { EngagementService } from '../engagement/engagement.service';
import { CoursePaymentService } from '../course/course-payment.service';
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
      await this.paymentModel.updateOne(
        { _id: payment._id },
        { $set: { status: 'completed' } },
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

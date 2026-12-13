import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import Stripe from 'stripe';
import config from '../../config';
import { Payment, PaymentDocument } from '../payment/entities/payment.entity';
import { User, UserDocument } from '../user/entities/user.entity';
import {
  Course,
  CourseDocument,
  CourseEnrollment,
  CourseEnrollmentDocument,
} from './entities/course.entity';

/**
 * Paid course enrolment. Payment is confirmed only by Stripe's signed webhook
 * (never by the browser), which then enrols the learner. The checkout call
 * only creates, or reuses, the PaymentIntent.
 */
@Injectable()
export class CoursePaymentService {
  private readonly logger = new Logger(CoursePaymentService.name);
  private readonly stripe = config.stripe.secretKey
    ? new Stripe(config.stripe.secretKey)
    : undefined;

  constructor(
    @InjectModel(Course.name)
    private readonly courses: Model<CourseDocument>,
    @InjectModel(CourseEnrollment.name)
    private readonly enrollments: Model<CourseEnrollmentDocument>,
    @InjectModel(Payment.name)
    private readonly payments: Model<PaymentDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
  ) {}

  async checkout(userId: string, courseId: string) {
    if (!this.stripe)
      throw new ServiceUnavailableException('Payments are not configured');
    if (!Types.ObjectId.isValid(courseId))
      throw new BadRequestException('Invalid course ID');
    const course = await this.courses.findById(courseId);
    if (!course || course.status !== 'published')
      throw new NotFoundException('Course not found');
    if (!(course.price > 0))
      throw new BadRequestException(
        'This course is free: enrol directly instead of paying',
      );
    if (await this.enrollments.exists({ userId, courseId }))
      throw new ConflictException('Already enrolled in this course');

    const amountCents = Math.round(course.price * 100);
    const pending = await this.payments.findOne({
      user: userId,
      course: course._id,
      status: 'pending',
    });
    // Reuse a still-usable intent, but only if the price has not changed since.
    if (pending?.stripePaymentIntentId) {
      const existing = await this.stripe.paymentIntents.retrieve(
        pending.stripePaymentIntentId,
      );
      if (
        existing.amount === amountCents &&
        existing.status !== 'succeeded' &&
        existing.status !== 'canceled'
      )
        return {
          clientSecret: existing.client_secret,
          paymentIntentId: existing.id,
          amount: course.price,
        };
    }

    const user = await this.users.findById(userId).select('email');
    const intent = await this.stripe.paymentIntents.create({
      amount: amountCents,
      currency: 'usd',
      payment_method_types: ['card'],
      ...(user?.email ? { receipt_email: user.email } : {}),
      metadata: {
        userId,
        courseId: String(course._id),
        paymentType: 'course',
      },
    });
    if (pending) {
      pending.stripePaymentIntentId = intent.id;
      pending.amount = course.price;
      await pending.save();
    } else {
      await this.payments.create({
        user: userId,
        course: course._id,
        stripePaymentIntentId: intent.id,
        amount: course.price,
        paymentType: 'course',
        status: 'pending',
      });
    }
    return {
      clientSecret: intent.client_secret,
      paymentIntentId: intent.id,
      amount: course.price,
    };
  }

  /** Called from the verified Stripe webhook. Safe to repeat. */
  async confirmPayment(intent: Stripe.PaymentIntent) {
    const payment = await this.payments.findOne({
      stripePaymentIntentId: intent.id,
      paymentType: 'course',
    });
    if (!payment?.course) {
      this.logger.warn(`Course payment ${intent.id} has no matching record`);
      return;
    }
    if (
      intent.status !== 'succeeded' ||
      intent.currency !== 'usd' ||
      intent.amount_received !== Math.round(payment.amount * 100) ||
      intent.metadata?.userId !== String(payment.user) ||
      intent.metadata?.courseId !== String(payment.course)
    )
      throw new BadRequestException('Payment does not match the course order');

    await this.payments.updateOne(
      { _id: payment._id, status: { $ne: 'completed' } },
      { $set: { status: 'completed' } },
    );
    // Upsert keeps a repeated webhook from enrolling twice.
    await this.enrollments.updateOne(
      { userId: payment.user, courseId: payment.course },
      { $setOnInsert: { userId: payment.user, courseId: payment.course } },
      { upsert: true },
    );
  }
}

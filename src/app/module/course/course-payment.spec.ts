import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import type Stripe from 'stripe';
import config from '../../config';
import { CoursePaymentService } from './course-payment.service';

const userId = new Types.ObjectId().toString();
const courseId = new Types.ObjectId();

function build(
  opts: {
    course?: Record<string, unknown> | null;
    enrolled?: boolean;
    pending?: Record<string, unknown> | null;
    existingIntent?: Record<string, unknown>;
    payment?: Record<string, unknown> | null;
  } = {},
) {
  const course =
    opts.course === undefined
      ? { _id: courseId, status: 'published', price: 49.99 }
      : opts.course;
  const courses = { findById: jest.fn(() => Promise.resolve(course)) };
  const enrollments = {
    exists: jest.fn(() => Promise.resolve(opts.enrolled ? { _id: 1 } : null)),
    updateOne: jest.fn(() => Promise.resolve({})),
  };
  const pending = opts.pending ? { ...opts.pending, save: jest.fn() } : null;
  const payments = {
    findOne: jest.fn((filter: Record<string, unknown>) =>
      Promise.resolve(
        filter.status === 'pending' ? pending : (opts.payment ?? null),
      ),
    ),
    create: jest.fn(() => Promise.resolve({})),
    updateOne: jest.fn(() => Promise.resolve({})),
  };
  const users = {
    findById: () => ({ select: () => Promise.resolve({ email: 'a@x.test' }) }),
  };
  const stripe = {
    paymentIntents: {
      create: jest.fn(() =>
        Promise.resolve({ id: 'pi_new', client_secret: 'secret_new' }),
      ),
      retrieve: jest.fn(() => Promise.resolve(opts.existingIntent)),
    },
  };
  const svc = new CoursePaymentService(
    courses as never,
    enrollments as never,
    payments as never,
    users as never,
  );
  (svc as unknown as { stripe: unknown }).stripe = stripe;
  return { svc, stripe, payments, enrollments, pending };
}

describe('course checkout', () => {
  it('creates an intent for the course price in cents, tagged with user and course', async () => {
    const { svc, stripe, payments } = build();

    const result = await svc.checkout(userId, String(courseId));

    expect(result).toEqual({
      clientSecret: 'secret_new',
      paymentIntentId: 'pi_new',
      amount: 49.99,
    });
    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 4999,
        currency: 'usd',
        metadata: { userId, courseId: String(courseId), paymentType: 'course' },
      }),
    );
    expect(payments.create).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentType: 'course',
        status: 'pending',
        amount: 49.99,
      }),
    );
  });

  it('reuses a pending intent when the price is unchanged', async () => {
    const { svc, stripe } = build({
      pending: { stripePaymentIntentId: 'pi_old' },
      existingIntent: {
        id: 'pi_old',
        amount: 4999,
        status: 'requires_payment_method',
        client_secret: 'secret_old',
      },
    });

    const result = await svc.checkout(userId, String(courseId));

    expect(result.paymentIntentId).toBe('pi_old');
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
  });

  it('makes a new intent when the price changed since the old one', async () => {
    const { svc, stripe, pending } = build({
      pending: { stripePaymentIntentId: 'pi_old' },
      existingIntent: {
        id: 'pi_old',
        amount: 1000,
        status: 'requires_payment_method',
      },
    });

    await svc.checkout(userId, String(courseId));

    expect(stripe.paymentIntents.create).toHaveBeenCalled();
    expect(pending?.save).toHaveBeenCalled();
  });

  it('refuses free, unpublished, missing and already-owned courses', async () => {
    await expect(
      build({
        course: { _id: courseId, status: 'published', price: 0 },
      }).svc.checkout(userId, String(courseId)),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      build({
        course: { _id: courseId, status: 'draft', price: 10 },
      }).svc.checkout(userId, String(courseId)),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      build({ course: null }).svc.checkout(userId, String(courseId)),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      build({ enrolled: true }).svc.checkout(userId, String(courseId)),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      build().svc.checkout(userId, 'not-an-id'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reports when Stripe is not configured', async () => {
    const original = config.stripe.secretKey;
    config.stripe.secretKey = undefined;
    try {
      const svc = new CoursePaymentService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      await expect(
        svc.checkout(userId, String(courseId)),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    } finally {
      config.stripe.secretKey = original;
    }
  });
});

describe('course payment confirmation', () => {
  const payment = {
    _id: new Types.ObjectId(),
    user: userId,
    course: courseId,
    amount: 49.99,
  };
  const intent = (over: Record<string, unknown> = {}) =>
    ({
      id: 'pi_1',
      status: 'succeeded',
      currency: 'usd',
      amount_received: 4999,
      metadata: { userId, courseId: String(courseId), paymentType: 'course' },
      ...over,
    }) as unknown as Stripe.PaymentIntent;

  it('completes the payment and enrols the learner', async () => {
    const { svc, payments, enrollments } = build({ payment });

    await svc.confirmPayment(intent());

    expect(payments.updateOne).toHaveBeenCalledWith(
      { _id: payment._id, status: { $ne: 'completed' } },
      { $set: { status: 'completed' } },
    );
    expect(enrollments.updateOne).toHaveBeenCalledWith(
      { userId, courseId },
      { $setOnInsert: { userId, courseId } },
      { upsert: true },
    );
  });

  it.each([
    ['a different amount', { amount_received: 100 }],
    ['an unsucceeded intent', { status: 'processing' }],
    ['another currency', { currency: 'eur' }],
    [
      'another user',
      {
        metadata: {
          userId: new Types.ObjectId().toString(),
          courseId: String(courseId),
        },
      },
    ],
    [
      'another course',
      { metadata: { userId, courseId: new Types.ObjectId().toString() } },
    ],
  ])('refuses %s without enrolling', async (_label, over) => {
    const { svc, enrollments } = build({ payment });

    await expect(svc.confirmPayment(intent(over))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(enrollments.updateOne).not.toHaveBeenCalled();
  });

  it('ignores an intent with no matching order', async () => {
    const { svc, enrollments } = build({ payment: null });
    await expect(svc.confirmPayment(intent())).resolves.toBeUndefined();
    expect(enrollments.updateOne).not.toHaveBeenCalled();
  });
});

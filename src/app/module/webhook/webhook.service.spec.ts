import { Types } from 'mongoose';
import config from '../../config';
import { WebhookService } from './webhook.service';

const userId = new Types.ObjectId();
const planId = new Types.ObjectId();

function build(
  over: {
    payment?: Record<string, unknown> | null;
    plan?: Record<string, unknown>;
  } = {},
) {
  const payment =
    over.payment === undefined
      ? {
          _id: new Types.ObjectId(),
          user: userId,
          subscribe: planId,
          amount: 49,
          paymentType: 'subscription',
          status: 'pending',
        }
      : over.payment;
  const paymentModel = {
    findOne: jest.fn(() => Promise.resolve(payment)),
    updateOne: jest.fn(() => Promise.resolve({})),
    updateMany: jest.fn(() => Promise.resolve({})),
  };
  const subscribeModel = {
    findById: jest.fn(() =>
      Promise.resolve({ _id: planId, durationDays: 30, ...over.plan }),
    ),
    updateOne: jest.fn(() => Promise.resolve({})),
  };
  const engagements = {
    confirmPayment: jest.fn(),
    syncRefund: jest.fn(() => Promise.resolve('eng1')),
    idByPaymentIntent: jest.fn(() => Promise.resolve('eng1')),
  };
  const coursePayments = { confirmPayment: jest.fn() };
  const emit = jest.fn();
  const svc = new WebhookService(
    engagements as never,
    coursePayments as never,
    { emit } as never,
    {} as never,
    paymentModel as never,
    subscribeModel as never,
  );
  return {
    svc,
    paymentModel,
    subscribeModel,
    engagements,
    coursePayments,
    emit,
  };
}

/** Runs one event through the real handler with the signature check stubbed. */
async function send(svc: WebhookService, event: unknown) {
  (svc as unknown as { stripe: unknown }).stripe = {
    webhooks: { constructEvent: () => event },
  };
  const original = config.stripe.webhookSecret;
  config.stripe.webhookSecret = 'whsec_test';
  const res = {
    json: jest.fn(),
    status: jest.fn().mockReturnThis(),
    send: jest.fn(),
  };
  try {
    await svc.handleWebhook(Buffer.from('{}'), 'sig', res as never);
  } finally {
    config.stripe.webhookSecret = original;
  }
  return res;
}

const subscriptionIntent = {
  id: 'pi_sub',
  status: 'succeeded',
  currency: 'usd',
  amount: 4900,
  amount_received: 4900,
  metadata: {
    userId: String(userId),
    subscribeId: String(planId),
    paymentType: 'subscription',
  },
};

describe('subscription payments', () => {
  it('completes the payment and sets an expiry from the plan duration', async () => {
    const { svc, paymentModel, subscribeModel } = build();

    await send(svc, {
      type: 'payment_intent.succeeded',
      data: { object: subscriptionIntent },
    });

    const [filter, update] = paymentModel.updateOne.mock
      .calls[0] as unknown as [
      { status: { $ne: string } },
      { $set: { status: string; expiresAt: Date } },
    ];
    expect(filter.status).toEqual({ $ne: 'completed' });
    expect(update.$set.status).toBe('completed');
    const days = (update.$set.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect(subscribeModel.updateOne).toHaveBeenCalled();
  });

  it('sets no expiry for a one-off plan', async () => {
    const { svc, paymentModel } = build({ plan: { durationDays: 0 } });
    await send(svc, {
      type: 'payment_intent.succeeded',
      data: { object: subscriptionIntent },
    });
    const [, update] = paymentModel.updateOne.mock.calls[0] as unknown as [
      unknown,
      { $set: Record<string, unknown> },
    ];
    expect(update.$set).not.toHaveProperty('expiresAt');
  });
});

describe('course payments', () => {
  it('routes course intents to course enrolment', async () => {
    const { svc, coursePayments, paymentModel } = build();
    const intent = {
      ...subscriptionIntent,
      metadata: { paymentType: 'course' },
    };
    await send(svc, {
      type: 'payment_intent.succeeded',
      data: { object: intent },
    });
    expect(coursePayments.confirmPayment).toHaveBeenCalledWith(intent);
    expect(paymentModel.findOne).not.toHaveBeenCalled();
  });
});

describe('refunds', () => {
  const charge = (over: Record<string, unknown> = {}) => ({
    type: 'charge.refunded',
    data: { object: { payment_intent: 'pi_1', refunded: true, ...over } },
  });

  it('marks payments and the engagement fee refunded on a full refund', async () => {
    const { svc, paymentModel, engagements, emit } = build();

    await send(svc, charge());

    expect(paymentModel.updateMany).toHaveBeenCalledWith(
      { stripePaymentIntentId: 'pi_1', status: 'completed' },
      { $set: { status: 'refunded' } },
    );
    expect(engagements.syncRefund).toHaveBeenCalledWith('pi_1');
    expect(emit).toHaveBeenCalledWith('payment.refunded', {
      paymentIntentId: 'pi_1',
      engagementId: 'eng1',
    });
  });

  it('ignores a partial refund', async () => {
    const { svc, paymentModel, engagements } = build();
    await send(svc, charge({ refunded: false }));
    expect(paymentModel.updateMany).not.toHaveBeenCalled();
    expect(engagements.syncRefund).not.toHaveBeenCalled();
  });

  it('does not announce a refund that our own dispute flow already recorded', async () => {
    const { svc, engagements, emit } = build();
    engagements.syncRefund.mockResolvedValueOnce(null as never);
    await send(svc, charge());
    expect(emit).not.toHaveBeenCalled();
  });

  it('reads the intent from an expanded object too', async () => {
    const { svc, engagements } = build();
    await send(svc, charge({ payment_intent: { id: 'pi_obj' } }));
    expect(engagements.syncRefund).toHaveBeenCalledWith('pi_obj');
  });
});

describe('disputes', () => {
  it('tells the admins about a chargeback, linked to the engagement', async () => {
    const { svc, emit } = build();

    await send(svc, {
      type: 'charge.dispute.created',
      data: {
        object: {
          id: 'dp_1',
          amount: 2500,
          reason: 'fraudulent',
          payment_intent: 'pi_9',
        },
      },
    });

    expect(emit).toHaveBeenCalledWith('payment.disputed', {
      stripeDisputeId: 'dp_1',
      paymentIntentId: 'pi_9',
      amountCents: 2500,
      reason: 'fraudulent',
      engagementId: 'eng1',
    });
  });
});

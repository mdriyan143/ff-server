import crypto from 'crypto';
import { env } from '../config/env';
import { Payment } from '../models/Payment';
import { User } from '../models/User';
import { AppError } from '../utils/errors';
import { settlePayment } from './paymentService';
import { ensureWallet } from './walletService';

const host = () =>
  env.SSLCOMMERZ_IS_LIVE ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com';

const keyFor = (tranId: string) => `ssl:${tranId}`;

export type GatewayResult = 'success' | 'review' | 'failed';

function assertConfigured() {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWD) {
    throw new AppError('Online payment is not set up yet', 503, 'GATEWAY_NOT_CONFIGURED');
  }
}

/** Creates a pending wallet deposit and returns the SSLCommerz payment page to open. */
export async function startDeposit(userId: string, amount: number, apiBaseUrl: string): Promise<string> {
  assertConfigured();
  const user = await User.findById(userId);
  if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');
  const wallet = await ensureWallet(userId);

  const tranId = `FF${crypto.randomBytes(12).toString('hex')}`;
  const payment = await Payment.create({
    userId,
    purpose: 'wallet_deposit',
    provider: 'sslcommerz',
    amount,
    currency: 'BDT',
    idempotencyKey: keyFor(tranId),
    referenceType: 'Wallet',
    referenceId: wallet._id,
    status: 'pending',
  });

  const callback = `${apiBaseUrl}/api/v1/payments/sslcommerz`;
  const form = new URLSearchParams({
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWD,
    total_amount: amount.toFixed(2),
    currency: 'BDT',
    tran_id: tranId,
    success_url: `${callback}/success`,
    fail_url: `${callback}/fail`,
    cancel_url: `${callback}/cancel`,
    ipn_url: `${callback}/ipn`,
    product_name: 'Wallet deposit',
    product_category: 'topup',
    product_profile: 'non-physical-goods',
    shipping_method: 'NO',
    cus_name: user.username,
    cus_email: user.email,
    // Required by the gateway, not collected from players
    cus_add1: 'Dhaka',
    cus_city: 'Dhaka',
    cus_postcode: '1000',
    cus_country: 'Bangladesh',
    cus_phone: '01700000000',
  });

  try {
    const res = await fetch(`${host()}/gwprocess/v4/api.php`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const data = (await res.json()) as { status?: string; GatewayPageURL?: string; failedreason?: string };
    if (data.status === 'SUCCESS' && data.GatewayPageURL) return data.GatewayPageURL;
    console.error('SSLCommerz session refused:', data.failedreason);
  } catch (err) {
    console.error('SSLCommerz session request failed:', err);
  }
  await Payment.updateOne({ _id: payment._id }, { status: 'failed' });
  throw new AppError('Could not open the payment page. Please try again.', 502, 'GATEWAY_ERROR');
}

/**
 * Credits a deposit only after SSLCommerz itself confirms it. The posted data is
 * public input, so nothing in it is trusted beyond the ids used to look things up.
 */
export async function confirmDeposit(tranId: string, valId: string): Promise<GatewayResult> {
  assertConfigured();
  const payment = await Payment.findOne({ idempotencyKey: keyFor(tranId), provider: 'sslcommerz' });
  if (!payment) return 'failed';
  if (payment.status === 'verified') return 'success';

  const query = new URLSearchParams({
    val_id: valId,
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWD,
    format: 'json',
  });
  const res = await fetch(`${host()}/validator/api/validationserverAPI.php?${query}`, {
    signal: AbortSignal.timeout(15000),
  });
  const data = (await res.json()) as Record<string, string | undefined>;

  const genuine =
    (data.status === 'VALID' || data.status === 'VALIDATED') &&
    data.tran_id === tranId &&
    data.currency === 'BDT' &&
    Number(data.amount) === payment.amount;
  if (!genuine) return 'failed';

  const gatewayTransactionId = (data.bank_tran_id || tranId).toUpperCase();

  // An earlier fail or cancel callback must not block money that was really paid
  await Payment.updateOne({ _id: payment._id, status: 'failed', verifiedBy: null }, { status: 'pending' });

  if (String(data.risk_level) === '1') {
    // Left for a finance admin to approve or reject
    await Payment.updateOne({ _id: payment._id, status: 'pending' }, { gatewayTransactionId });
    return 'review';
  }

  try {
    await settlePayment({ paymentId: payment._id.toString(), approved: true, gatewayTransactionId });
  } catch (err) {
    // The success redirect and the IPN can arrive together
    if (!(err instanceof AppError && err.code === 'ALREADY_PROCESSED')) throw err;
  }
  return 'success';
}

/** Marks an abandoned deposit. A later confirmed payment still gets credited. */
export async function abandonDeposit(tranId: string): Promise<void> {
  await Payment.updateOne(
    { idempotencyKey: keyFor(tranId), provider: 'sslcommerz', status: 'pending', gatewayTransactionId: null },
    { status: 'failed' }
  );
}

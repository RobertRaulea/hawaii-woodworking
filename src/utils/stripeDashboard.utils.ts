const STRIPE_DASHBOARD_URLS: Record<string, string> = {
  test: 'https://dashboard.stripe.com/acct_1RYni5I8gZB3b1Rz/test/payments',
  production: 'https://dashboard.stripe.com/payments',
};

export const buildStripePaymentUrl = (
  paymentIntentId: string | undefined,
  environment: string | undefined,
): string | null => {
  if (!paymentIntentId || !/^pi_[A-Za-z0-9]+$/.test(paymentIntentId))
    return null;
  const base = environment ? STRIPE_DASHBOARD_URLS[environment] : undefined;
  return base ? `${base}/${paymentIntentId}` : null;
};

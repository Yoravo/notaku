const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadTs(file, dependencies) {
  const source = fs.readFileSync(require.resolve(file), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: (name) => (name in dependencies ? dependencies[name] : require(name)),
    console,
    Date,
    Buffer,
    Set,
    Map,
    URL,
    Intl,
    process,
    Response,
    Request,
  });
  return exports;
}

const effectivePlanMod = loadTs('../src/lib/effective-plan.ts', {});
const planLimitsMod = loadTs('../src/lib/plan-limits.ts', {
  './prisma': { prisma: {} },
  './effective-plan': effectivePlanMod,
});

const TIER_CASES = [
  { name: 'FREE', state: { plan: 'FREE', subscription: null }, expected: 'FREE' },
  { name: 'LITE', state: { plan: 'LITE', subscription: { status: 'ACTIVE', plan: 'LITE', currentPeriodEnd: new Date(Date.now() + 86_400_000) } }, expected: 'LITE' },
  { name: 'PRO', state: { plan: 'PRO', subscription: { status: 'ACTIVE', plan: 'PRO', currentPeriodEnd: new Date(Date.now() + 86_400_000) } }, expected: 'PRO' },
  { name: 'BUSINESS', state: { plan: 'BUSINESS', subscription: { status: 'ACTIVE', plan: 'BUSINESS', currentPeriodEnd: new Date(Date.now() + 86_400_000) } }, expected: 'BUSINESS' },
  { name: 'EXPIRED_PRO', state: { plan: 'PRO', subscription: { status: 'ACTIVE', plan: 'PRO', currentPeriodEnd: new Date(Date.now() - 60_000) } }, expected: 'FREE' },
  { name: 'EXPIRED_BUSINESS', state: { plan: 'BUSINESS', subscription: { status: 'ACTIVE', plan: 'BUSINESS', currentPeriodEnd: new Date(Date.now() - 60_000) } }, expected: 'FREE' },
];

test('profit-loss CSV export allows PRO/BUSINESS and rejects FREE/LITE/expired subscriptions', async () => {
  for (const tc of TIER_CASES) {
    const resolved = effectivePlanMod.resolveEffectivePlan(tc.state);
    const route = loadTs('../src/app/api/reports/profit-loss/export/route.ts', {
      '@/lib/auth': { auth: { api: { getSession: async () => ({ user: { id: 'u1' } }) } } },
      '@/lib/prisma': {
        prisma: {
          invoice: { findMany: async () => [] },
          expense: { findMany: async () => [] },
        },
      },
      'next/headers': { headers: async () => ({}) },
      'next/server': {
        NextResponse: Object.assign(
          class FakeResponse {
            constructor(body, init = {}) {
              this.body = body;
              this.status = init.status ?? 200;
              this.headers = init.headers ?? {};
            }
          },
          { json: (body, init = {}) => ({ status: init.status ?? 200, json: async () => body }) },
        ),
      },
      '@/lib/invoice-utils': { formatDateWIB: () => '01/12/2026', getYearMonthWIB: () => ({ year: 2026, month: 12 }) },
      '@/lib/csv': loadTs('../src/lib/csv.ts', {}),
      '@/lib/effective-plan': { getEffectivePlan: async () => resolved },
      '@/lib/plan-limits': planLimitsMod,
    });

    const res = await route.GET(new Request('http://localhost/api/reports/profit-loss/export?month=2026-12'));
    const allowed = tc.expected === 'PRO' || tc.expected === 'BUSINESS';
    assert.equal(res.status, allowed ? 200 : 403, `profit-loss export mismatch for ${tc.name}`);
  }
});

test('PRO features (invoice design & recurring invoices) allow PRO/BUSINESS and reject FREE/LITE/expired', async () => {
  for (const tc of TIER_CASES) {
    const resolved = effectivePlanMod.resolveEffectivePlan(tc.state);
    const allowed = tc.expected === 'PRO' || tc.expected === 'BUSINESS';

    const settingsActions = loadTs('../src/actions/settings.ts', {
      '@/lib/auth': { auth: { api: { getSession: async () => ({ user: { id: 'u1' } }) } } },
      '@/lib/prisma': { prisma: { user: { update: async () => ({}) } } },
      'next/headers': { headers: async () => ({}) },
      'next/cache': { revalidatePath() {} },
      '@/generated/prisma/client': {},
      '@/lib/rate-limit': { checkServerActionRateLimit: async () => {} },
      '@/actions/bank-settings': { saveInitialBankAccount: async () => ({ success: true }) },
      '@/lib/effective-plan': { getEffectivePlan: async () => resolved },
      '@/lib/plan-limits': planLimitsMod,
    });

    if (allowed) {
      await settingsActions.updateInvoiceDesign('MODERN', '#0f6b4f', 'Helvetica');
    } else {
      await assert.rejects(
        settingsActions.updateInvoiceDesign('MODERN', '#0f6b4f', 'Helvetica'),
        /Pro dan Business/i,
        `updateInvoiceDesign should reject ${tc.name}`,
      );
    }

    const recurringActions = loadTs('../src/actions/recurring-invoices.ts', {
      '@/lib/auth': { auth: { api: { getSession: async () => ({ user: { id: 'u1' } }) } } },
      '@/lib/prisma': {
        prisma: {
          customer: { findUnique: async () => ({ id: 'c1' }) },
          auditLog: { findMany: async () => [] },
        },
      },
      'next/headers': { headers: async () => ({}) },
      'next/cache': { revalidatePath() {} },
      '@/lib/audit-log': { auditLog: async () => {} },
      '@/lib/rate-limit': { checkServerActionRateLimit: async () => {} },
      '@/lib/effective-plan': { getEffectivePlan: async () => resolved },
      '@/lib/plan-limits': planLimitsMod,
      '@/lib/recurring-invoices': {
        calculateNextRunDate: () => '2027-01-01',
        getTodayDateStrWIB: () => '2026-12-01',
        calculateDueDateStr: () => '2026-12-08',
      },
      '@/lib/invoice-calculations': { calculateInvoiceTotals: () => ({ subtotal: 1000, discountType: 'FIXED', discountValue: 0, discountAmount: 0, taxRate: 0, taxAmount: 0, total: 1000 }) },
      '@/lib/invoice-number': { generateInvoiceNumber: async () => 'INV-1' },
      '@/lib/email': { sendEmail: async () => {} },
      '@/lib/email-templates': { renderInvoiceEmailHtml: () => '' },
      '@/lib/invoice-utils': { formatDateWIB: () => '01 Des 2026' },
    });

    const createPayload = {
      title: 'Retainer',
      customerId: 'c1',
      frequency: 'MONTHLY',
      startDate: '2026-12-01',
      items: [{ description: 'Service', quantity: 1, price: 1000 }],
    };

    if (allowed) {
      const created = await recurringActions.createRecurringInvoice(createPayload);
      assert.equal(created.success, true, `createRecurringInvoice should allow ${tc.name}`);
    } else {
      await assert.rejects(
        recurringActions.createRecurringInvoice(createPayload),
        /PRO dan Business/i,
        `createRecurringInvoice should reject ${tc.name}`,
      );
      await assert.rejects(
        recurringActions.triggerRecurringInvoiceNow('rec_1'),
        /PRO dan Business/i,
        `triggerRecurringInvoiceNow should reject ${tc.name}`,
      );
    }
  }
});

test('BUSINESS features (API keys, webhooks, domains, bot tests, Developer API v1) allow only active BUSINESS', async () => {
  for (const tc of TIER_CASES) {
    const resolved = effectivePlanMod.resolveEffectivePlan(tc.state);
    const allowed = tc.expected === 'BUSINESS';

    const devActions = loadTs('../src/actions/developer.ts', {
      '@/lib/auth': { auth: { api: { getSession: async () => ({ user: { id: 'u1' } }) } } },
      '@/lib/prisma': {
        prisma: {
          apiKey: { count: async () => 0, create: async () => ({ id: 'k1' }) },
          webhookEndpoint: { count: async () => 0, create: async () => ({ id: 'w1' }) },
        },
      },
      'next/headers': { headers: async () => ({}) },
      'next/cache': { revalidatePath() {} },
      '@/lib/rate-limit': { checkServerActionRateLimit: async () => {} },
      '@/lib/audit-log': { auditLog: async () => {} },
      '@/lib/api-keys': {
        generateApiKey: () => ({ rawKey: 'ntk_live_abc', keyPrefix: 'ntk_live_abc', keyHash: 'hash' }),
        generateWebhookSecret: () => 'whsec_test',
      },
      '@/lib/safe-webhook': { assertSafeWebhookUrl: async (u) => ({ url: new URL(u), addresses: [] }) },
      '@/lib/effective-plan': { getEffectivePlan: async () => resolved },
      '@/lib/plan-limits': planLimitsMod,
    });

    const apiKeyRes = await devActions.createApiKeyAction({ name: 'Prod Key' });
    assert.equal(apiKeyRes.success, allowed, `createApiKeyAction mismatch for ${tc.name}`);

    const webhookRes = await devActions.createWebhookAction({
      url: 'https://hooks.example.com/notaku',
      events: ['invoice.paid'],
    });
    assert.equal(webhookRes.success, allowed, `createWebhookAction mismatch for ${tc.name}`);

    const notifActions = loadTs('../src/actions/notifications.ts', {
      '@/lib/auth': { auth: { api: { getSession: async () => ({ user: { id: 'u1' } }) } } },
      '@/lib/prisma': { prisma: { user: { update: async () => ({}) } } },
      'next/headers': { headers: async () => ({}) },
      'next/cache': { revalidatePath() {} },
      '@/lib/rate-limit': { checkServerActionRateLimit: async () => {} },
      '@/lib/audit-log': { auditLog: async () => {} },
      '@/lib/bot-notifications': {
        sendTelegramMessage: async () => ({ success: true }),
        sendDiscordWebhook: async () => ({ success: true }),
      },
      '@/lib/effective-plan': { getEffectivePlan: async () => resolved },
      '@/lib/plan-limits': planLimitsMod,
    });

    if (allowed) {
      assert.equal((await notifActions.sendTestTelegramNotification('123:abc', '999')).success, true);
      assert.equal((await notifActions.sendTestDiscordNotification('https://discord.com/api/webhooks/1/tok')).success, true);
    } else {
      await assert.rejects(
        notifActions.sendTestTelegramNotification('123:abc', '999'),
        /Business/i,
        `sendTestTelegramNotification should reject ${tc.name}`,
      );
      await assert.rejects(
        notifActions.sendTestDiscordNotification('https://discord.com/api/webhooks/1/tok'),
        /Business/i,
        `sendTestDiscordNotification should reject ${tc.name}`,
      );
    }

    const v1Route = loadTs('../src/app/api/v1/invoices/route.ts', {
      'next/server': {
        NextResponse: { json: (body, init = {}) => ({ status: init.status ?? 200, json: async () => body }) },
      },
      '@/lib/api-keys': {
        validateApiKey: async () => ({
          id: 'key_1',
          user: { id: 'u1', ...tc.state },
        }),
      },
      '@/lib/rate-limit': { checkRateLimit: async () => true },
      '@/lib/prisma': {
        prisma: {
          invoice: { findMany: async () => [], count: async () => 0 },
        },
      },
      '@/lib/invoice-number': { generateInvoiceNumber: async () => 'INV-1' },
      '@/lib/invoice-calculations': { calculateInvoiceTotals: () => ({}) },
      '@/lib/webhook-dispatcher': { dispatchWebhook: async () => {} },
      '@/lib/effective-plan': effectivePlanMod,
      '@/lib/plan-limits': planLimitsMod,
    });

    const apiRes = await v1Route.GET(
      new Request('http://localhost/api/v1/invoices', {
        headers: { authorization: 'Bearer ntk_live_test' },
      }),
    );
    assert.equal(apiRes.status, allowed ? 200 : 403, `/api/v1/invoices mismatch for ${tc.name}`);
  }
});

test('GET /api/payment/create reconciles owned subscription attempt and schedules outbox processing on completion', async () => {
  const afterTasks = [];
  let rateAllowed = true;
  let foundAttempt = { id: 'att_1' };

  const route = loadTs('../src/app/api/payment/create/route.ts', {
    '@/lib/auth': { auth: { api: { getSession: async () => ({ user: { id: 'u1' } }) } } },
    'next/headers': { headers: async () => ({}) },
    'next/server': {
      after: (fn) => afterTasks.push(fn),
      NextResponse: { json: (body, init = {}) => ({ status: init.status ?? 200, json: async () => body }) },
    },
    '@/lib/rate-limit': { checkRateLimit: async () => rateAllowed },
    '@/lib/prisma': {
      prisma: {
        paymentAttempt: { findFirst: async () => foundAttempt },
      },
    },
    '@/lib/payment-checkout': { createOrReuseCheckout: async () => ({}), CheckoutConflictError: class extends Error {} },
    '@/lib/payment-reconciliation': {
      reconcilePaymentAttempt: async (id) => ({
        state: 'completed',
        purpose: 'SUBSCRIPTION',
        attemptId: id,
        invoiceId: null,
        userId: 'u1',
        alreadyCompleted: false,
      }),
    },
    '@/lib/payment-outbox': { processPaymentOutbox: async () => ({ delivered: 1, failed: 0 }) },
    '@/lib/promos': { validatePromoCode: async () => ({ valid: false }), getPlanPrice: () => 49000 },
    '@/lib/app-url': { getCanonicalAppOrigin: () => 'https://notaku.store' },
  });

  const okRes = await route.GET(new Request('http://localhost/api/payment/create?attemptId=att_1'));
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.json()).state, 'completed');
  assert.equal(afterTasks.length, 1);
  await afterTasks[0]();

  foundAttempt = null;
  const notFound = await route.GET(new Request('http://localhost/api/payment/create?attemptId=other'));
  assert.equal(notFound.status, 404);

  rateAllowed = false;
  const limited = await route.GET(new Request('http://localhost/api/payment/create?attemptId=att_1'));
  assert.equal(limited.status, 429);
});

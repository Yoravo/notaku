const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadTypeScript(file, dependencies) {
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

function makeReminderHarness({ concurrentPaid = false } = {}) {
  const pastDue = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
  const invoiceRow = {
    id: 'inv_1',
    userId: 'seller_1',
    customerId: 'cust_1',
    number: 'INV-001',
    publicId: 'pub_1',
    status: 'SENT',
    enableReminder: true,
    dueDate: pastDue,
    lastReminderType: null,
    lastReminderAt: null,
    subtotal: 100000,
    discountType: 'FIXED',
    discountValue: 0,
    discountAmount: 0,
    taxRate: 0,
    taxAmount: 0,
    total: 100000,
    currency: 'IDR',
    customer: { name: 'Buyer', email: 'buyer@example.test' },
    user: { businessName: 'Shop', name: 'Seller' },
    items: [{ description: 'Item', quantity: 1, price: 100000, amount: 100000 }],
  };

  let liveStatus = 'SENT';
  const emailsSent = [];
  const updateManyCalls = [];

  const prisma = {
    invoice: {
      findMany: async () => {
        const snapshot = { ...invoiceRow, status: liveStatus };
        if (concurrentPaid) liveStatus = 'PAID';
        return [snapshot];
      },
      updateMany: async (args) => {
        updateManyCalls.push(args);
        const statusFilter = args.where?.status;
        const matches =
          typeof statusFilter === 'string'
            ? liveStatus === statusFilter
            : Array.isArray(statusFilter?.in)
              ? statusFilter.in.includes(liveStatus)
              : true;
        if (!matches) return { count: 0 };
        if (args.data?.status) liveStatus = args.data.status;
        return { count: 1 };
      },
      update: async () => {
        throw new Error('Unconditional invoice.update should not be called by reminder cron');
      },
    },
    auditLog: {
      findMany: async () => [],
    },
  };

  const savedSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-cron-secret';

  const route = loadTypeScript('../src/app/api/cron/invoice-reminders/route.ts', {
    '@/lib/prisma': { prisma },
    'next/server': {
      NextResponse: {
        json: (body, init = {}) => ({ status: init.status ?? 200, json: async () => body }),
      },
    },
    crypto,
    '@/lib/email-templates': { renderInvoiceEmailHtml: () => '<p>reminder</p>' },
    '@/lib/email': { sendEmail: async (payload) => emailsSent.push(payload) },
    '@/lib/invoice-utils': { formatDateWIB: () => '01 Des 2026' },
    '@/lib/currencies': { formatMoney: (v) => `Rp${v}` },
    '@/lib/audit-log': { auditLog: async () => {} },
    '@/lib/bot-notifications': { notifySellerDueToday: async () => {} },
  });

  return {
    route,
    emailsSent,
    updateManyCalls,
    getLiveStatus: () => liveStatus,
    restore: () => {
      if (savedSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = savedSecret;
    },
  };
}

test('invoice reminder cron does not overwrite concurrent PAID status to OVERDUE or email buyer', async () => {
  const h = makeReminderHarness({ concurrentPaid: true });
  try {
    const res = await h.route.GET(
      new Request('http://localhost/api/cron/invoice-reminders', {
        headers: { authorization: 'Bearer test-cron-secret' },
      }),
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(h.getLiveStatus(), 'PAID');
    assert.equal(body.statusUpdatedToOverdue, 0);
    assert.equal(body.remindersSent, 0);
    assert.equal(h.emailsSent.length, 0);
    assert.equal(h.updateManyCalls[0].where.id, 'inv_1');
    assert.equal(h.updateManyCalls[0].where.status, 'SENT');
  } finally {
    h.restore();
  }
});

test('invoice reminder cron transitions still-SENT past-due invoice to OVERDUE and sends reminder', async () => {
  const h = makeReminderHarness({ concurrentPaid: false });
  try {
    const res = await h.route.GET(
      new Request('http://localhost/api/cron/invoice-reminders', {
        headers: { authorization: 'Bearer test-cron-secret' },
      }),
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(h.getLiveStatus(), 'OVERDUE');
    assert.equal(body.statusUpdatedToOverdue, 1);
    assert.equal(body.remindersSent, 1);
    assert.equal(h.emailsSent.length, 1);
  } finally {
    h.restore();
  }
});

function makeBankHarness({ failEmail = false, userName = 'Owner <script>x</script>' } = {}) {
  const savedAuthSecret = process.env.BETTER_AUTH_SECRET;
  process.env.BETTER_AUTH_SECRET = 'test-better-auth-secret';
  const verifications = [];
  const auditLogs = [];
  const emails = [];
  const rateCounts = new Map();
  let userRow = {
    id: 'user_1',
    email: 'owner@example.test',
    name: userName,
    bankName: 'BCA',
    bankAccountNumber: '11112222',
    bankAccountName: 'OLD NAME',
    bankAccountLocked: true,
  };

  const tx = {
    verification: {
      findUnique: async ({ where }) =>
        verifications.find((v) => v.id === where.id) ?? null,
      upsert: async ({ where, create, update }) => {
        const existing = verifications.find((v) => v.id === where.id);
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const row = { ...create, createdAt: new Date() };
        verifications.push(row);
        return row;
      },
      deleteMany: async ({ where }) => {
        let count = 0;
        for (let i = verifications.length - 1; i >= 0; i--) {
          const v = verifications[i];
          const matchId = where.id === undefined || v.id === where.id;
          const matchIdent = where.identifier === undefined || v.identifier === where.identifier;
          const matchVal = where.value === undefined || v.value === where.value;
          const matchExp = !where.expiresAt?.gte || v.expiresAt >= where.expiresAt.gte;
          if (matchId && matchIdent && matchVal && matchExp) {
            verifications.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    user: {
      findUnique: async () => ({ ...userRow }),
      update: async ({ data }) => {
        userRow = { ...userRow, ...data };
        return { ...userRow };
      },
      updateMany: async ({ where, data }) => {
        if (
          userRow.id === where.id &&
          (where.bankAccountNumber === undefined || userRow.bankAccountNumber === where.bankAccountNumber) &&
          (where.bankAccountLocked === undefined || userRow.bankAccountLocked === where.bankAccountLocked)
        ) {
          userRow = { ...userRow, ...data };
          return { count: 1 };
        }
        return { count: 0 };
      },
    },
  };

  const prisma = {
    ...tx,
    $transaction: async (cb) => cb(tx),
  };

  const actions = loadTypeScript('../src/actions/bank-settings.ts', {
    '@/lib/auth': { auth: { api: { getSession: async () => ({ user: { id: userRow.id, email: userRow.email, name: userRow.name } }) } } },
    '@/lib/prisma': { prisma },
    'next/headers': { headers: async () => ({}) },
    'next/cache': { revalidatePath() {} },
    '@/lib/rate-limit': {
      checkServerActionRateLimit: async () => {},
      checkRateLimit: async (key, max) => {
        const next = (rateCounts.get(key) || 0) + 1;
        rateCounts.set(key, next);
        return next <= max;
      },
    },
    '@/lib/email': {
      sendEmail: async (payload) => {
        if (failEmail) throw new Error('SMTP down');
        emails.push(payload);
      },
    },
    '@/lib/audit-log': {
      auditLog: async (event, detail) => {
        auditLogs.push({ event, detail });
      },
    },
    '@/lib/html': loadTypeScript('../src/lib/html.ts', {}),
    '@/lib/validations': {
      bankAccountSchema: { parse: (d) => d },
    },
    crypto,
  });

  return {
    actions,
    verifications,
    auditLogs,
    emails,
    getUserRow: () => userRow,
    setUserRow: (patch) => {
      userRow = { ...userRow, ...patch };
    },
    restore: () => {
      if (savedAuthSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
      else process.env.BETTER_AUTH_SECRET = savedAuthSecret;
    },
  };
}

test('bank OTP is hashed in Verification, excluded from AuditLog, escapes name HTML, and is single-use', async () => {
  const h = makeBankHarness();
  try {
  const reqRes = await h.actions.requestBankChangeOtp();
  assert.equal(reqRes.success, true);
  assert.equal(h.verifications.length, 1);
  assert.equal(h.emails.length, 1);

  const otpMatch = h.emails[0].html.match(/>(\d{6})<\/p>/);
  assert.ok(otpMatch, 'OTP code must appear in the email body');
  const otpCode = otpMatch[1];

  // Stored value must be salted hash, never plaintext OTP, and AuditLog must not contain otpCode.
  assert.match(h.verifications[0].value, /^[a-f0-9]{64}$/);
  assert.equal(h.emails[0].subject.includes(otpCode), false);
  assert.deepEqual(Object.keys(h.auditLogs[0].detail).sort(), ['expiresAt', 'userId']);
  assert.equal(h.emails[0].html.includes('<script>'), false);
  assert.equal(h.emails[0].html.includes('&lt;script&gt;'), true);

  // Concurrent submissions with the same valid OTP must allow only one update.
  const [first, second] = await Promise.all([
    h.actions.verifyOtpAndUpdateBankAccount({
      bankName: 'Mandiri',
      bankAccountNumber: '99990000',
      bankAccountName: 'New Name',
      otpCode,
    }),
    h.actions.verifyOtpAndUpdateBankAccount({
      bankName: 'BRI',
      bankAccountNumber: '77776666',
      bankAccountName: 'Attacker Replay',
      otpCode,
    }),
  ]);

  assert.equal([first.success, second.success].filter(Boolean).length, 1);
  assert.equal(h.verifications.length, 0);
  assert.equal(h.getUserRow().bankAccountNumber, '99990000');

  // Sequential replay must also fail.
  const replay = await h.actions.verifyOtpAndUpdateBankAccount({
    bankName: 'BNI',
    bankAccountNumber: '55554444',
    bankAccountName: 'Replay Name',
    otpCode,
  });
  assert.equal(replay.success, false);
  assert.equal(h.getUserRow().bankAccountNumber, '99990000');
  } finally {
    h.restore();
  }
});

test('bank OTP cleans up on email failure, invalidates after 5 wrong guesses, and locks initial bank atomically', async () => {
  const failedMail = makeBankHarness({ failEmail: true });
  try {
    const failRes = await failedMail.actions.requestBankChangeOtp();
    assert.equal(failRes.success, false);
    assert.equal(failedMail.verifications.length, 0);
  } finally {
    failedMail.restore();
  }

  const h = makeBankHarness();
  try {
    await h.actions.requestBankChangeOtp();
    const otpCode = h.emails[0].html.match(/>(\d{6})<\/p>/)[1];
    const wrongCode = otpCode === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i++) {
      const res = await h.actions.verifyOtpAndUpdateBankAccount({
        bankName: 'Mandiri',
        bankAccountNumber: '99990000',
        bankAccountName: 'New Name',
        otpCode: wrongCode,
      });
      assert.equal(res.success, false);
    }
    assert.equal(h.verifications.length, 0, 'OTP must be deleted after 5 failed attempts');

    // Initial bank setup must fail atomically if already locked/registered.
    await assert.rejects(
      h.actions.saveInitialBankAccount({
        bankName: 'BCA',
        bankAccountNumber: '12345678',
        bankAccountName: 'Owner',
      }),
      /OTP email/i,
    );
    h.setUserRow({ bankAccountNumber: null, bankAccountLocked: false });
    const initRes = await h.actions.saveInitialBankAccount({
      bankName: 'BCA',
      bankAccountNumber: '12345678',
      bankAccountName: 'Owner',
    });
    assert.equal(initRes.success, true);
    assert.equal(h.getUserRow().bankAccountLocked, true);
  } finally {
    h.restore();
  }
});

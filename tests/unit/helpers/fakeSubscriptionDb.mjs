// In-memory stand-in for the database calls the webhook processor makes.
// No network, no real database.

/** `organizations`: only the ones that are not simply active, e.g. `{ 'org-1': 'inactive' }` */
export function createFakeDb({ rows = [], history = [], organizations = {} } = {}) {
  const state = {
    rows: rows.map(row => ({ updatedAt: new Date('2026-01-01T00:00:00Z'), ...row })),
    history: history.map(entry => ({ ...entry })),
    organizations,
    failNextWrite: null
  };
  let tick = 0;
  let lastTransaction = Promise.resolve();

  const matches = (record, where) =>
    Object.entries(where).every(([key, value]) => {
      const actual = record[key];
      if (Array.isArray(value?.in)) return value.in.includes(actual);
      if (actual instanceof Date && value instanceof Date) return actual.getTime() === value.getTime();
      return (actual ?? null) === (value ?? null);
    });

  const copyOf = row => (row ? { ...row } : null);

  // The code asks only for organizations that are open
  const isOpen = ({ id, deletedAt, OR }) => {
    if (deletedAt !== null || JSON.stringify(OR) !== '[{"status":null},{"status":{"not":"inactive"}}]') throw new Error('another question about organizations');
    return state.organizations[id] !== 'inactive';
  };

  const api = {
    organizations: {
      findFirst: async ({ where }) => (isOpen(where) ? { id: where.id } : null),
      updateMany: async ({ where }) => ({ count: isOpen(where) ? 1 : 0 })
    },
    subscriptions: {
      // A read gives a copy, as a database does: later changes do not show in it
      findFirst: async ({ where }) => copyOf(state.rows.find(row => matches(row, where))),
      findUnique: async ({ where }) => copyOf(state.rows.find(row => matches(row, where))),
      create: async ({ data }) => {
        if (state.rows.some(row => row.organizationId === data.organizationId)) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        const row = { id: state.rows.length + 1, updatedAt: new Date('2026-01-01T00:00:00Z'), ...data };
        state.rows.push(row);
        return copyOf(row);
      },
      updateMany: async ({ where, data }) => {
        if (state.failNextWrite) {
          const error = state.failNextWrite;
          state.failNextWrite = null;
          throw error;
        }
        // As Prisma does: a write without a value touches no row and answers 0, and updatedAt moves
        // by itself only when the write doesn't set it
        const values = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
        if (Object.keys(values).length === 0) return { count: 0 };
        const targets = state.rows.filter(row => matches(row, where));
        for (const row of targets) {
          tick += 1;
          Object.assign(row, { updatedAt: new Date(Date.UTC(2026, 0, 2) + tick * 1000) }, values);
        }
        return { count: targets.length };
      }
    },
    subscription_history: {
      // Newest first is the only order the code asks for
      findFirst: async ({ where, orderBy }) => {
        const found = state.history.filter(entry => matches(entry, where));
        return (orderBy?.id === 'desc' ? found[found.length - 1] : found[0]) || null;
      },
      findMany: async ({ where }) => state.history.filter(entry => matches(entry, where)),
      create: async ({ data }) => {
        state.history.push({ ...data });
        return data;
      }
    },
    // Keeps the result only if the callback succeeds. One at a time, as two that write the same row are
    $transaction: callback => {
      const run = lastTransaction.then(() => transaction(callback));
      lastTransaction = run.catch(() => {});
      return run;
    }
  };

  async function transaction(callback) {
    const snapshot = {
      rows: state.rows.map(row => ({ ...row })),
      history: state.history.map(entry => ({ ...entry }))
    };
    try {
      return await callback(api);
    } catch (error) {
      state.rows = snapshot.rows;
      state.history = snapshot.history;
      throw error;
    }
  }

  return { db: api, state };
}

// Stripe subscription in the newer shape: billing period on the item
export function stripeSubscription(overrides = {}) {
  return {
    id: 'sub_x',
    customer: 'cus_1',
    status: 'active',
    metadata: { organizationId: 'org-1' },
    cancel_at: null,
    canceled_at: null,
    trial_start: null,
    trial_end: null,
    items: {
      data: [
        {
          current_period_start: 1767225600,
          current_period_end: 1769904000,
          price: { id: 'price_pro', product: 'prod_pro' }
        }
      ]
    },
    ...overrides
  };
}

export function subscriptionRow(overrides = {}) {
  return {
    id: 1,
    organizationId: 'org-1',
    planId: 'professional',
    status: 'active',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_x',
    stripeProductId: 'prod_pro',
    stripePriceId: 'price_pro',
    currentPeriodStart: new Date(1767225600 * 1000),
    currentPeriodEnd: new Date(1769904000 * 1000),
    cancelAt: null,
    canceledAt: null,
    trialStart: null,
    trialEnd: null,
    ...overrides
  };
}

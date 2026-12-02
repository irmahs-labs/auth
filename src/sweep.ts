// The CNIL recommends deleting accounts two years after their last use; the
// privacy policy (irmahs.dev/privacy) promises it.
export const INACTIVE = "2 years";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes every account nobody has used for two years: not signed in since
 * (its "updatedAt", which signing in moves) and with no session refreshed
 * since. Its sessions and Google link go with it (on delete cascade).
 */
export const SWEEP_SQL = `delete from "user" u
where u."updatedAt" < now() - interval '${INACTIVE}'
  and not exists (
    select 1 from "session" s
    where s."userId" = u."id" and s."updatedAt" >= now() - interval '${INACTIVE}'
  )`;

/**
 * Deletes the record of every browser whose sign-in has run out: the policy
 * keeps one record per browser you are signed in on, and Better Auth only
 * clears an expired one if that browser comes back, which it never does once
 * its cookie is gone. Its last use moves to the account's "updatedAt" first,
 * so the inactive-account sweep still counts from the real last use.
 */
export const EXPIRED_SESSIONS_SQL = `with gone as (
  delete from "session" where "expiresAt" < now()
  returning "userId", "updatedAt"
)
update "user" u
set "updatedAt" = g."lastUsed"
from (
  select "userId", max("updatedAt") as "lastUsed" from gone group by "userId"
) g
where u."id" = g."userId" and u."updatedAt" < g."lastUsed"`;

/** The one thing the sweep asks of the database */
export interface Queryable {
  query: (sql: string) => Promise<{ rowCount: number | null }>;
}

export const sweepInactive = async (pool: Queryable) => {
  const result = await pool.query(SWEEP_SQL);

  return result.rowCount ?? 0;
};

export const sweepExpiredSessions = async (pool: Queryable) => {
  await pool.query(EXPIRED_SESSIONS_SQL);
};

/** Sweeps once at startup, then every day */
export const startSweeping = (pool: Queryable) => {
  const run = async () => {
    try {
      await sweepExpiredSessions(pool);
      const deleted = await sweepInactive(pool);

      if (deleted > 0) {
        console.log(`deleted ${deleted} inactive account(s)`);
      }
    } catch (error) {
      console.error("account sweep failed", error);
    }
  };

  void run();

  return setInterval(run, DAY_MS);
};

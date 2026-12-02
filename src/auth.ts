import { betterAuth } from "better-auth";
import { Pool } from "pg";

import { env } from "./env.js";

export const pool = new Pool({ connectionString: env.databaseUrl });

// What Google hands back that no app uses: they are never kept, so the
// account row holds only who the person is (see irmahs.dev/privacy).
const withoutTokens = <T>(account: T) =>
  Promise.resolve({
    data: {
      ...account,
      accessToken: null,
      accessTokenExpiresAt: null,
      idToken: null,
      refreshToken: null,
      refreshTokenExpiresAt: null,
    },
  });

// One account for every irmahs.dev app. Google is the only way in, so there
// are no passwords to store, reset or leak.
export const auth = betterAuth({
  advanced: {
    cookiePrefix: "irmahs",
    crossSubDomainCookies: env.cookieDomain
      ? { domain: env.cookieDomain, enabled: true }
      : undefined,
    // Apps store this id against their own rows, in their own databases.
    database: { generateId: "uuid" },
    // Who is asking, for the rate limits (3 sign-ins per 10 seconds, 100
    // other requests). Requests come through Cloudflare, then Caddy, which
    // trusts no proxy and so sets X-Forwarded-For to the Cloudflare server
    // that relayed the request: shared by many visitors, and one visitor
    // spreads over many. Cloudflare names the visitor in CF-Connecting-IP.
    // X-Forwarded-For stays for requests that skip Cloudflare (local runs).
    // The address is only held in memory for the rate limits, never stored.
    ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
  },
  appName: "IrmaHS Labs",
  baseURL: env.authUrl,
  database: pool,
  // Only what the service needs is kept (irmahs.dev/privacy): a signed-in
  // browser without its address or user agent, and an account without
  // Google's tokens. Signing in marks the person as active, which the
  // inactive-account sweep reads (sweep.ts).
  databaseHooks: {
    account: {
      create: { before: withoutTokens },
      update: { before: withoutTokens },
    },
    session: {
      create: {
        after: async (session) => {
          await pool.query(
            'update "user" set "updatedAt" = now() where "id" = $1',
            [session.userId]
          );
        },
        before: (session) =>
          Promise.resolve({
            data: { ...session, ipAddress: null, userAgent: null },
          }),
      },
    },
  },
  secret: env.secret,
  socialProviders: {
    google: {
      clientId: env.googleClientId,
      clientSecret: env.googleClientSecret,
      // Always show the account chooser, so a shared computer cannot sign
      // the next person in as the last one.
      prompt: "select_account",
    },
  },
  trustedOrigins: env.trustedOrigins,
  // Anyone can delete their account from the sign-in page. Better Auth asks
  // for a session less than a day old, so the page asks to sign in again
  // first when it is older.
  user: { deleteUser: { enabled: true } },
});

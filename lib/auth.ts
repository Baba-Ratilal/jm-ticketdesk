import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { query } from "./db";
import { checkCredentials, getTwoFaMode, needsOtp, verifyOtp } from "./login";
import { clientKey } from "./ratelimit";

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/** User IDs that become admins when they sign in (so there is someone to set everyone else up). */
const bootstrapAdmins = () => list(process.env.INITIAL_ADMIN_IDS);

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "User ID",
      credentials: { loginId: { type: "text" }, password: { type: "password" }, otp: { type: "text" } },
      async authorize(creds, req) {
        const loginId = String(creds?.loginId ?? "").trim().toLowerCase();
        const password = String(creds?.password ?? "");
        const r = await checkCredentials(loginId, password, clientKey(req?.headers));
        if (!r.ok) {
          if (r.reason === "locked") throw new Error("LOCKED");
          if (r.reason === "limited") throw new Error("RATE_LIMITED");
          return null;
        }

        // second step: the code that was emailed (when two-step sign-in is on for this person)
        if (needsOtp(await getTwoFaMode(), r.u)) {
          const otp = String(creds?.otp ?? "").trim();
          if (!/^\d{6}$/.test(otp) || !(await verifyOtp(r.u.id, otp))) throw new Error("OTP_INVALID");
        }

        const boot = bootstrapAdmins().includes(loginId) ? 1 : 0;
        await query(
          `UPDATE dbo.users
              SET failed_attempts = 0, locked_until = NULL, last_login = SYSUTCDATETIME(),
                  role = CASE WHEN @boot = 1 THEN 'admin' ELSE role END
            WHERE id = @id`,
          { id: r.u.id, boot }
        );
        return { id: r.u.id, name: r.u.full_name ?? loginId };
      },
    }),
  ],
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 }, // sign in again after 8 hours
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    async jwt({ token, user }) {
      if (user) token.uid = user.id; // set once, at sign-in
      return token;
    },
    async session({ session, token }) {
      (session as any).uid = token.uid;
      return session;
    },
  },
};

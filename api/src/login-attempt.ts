import { config } from "./config.js";
import { transaction } from "./db.js";

export async function applyLoginAttempt(userId: string, passwordMatched: boolean) {
  return transaction(async (connection) => {
    const result = await connection.execute<{ failures: number; blocked: number }>(
      `SELECT failed_count AS "failures",
         CASE WHEN locked_until > SYSTIMESTAMP THEN 1 ELSE 0 END AS "blocked"
       FROM users WHERE id = :userId FOR UPDATE`,
      { userId },
    );
    const user = result.rows?.[0];
    if (!user || user.blocked === 1) return "blocked" as const;
    if (passwordMatched) {
      await connection.execute("UPDATE users SET failed_count = 0, locked_until = NULL WHERE id = :userId", { userId });
      return "success" as const;
    }
    const failures = user.failures + 1;
    const locked = failures >= config.lockout.maxFailures;
    await connection.execute(
      `UPDATE users SET failed_count = :failureCount,
         locked_until = CASE WHEN :lockAccount = 1 THEN SYSTIMESTAMP + NUMTODSINTERVAL(:minutes, 'MINUTE') END
       WHERE id = :userId`,
      { userId, failureCount: locked ? 0 : failures, lockAccount: locked ? 1 : 0, minutes: config.lockout.minutes },
    );
    return locked ? "lockout" as const : "failure" as const;
  });
}

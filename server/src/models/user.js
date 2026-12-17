/**
 * A registered account (docs/ARCHITECTURE.md §4). `passwordHash` is a
 * bcrypt digest (cost ≥ 10); it is never selected by default and never
 * leaves the service layer — login opts in explicitly, and every public
 * shape is built by hand so the hash cannot leak through a projection
 * mistake (AGENTS.md).
 *
 * `role` is the ONLY thing `requireAdmin` trusts (middleware/auth.js);
 * the client-side role check in the admin layout is cosmetic (§7).
 */
export const userModel = {
  name: 'users',
  indexes: [
    // Accounts are keyed by e-mail (ARCHITECTURE §4).
    { key: { email: 1 }, options: { unique: true } },
    // Phone is optional but must stay unique when present.
    { key: { phone: 1 } },
  ],
};

export const USER_ROLES = ['user', 'admin'];
/** bcrypt cost — never below 10 (AGENTS.md). */
export const BCRYPT_COST = 10;

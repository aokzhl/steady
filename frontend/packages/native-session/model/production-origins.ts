/**
 * The public addresses of Steady in production, which the apps a user installs go to. Railway made them in
 * its dashboard; an own domain replaces them here.
 */
export const productionOrigins = {
  sso: 'https://sso-production-e34d29db.up.railway.app',
  focus: 'https://focus-production-f0dfd510.up.railway.app',
  sync: 'https://powersync-production-1ba7b779.up.railway.app',
  /** Without an address the apps have no Assistant; #343 gives it one. */
  assistant: null,
} as const

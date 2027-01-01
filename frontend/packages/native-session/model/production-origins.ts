/**
 * The public addresses of Steady in production, which the apps a user installs go to. The ones Railway gave
 * the services before, *.up.railway.app, stay on for the copies installed until January 2027.
 */
export const productionOrigins = {
  sso: 'https://auth.steadyamal.com',
  focus: 'https://api.steadyamal.com',
  sync: 'https://sync.steadyamal.com',
  assistant: 'https://assistant.steadyamal.com',
} as const

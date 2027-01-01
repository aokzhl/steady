// The sign-in through Google and the ways to sign in. Apart from the session, which every screen needs the
// types of, as the exchange brings its client along.
export { createProviderApi, type ProviderApi } from './api/provider-api.ts'
export type {
  CodeAnswer,
  ProviderAnswer,
  ProviderFailure,
  ProviderProblem,
  ProviderPurpose,
  SignInMethods,
  StartedProvider,
} from './model/provider.ts'
export { createProviderSignIn, type ProviderPlatform } from './service/create-provider-sign-in.ts'

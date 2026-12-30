import { OAuth2Client } from 'google-auth-library';
import { env } from '../config/env';
import { AppError, UnauthorizedError } from '../utils/errors';

const client = new OAuth2Client();

export interface GoogleIdentity {
  googleId: string;
  email: string;
  name: string;
  /** Google runs this mailbox (Gmail or Workspace), so it proves who owns the address now. */
  ownsEmail: boolean;
}

/** Checks the ID token's signature, issuer, audience and expiry with Google's public keys. */
export async function verifyGoogleCredential(credential: string): Promise<GoogleIdentity> {
  if (!env.GOOGLE_CLIENT_ID) {
    throw new AppError('Google sign-in is not set up', 503, 'GOOGLE_DISABLED');
  }

  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: env.GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Failed to retrieve verification certificates')) {
      throw new AppError('Could not reach Google, please try again', 503, 'GOOGLE_UNAVAILABLE');
    }
    throw new UnauthorizedError('Google sign-in failed, please try again');
  }

  if (!payload?.sub || !payload.email || payload.email_verified !== true) {
    throw new UnauthorizedError('Your Google email is not verified');
  }

  const email = payload.email.toLowerCase();
  return {
    googleId: payload.sub,
    email,
    name: payload.name ?? '',
    ownsEmail: email.endsWith('@gmail.com') || Boolean(payload.hd),
  };
}

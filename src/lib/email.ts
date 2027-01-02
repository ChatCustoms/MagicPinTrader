/**
 * EMAIL UTILITY
 * =============
 * Handles sending emails using Resend service.
 * Used for password reset functionality.
 *
 * SETUP REQUIRED:
 * 1. Create a Resend account at https://resend.com
 * 2. Add RESEND_API_KEY to your .env file
 * 3. Verify your domain or use the test email address
 *
 * ENVIRONMENT VARIABLES:
 * - RESEND_API_KEY: Your Resend API key
 * - NEXT_PUBLIC_APP_URL: Your app's URL (e.g., https://www.magicpintrader.com)
 * - EMAIL_FROM: Sender, e.g. "Magic Pin Trader <no-reply@magicpintrader.com>".
 *   The domain must be verified in Resend. If unset, Resend's test sender is
 *   used, which only delivers to the Resend account owner.
 */

import { Resend } from 'resend';

// Get the app URL for links in emails
const getAppUrl = () => {
  return process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
};

/**
 * Sends a password reset email to the user.
 *
 * @param email - The recipient's email address
 * @param token - The password reset token
 * @returns Promise resolving to the send result
 */
export async function sendPasswordResetEmail(email: string, token: string) {
  const resetLink = `${getAppUrl()}/auth/reset-password?token=${token}`;

  // Through send(), like every other email, so the Preview guard applies
  return send(email, 'Reset Your Password - MagicPinTrader', `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Reset Your Password</title>
          </head>
          <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
              <h1 style="color: #ffd700; margin: 0; font-size: 28px;">MagicPinTrader</h1>
            </div>

            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
              <h2 style="color: #1a1a2e; margin-top: 0;">Password Reset Request</h2>

              <p>Hello,</p>

              <p>We received a request to reset your password for your MagicPinTrader account. Click the button below to set a new password:</p>

              <div style="text-align: center; margin: 30px 0;">
                <a href="${resetLink}" style="background-color: #1a1a2e; color: #ffd700; padding: 14px 30px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Reset Password</a>
              </div>

              <p style="color: #666; font-size: 14px;">This link will expire in <strong>1 hour</strong> for security reasons.</p>

              <p style="color: #666; font-size: 14px;">If you didn't request a password reset, you can safely ignore this email. Your password will remain unchanged.</p>

              <hr style="border: none; border-top: 1px solid #e0e0e0; margin: 30px 0;">

              <p style="color: #999; font-size: 12px; margin-bottom: 0;">
                If the button doesn't work, copy and paste this link into your browser:<br>
                <a href="${resetLink}" style="color: #1a1a2e; word-break: break-all;">${resetLink}</a>
              </p>
            </div>

            <div style="text-align: center; padding: 20px; color: #999; font-size: 12px;">
              <p>&copy; ${new Date().getFullYear()} MagicPinTrader. All rights reserved.</p>
            </div>
          </body>
        </html>
      `);
}

// Same look as the reset email, for the sign-up emails below. Every value
// passed in is our own text or a URL we built, never user input.
function layout(heading: string, paragraphs: string[], button?: { label: string; url: string }) {
  const p = (t: string) => `<p>${t}</p>`;
  return `<!DOCTYPE html>
<html>
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${heading}</title></head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
      <h1 style="color: #ffd700; margin: 0; font-size: 28px;">MagicPinTrader</h1>
    </div>
    <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
      <h2 style="color: #1a1a2e; margin-top: 0;">${heading}</h2>
      ${paragraphs.map(p).join('\n      ')}
      ${button ? `<div style="text-align: center; margin: 30px 0;">
        <a href="${button.url}" style="background-color: #1a1a2e; color: #ffd700; padding: 14px 30px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">${button.label}</a>
      </div>
      <hr style="border: none; border-top: 1px solid #e0e0e0; margin: 30px 0;">
      <p style="color: #999; font-size: 12px; margin-bottom: 0;">
        If the button doesn't work, copy and paste this link into your browser:<br>
        <a href="${button.url}" style="color: #1a1a2e; word-break: break-all;">${button.url}</a>
      </p>` : ''}
    </div>
    <div style="text-align: center; padding: 20px; color: #999; font-size: 12px;">
      <p>&copy; ${new Date().getFullYear()} MagicPinTrader. All rights reserved.</p>
    </div>
  </body>
</html>`;
}

// Vercel Preview deployments never send email, even if RESEND_API_KEY is set
// for Preview by mistake: their accounts are test data, and the links would
// point at the live site (NEXT_PUBLIC_APP_URL). Elsewhere a missing key
// means Resend refuses to start and the caller logs the failure.
const PREVIEW_NOTICE = 'Email is disabled in Vercel Preview deployments; nothing was sent';

export function isPreviewDeployment() {
  return process.env.VERCEL_ENV === 'preview';
}

// Whether this deployment can send email at all. Trade alerts check this
// first, so they don't use up their daily limits on emails that can't go out.
export function emailEnabled() {
  return !isPreviewDeployment() && !!process.env.RESEND_API_KEY;
}

// Every email goes through here, the only place a Resend client is made
async function send(to: string, subject: string, html: string) {
  if (isPreviewDeployment()) {
    console.info(PREVIEW_NOTICE); // no recipient, subject or key in the log
    return null;
  }
  const resend = new Resend(process.env.RESEND_API_KEY);
  const { data, error } = await resend.emails.send({
    from: process.env.EMAIL_FROM || 'MagicPinTrader <onboarding@resend.dev>',
    to,
    subject,
    html,
  });
  if (error) throw error; // the caller logs it
  return data;
}

// Sign-up: the link that confirms the address (valid 24 hours)
export async function sendVerificationEmail(email: string, token: string) {
  const url = `${getAppUrl()}/auth/verify-email?token=${token}`;
  return send(
    email,
    'Confirm your email - MagicPinTrader',
    layout(
      'Confirm your email',
      [
        'Hello,',
        'Thanks for signing up to MagicPinTrader. Click the button below to confirm your email address and finish creating your account.',
        '<span style="color: #666; font-size: 14px;">This link expires in <strong>24 hours</strong>. If you didn\'t sign up, you can ignore this email and no account will be created.</span>',
      ],
      { label: 'Confirm email', url }
    )
  );
}

// Sign-up with an address that already has an account: tell the owner,
// without telling whoever filled in the form
export async function sendAlreadyRegisteredEmail(email: string) {
  const app = getAppUrl();
  return send(
    email,
    'Sign-up attempt - MagicPinTrader',
    layout(
      'You already have an account',
      [
        'Hello,',
        'Someone just tried to sign up to MagicPinTrader with this email address, which already has an account.',
        `If it was you, <a href="${app}/auth/signin" style="color: #1a1a2e;">sign in</a>, or <a href="${app}/auth/forgot-password" style="color: #1a1a2e;">reset your password</a> if you've forgotten it.`,
        '<span style="color: #666; font-size: 14px;">If it wasn\'t you, you can ignore this email. Nothing about your account has changed.</span>',
      ]
    )
  );
}

// For anything a user typed (names, pin titles) that goes into an email
export function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// Trade alerts. `paragraphs` must already be escaped (escapeHtml) where they
// contain user text; `subject` is plain text (line breaks are removed).
export async function sendTradeEmail(
  email: string,
  subject: string,
  heading: string,
  paragraphs: string[],
  button: { label: string; url: string }
) {
  const settings = `${getAppUrl()}/profile`;
  return send(
    email,
    `${subject.replace(/[\r\n]+/g, ' ').slice(0, 150)} - MagicPinTrader`,
    layout(heading, [
      ...paragraphs,
      `<span style="color: #666; font-size: 13px;">You can turn these emails off any time under Trading in your <a href="${settings}" style="color: #1a1a2e;">profile</a>.</span>`,
    ], button)
  );
}

export const appUrl = getAppUrl;

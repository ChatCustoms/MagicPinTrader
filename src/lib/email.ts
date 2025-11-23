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
 * - NEXT_PUBLIC_APP_URL: Your app's URL (e.g., https://magicpintrader.com)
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
  // Initialize Resend client at runtime (not at module load time)
  // This prevents build errors when env variables aren't available during static analysis
  const resend = new Resend(process.env.RESEND_API_KEY);

  const resetLink = `${getAppUrl()}/auth/reset-password?token=${token}`;

  try {
    const { data, error } = await resend.emails.send({
      // Use Resend's test address until you verify your domain
      // Change this to your verified domain email (e.g., noreply@magicpintrader.com)
      from: 'MagicPinTrader <onboarding@resend.dev>',
      to: email,
      subject: 'Reset Your Password - MagicPinTrader',
      html: `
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
      `,
    });

    if (error) {
      console.error('[EMAIL] Failed to send password reset email:', error);
      throw error;
    }

    console.log('[EMAIL] Password reset email sent successfully:', data?.id);
    return data;
  } catch (error) {
    console.error('[EMAIL] Error sending password reset email:', error);
    throw error;
  }
}

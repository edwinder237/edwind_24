/**
 * Contact Form Email Template
 *
 * What somebody wrote in the contact form, for the team
 */

import { escapeHtml, mailtoLink } from '../safeHtml.js';
import { replyAddress } from '../validators.js';

/**
 * High priority subjects that get a badge
 */
const HIGH_PRIORITY_SUBJECTS = ['Product Demo', 'Enterprise Solutions', 'Partnership'];

/**
 * Generate contact form admin notification email
 *
 * @param {Object} formData
 * @param {string} formData.name - Contact name
 * @param {string} formData.email - Contact email
 * @param {string} formData.subject - Subject/topic
 * @param {string} formData.message - Message content
 * @param {string} [formData.company] - Company name (optional)
 * @returns {string} HTML email template
 */
export function generateContactAdminTemplate(formData) {
  const timestamp = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  });

  const isHighPriority = HIGH_PRIORITY_SUBJECTS.includes(formData.subject);

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <title>New Contact Form Submission</title>
        <style>
          body {
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            line-height: 1.6;
            color: #333;
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
            background-color: #f8f9fa;
          }
          .container {
            background: white;
            padding: 30px;
            border-radius: 8px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.1);
          }
          .header {
            background: linear-gradient(135deg, #02174C, #1976d2);
            color: white;
            padding: 20px;
            border-radius: 8px 8px 0 0;
            margin: -30px -30px 30px -30px;
          }
          .header h1 {
            margin: 0;
            font-size: 24px;
          }
          .field {
            margin-bottom: 20px;
            padding-bottom: 15px;
            border-bottom: 1px solid #eee;
          }
          .field:last-child {
            border-bottom: none;
          }
          .label {
            font-weight: bold;
            color: #02174C;
            margin-bottom: 5px;
            display: block;
          }
          .value {
            color: #666;
            word-wrap: break-word;
          }
          .message-content {
            background: #f8f9fa;
            padding: 15px;
            border-radius: 4px;
            border-left: 4px solid #1976d2;
            white-space: pre-wrap;
          }
          .footer {
            margin-top: 30px;
            padding-top: 20px;
            border-top: 1px solid #eee;
            font-size: 12px;
            color: #999;
            text-align: center;
          }
          .priority-badge {
            display: inline-block;
            background: #1976d2;
            color: white;
            padding: 4px 8px;
            border-radius: 12px;
            font-size: 11px;
            text-transform: uppercase;
            letter-spacing: 0.5px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>New Contact Form Submission</h1>
            <p style="margin: 10px 0 0 0; opacity: 0.9;">Received on ${timestamp}</p>
          </div>

          <div class="field">
            <span class="label">Subject:</span>
            <div class="value">
              ${escapeHtml(formData.subject)}
              ${isHighPriority ? '<span class="priority-badge">High Priority</span>' : ''}
            </div>
          </div>

          <div class="field">
            <span class="label">Full Name:</span>
            <div class="value">${escapeHtml(formData.name)}</div>
          </div>

          <div class="field">
            <span class="label">Email Address:</span>
            <div class="value">
              <a href="${escapeHtml(mailtoLink(formData.email))}" style="color: #1976d2; text-decoration: none;">
                ${escapeHtml(formData.email)}
              </a>
            </div>
          </div>

          ${formData.company ? `
          <div class="field">
            <span class="label">Company/Organization:</span>
            <div class="value">${escapeHtml(formData.company)}</div>
          </div>
          ` : ''}

          <div class="field">
            <span class="label">Message:</span>
            <div class="message-content">${escapeHtml(formData.message)}</div>
          </div>

          <div class="footer">
            <p>This email was sent from the EDBAHN contact form.</p>
            <p>
              ${replyAddress(formData.email) ? '<strong>Reply directly to this email</strong> to respond to' : 'Write to'} ${escapeHtml(formData.name)} at
              <a href="${escapeHtml(mailtoLink(formData.email))}" style="color: #1976d2;">${escapeHtml(formData.email)}</a>
            </p>
          </div>
        </div>
      </body>
    </html>
  `;
}

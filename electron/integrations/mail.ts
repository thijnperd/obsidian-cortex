import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import type { AppSettings, MailInboxState, MailMessageSummary } from '../../src/types/ipc';

export async function fetchMailInbox(settings: AppSettings): Promise<MailInboxState> {
  if (!settings.imapHost || !settings.imapUser || !settings.imapPass) {
    return {
      configured: false,
      unreadCount: 0,
      messages: [],
    };
  }

  const client = new ImapFlow({
    host: settings.imapHost,
    port: settings.imapPort || 993,
    secure: (settings.imapPort || 993) === 993,
    auth: {
      user: settings.imapUser,
      pass: settings.imapPass,
    },
    logger: false,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const status = await client.status('INBOX', { unseen: true, messages: true });
      const total = status.messages ?? 0;
      const unreadCount = status.unseen ?? 0;
      const messages: MailMessageSummary[] = [];

      if (total > 0) {
        const start = Math.max(1, total - 19);
        for await (const msg of client.fetch(`${start}:${total}`, {
          uid: true,
          envelope: true,
          flags: true,
          source: false,
        })) {
          const fromEntry = msg.envelope?.from?.[0];
          const from = fromEntry
            ? `${fromEntry.name || fromEntry.address || 'Unknown'}`
            : 'Unknown';
          messages.push({
            uid: msg.uid,
            subject: msg.envelope?.subject || '(No subject)',
            from,
            date: msg.envelope?.date ? msg.envelope.date.toISOString() : new Date().toISOString(),
            seen: msg.flags?.has('\\Seen') ?? false,
            snippet: `${from} · ${msg.envelope?.subject || ''}`,
          });
        }
      }

      messages.reverse();
      return {
        configured: true,
        unreadCount,
        messages,
      };
    } finally {
      lock.release();
    }
  } catch (err) {
    return {
      configured: true,
      unreadCount: 0,
      messages: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      await client.logout();
    } catch {
      // Ignore logout failure
    }
  }
}

export async function sendMailMessage(
  settings: AppSettings,
  to: string,
  subject: string,
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!settings.smtpHost || !settings.imapUser || !settings.imapPass) {
    return { ok: false, error: 'SMTP settings are not configured.' };
  }
  try {
    const transporter = nodemailer.createTransport({
      host: settings.smtpHost,
      port: settings.smtpPort || 587,
      secure: (settings.smtpPort || 587) === 465,
      auth: {
        user: settings.imapUser,
        pass: settings.imapPass,
      },
    });
    await transporter.sendMail({
      from: settings.imapUser,
      to,
      subject,
      text,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

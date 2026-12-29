import type { Brand } from './company.ts';

const accent = '#245b45';
const wrapping = 'overflow-wrap:anywhere;word-break:break-word;';
const paragraph = 'margin:0 0 18px;';

function escapeText(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function action(label: string, url: string, primary = true) {
  const colors = primary ? 'background:#245b45;color:#ffffff;' : 'background:#edf3ee;color:#245b45;text-decoration:underline;';
  return '<a href="' + escapeText(url).replace(/"/g, '&quot;') + '" style="display:inline-block;box-sizing:border-box;max-width:100%;' +
    'padding:12px 16px;border-radius:7px;font-weight:700;line-height:20px;' + wrapping + colors +
    (primary ? 'text-decoration:none;' : '') + '">' + escapeText(label) + '</a>';
}

/** The company's own name and logo stand on top. Without pictures the name is still there. */
function layout(company: Brand, preview: string, title: string, content: string) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + escapeText(title) + '</title>' +
    '<style>a:focus{outline:3px solid #567850;outline-offset:3px}</style></head>' +
    '<body style="margin:0;background:#f6f7f2;color:#22372f;font:16px/1.5 Arial,Helvetica,sans-serif;">' +
    '<div aria-hidden="true" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">' + escapeText(preview) + '</div>' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;">' +
    '<tr><td align="center" style="padding:20px 12px;">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:560px;table-layout:fixed;background:#ffffff;border:1px solid #e4e8df;border-radius:12px;">' +
    '<tr><td align="left" style="padding:24px 24px 20px;font:16px/1.5 Arial,Helvetica,sans-serif;color:#22372f;' + wrapping + '">' +
    '<p style="margin:0 0 18px;color:' + accent + ';font-size:19px;font-weight:700;">' +
    (company.logo ? '<img src="' + escapeText(company.logo).replace(/"/g, '&quot;') + '" alt="" height="32" style="height:32px;width:auto;max-width:120px;margin-right:10px;vertical-align:middle;border:0;">' : '') +
    '<span style="vertical-align:middle;">' + escapeText(company.name) + '</span></p>' +
    '<h1 style="margin:0 0 18px;font-size:25px;line-height:1.25;' + wrapping + '">' + escapeText(title) + '</h1>' +
    content +
    '<p style="margin:22px 0 0;padding-top:16px;border-top:1px solid #e4e8df;color:#4e6359;font-size:14px;">' + escapeText(company.name) + ' help desk</p>' +
    '</td></tr></table></td></tr></table></body></html>';
}

export function passwordResetMail(company: Brand, workspace: string, resetUrl: string) {
  const subject = company.name + ': Reset your password';
  const explanation = 'A password reset was requested for your account in the help desk of ' + company.name + ' (workspace ' + workspace +
    '). This link expires in 30 minutes and can be used once.';
  const footer = 'If you did not request this, ignore this email.';
  return {
    subject,
    text: explanation + '\n\n' + resetUrl + '\n\n' + footer,
    html: layout(company, 'Use this one-time link within 30 minutes.', 'Reset your password',
      '<p style="' + paragraph + '">' + escapeText(explanation) + '</p>' +
      '<p style="' + paragraph + '">' + action('Reset password', resetUrl) + '</p>' +
      '<p style="' + paragraph + '">' + footer + '</p>'),
  };
}

/** For somebody new. The workspace is named because the next sign-in asks for it. */
export function invitationMail(company: Brand, inviter: string, workspace: string, url: string, days: number) {
  const line = inviter + ' invited you to the help desk of ' + company.name + '. Choose a password to join.';
  const later = 'Next time, sign in with this email address and the workspace ' + workspace + '.';
  const footer = 'The button works once, within ' + days + ' days. If you did not expect this, ignore this email.';
  return {
    subject: company.name + ': You are invited to the help desk',
    text: [line, 'Choose a password: ' + url, later, footer].join('\n\n'),
    html: layout(company, line, 'You are invited', '<p style="' + paragraph + wrapping + '">' + escapeText(line) + '</p>' +
      '<p style="' + paragraph + '">' + action('Choose a password', url) + '</p>' +
      '<p style="' + paragraph + wrapping + '">' + escapeText(later) + '</p><p style="' + paragraph + '">' + footer + '</p>'),
  };
}

/** `signedUp` people can open the ticket. Everybody else gets the answer without links that would only ask them to sign in. */
export function ticketReplyMail(company: Brand, subject: string, reply: string, conversation: string, files: { name: string; url: string }[], signedUp = true, answerable = false) {
  const shown = signedUp ? files : [], names = files.map(file => file.name).join(', ');
  const context = 'Files and conversation (sign in required)';
  const notes = [
    ...(!signedUp && files.length ? ['This answer has ' + (files.length === 1 ? 'a file' : 'files') + ' that cannot be sent by email: ' + names + '.' + (answerable ? ' Reply to this email to ask for it.' : '')] : []),
    ...(answerable && !signedUp ? ['To answer, reply to this email.'] : [])];
  const htmlFiles = shown.map(file =>
    '<li style="margin:0 0 8px;">' + action('Open ' + file.name, file.url, false) + '</li>').join('');
  return {
    subject: company.name + ': ' + subject,
    text: [reply, ...(signedUp ? [[context + ': ' + conversation, ...shown.map(file => file.name + ': ' + file.url)].join('\n')] : []), ...notes].join('\n\n'),
    html: layout(company, company.name + ' answered your request.', subject,
      '<p style="' + paragraph + 'white-space:pre-wrap;' + wrapping + '">' +
      escapeText(reply).replace(/\r\n|\r|\n/g, '<br>') + '</p>' +
      (signedUp ? '<p style="' + paragraph + '">' + context + '</p>' +
        '<p style="' + paragraph + '">' + action('Open conversation', conversation) + '</p>' : '') +
      (htmlFiles ? '<ul style="padding-left:22px;margin:0 0 18px;">' + htmlFiles + '</ul>' : '') +
      notes.map(note => '<p style="' + paragraph + wrapping + 'font-size:14px;color:#4e6359;">' + escapeText(note) + '</p>').join('')),
  };
}

/** Goes to people outside the business, so it names no subject, person or text of the ticket. */
export function requestReceivedMail(company: Brand, number: string, answerable: boolean) {
  const subject = company.name + ': We got your request (#' + number + ')';
  const lines = ['Thank you for writing to ' + company.name + '. Your request has the number #' + number + '. A person will read it and answer by email.',
    ...(answerable ? ['To add something, reply to this email.'] : []),
    'Files do not reach us by email yet. If you sent one, please tell us what it shows.'];
  return {
    subject,
    text: lines.join('\n\n'),
    html: layout(company, 'A person will read it and answer by email.', 'We got your request', lines.map(line => '<p style="' + paragraph + wrapping + '">' + escapeText(line) + '</p>').join('')),
  };
}

/** So many new tickets of one sender are announced one by one in 24 hours. Then one summary follows. */
export const singleNews = 3;
type StaffNotice = 'new' | 'assigned' | 'answered' | 'check';
/** News for staff. It names the ticket and links to it; the conversation stays behind the sign-in. */
export function staffNoticeMail(company: Brand, kind: StaffNotice, about: { number: string | null; subject: string | null; requester: string | null; tickets: number }, url: string, settings: string) {
  const ticket = '#' + about.number + ': ' + about.subject;
  const [title, line, button] = kind === 'check' ? ['An email waits for your check', 'An email could not be turned into a ticket on its own.', 'Open email triage']
    : kind === 'assigned' && about.tickets > 1 ? [about.tickets + ' tickets were assigned to you', 'They are in your list now.', 'Open my tickets']
      : kind === 'assigned' ? ['Assigned to you: ' + ticket, 'The customer is ' + about.requester + '.', 'Open ticket']
        : kind === 'new' && !about.number ? ['Many new tickets from ' + about.requester, about.requester + ' sent more than ' + singleNews + ' requests today. To keep your inbox quiet, you get no email for each further one.', 'Open tickets']
        : kind === 'answered' ? ['Customer answered: ' + ticket, 'There is a new message from the customer.', 'Open ticket']
          : ['New ticket ' + ticket, 'It is from ' + about.requester + '.', 'Open ticket'];
  const footer = (kind === 'check' || !about.number ? '' : 'Answer in the ticket, not to this email. ') + 'You can switch these emails off in your profile';
  return {
    subject: title,
    text: line + '\n\n' + button + ': ' + url + '\n\n' + footer + ': ' + settings,
    html: layout(company, line, title, '<p style="' + paragraph + wrapping + '">' + escapeText(line) + '</p>' +
      '<p style="' + paragraph + '">' + action(button, url) + '</p>' +
      '<p style="' + paragraph + 'font-size:14px;color:#4e6359;">' + footer + ': <a style="color:' + accent + ';" href="' + escapeText(settings).replace(/"/g, '&quot;') + '">Email settings</a></p>'),
  };
}

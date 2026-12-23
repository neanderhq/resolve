const brand = '#245b45';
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

function layout(preview: string, title: string, content: string) {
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
    '<p style="margin:0 0 18px;color:' + brand + ';font-size:19px;font-weight:700;">Neander Customer Help Desk</p>' +
    '<h1 style="margin:0 0 18px;font-size:25px;line-height:1.25;' + wrapping + '">' + escapeText(title) + '</h1>' +
    content +
    '<p style="margin:22px 0 0;padding-top:16px;border-top:1px solid #e4e8df;color:#4e6359;font-size:14px;">Neander Customer Help Desk support workspace</p>' +
    '</td></tr></table></td></tr></table></body></html>';
}

export function passwordResetMail(workspace: string, resetUrl: string) {
  const subject = 'Reset your Neander Customer Help Desk password';
  const explanation = 'A password reset was requested for your Neander Customer Help Desk account in ' + workspace +
    '. This link expires in 30 minutes and can be used once.';
  const footer = 'If you did not request this, ignore this email.';
  return {
    subject,
    text: explanation + '\n\n' + resetUrl + '\n\n' + footer,
    html: layout('Use this one-time link within 30 minutes.', subject,
      '<p style="' + paragraph + '">' + escapeText(explanation) + '</p>' +
      '<p style="' + paragraph + '">' + action('Reset password', resetUrl) + '</p>' +
      '<p style="' + paragraph + '">' + footer + '</p>'),
  };
}

export function ticketReplyMail(subject: string, reply: string, conversation: string, files: { name: string; url: string }[]) {
  const context = 'Files and conversation (sign in required)';
  const plainFiles = files.map(file => file.name + ': ' + file.url);
  const htmlFiles = files.map(file =>
    '<li style="margin:0 0 8px;">' + action('Open ' + file.name, file.url, false) + '</li>').join('');
  return {
    subject: 'Neander Customer Help Desk: ' + subject,
    text: reply + '\n\n' + context + ': ' + conversation + (plainFiles.length ? '\n' + plainFiles.join('\n') : ''),
    html: layout('A staff member replied to your ticket in Neander Customer Help Desk.', subject,
      '<p style="' + paragraph + 'white-space:pre-wrap;' + wrapping + '">' +
      escapeText(reply).replace(/\r\n|\r|\n/g, '<br>') + '</p>' +
      '<p style="' + paragraph + '">' + context + '</p>' +
      '<p style="' + paragraph + '">' + action('Open conversation', conversation) + '</p>' +
      (htmlFiles ? '<ul style="padding-left:22px;margin:0;">' + htmlFiles + '</ul>' : '')),
  };
}

'use strict';

/**
 * The sign-in code e-mail (M-02b), in Arabic or English. Plain text for every client, plus a simple HTML
 * version with the code large and easy to copy. Inline styles only — e-mail clients drop <style> blocks.
 */
function otpEmail({ code, minutes, language }) {
  const ar = language === 'ar';
  const t = ar
    ? {
      subject: 'رمز تسجيل الدخول إلى TX EVENTS',
      heading: 'رمز تسجيل الدخول',
      intro: 'استخدم هذا الرمز لتسجيل الدخول إلى TX EVENTS:',
      expiry: `ينتهي الرمز خلال ${minutes} دقائق.`,
      ignore: 'إذا لم تطلب هذا الرمز، يمكنك تجاهل هذه الرسالة.',
      text: `رمز التحقق الخاص بك هو ${code}. ينتهي خلال ${minutes} دقائق.\nإذا لم تطلب هذا الرمز، يمكنك تجاهل هذه الرسالة.`,
    }
    : {
      subject: 'Your TX EVENTS sign-in code',
      heading: 'Your sign-in code',
      intro: 'Use this code to sign in to TX EVENTS:',
      expiry: `The code expires in ${minutes} minutes.`,
      ignore: 'If you did not ask for this code, you can ignore this e-mail.',
      text: `Your verification code is ${code}. It expires in ${minutes} minutes.\nIf you did not ask for this code, you can ignore this e-mail.`,
    };
  const dir = ar ? 'rtl' : 'ltr';
  const align = ar ? 'right' : 'left';

  const html = `<!DOCTYPE html>
<html lang="${ar ? 'ar' : 'en'}" dir="${dir}">
<body style="margin:0;padding:0;background:#f4f4f5;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px;font-family:Arial,Helvetica,sans-serif;color:#18181b;text-align:${align};" dir="${dir}">
        <tr><td style="font-size:14px;font-weight:bold;letter-spacing:1px;color:#71717a;padding-bottom:16px;">TX EVENTS</td></tr>
        <tr><td style="font-size:22px;font-weight:bold;padding-bottom:12px;">${t.heading}</td></tr>
        <tr><td style="font-size:15px;line-height:1.6;padding-bottom:20px;">${t.intro}</td></tr>
        <tr><td align="center" style="padding-bottom:20px;">
          <div dir="ltr" style="display:inline-block;font-size:32px;font-weight:bold;letter-spacing:8px;font-family:'Courier New',monospace;background:#f4f4f5;border-radius:8px;padding:14px 24px;">${code}</div>
        </td></tr>
        <tr><td style="font-size:14px;line-height:1.6;color:#3f3f46;padding-bottom:8px;">${t.expiry}</td></tr>
        <tr><td style="font-size:13px;line-height:1.6;color:#71717a;">${t.ignore}</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject: t.subject, text: t.text, html };
}

module.exports = { otpEmail };

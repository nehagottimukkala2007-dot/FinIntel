import html, logging, os, smtplib, ssl
from email.message import EmailMessage

def send_mail(to, subject, body):
    """True only if the SMTP server accepted the message. Bodies and tokens are never logged."""
    try:
        sender = os.getenv("SMTP_FROM_EMAIL") or os.environ["SMTP_FROM"]
        msg = EmailMessage()
        msg["From"] = f'{os.getenv("SMTP_FROM_NAME", "FinIntel")} <{sender}>'
        msg["To"], msg["Subject"] = to, subject
        msg.set_content(body)
        msg.add_alternative(
            '<div style="background:#F1F5F9;padding:24px;font-family:Arial,sans-serif">'
            '<div style="max-width:560px;margin:auto;background:#fff;border:1px solid #E2E8F0">'
            '<h2 style="margin:0;padding:16px 24px;background:#102A43;color:#fff">FinIntel</h2>'
            f'<p style="padding:8px 24px;color:#102A43;white-space:pre-wrap;word-break:break-all">{html.escape(body)}</p></div></div>',
            subtype="html")
        port, tls = int(os.getenv("SMTP_PORT", "587")), ssl.create_default_context()
        implicit = port == 465  # 465 is TLS from the first byte; other ports upgrade with STARTTLS
        with (smtplib.SMTP_SSL(os.environ["SMTP_HOST"], port, timeout=10, context=tls) if implicit
              else smtplib.SMTP(os.environ["SMTP_HOST"], port, timeout=10)) as s:
            if not implicit:
                s.starttls(context=tls)
            s.login(os.getenv("SMTP_USERNAME") or os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
            s.send_message(msg)
        return True
    except Exception as e:
        logging.getLogger("uvicorn.error").warning("Email not sent: %s", type(e).__name__)
        return False

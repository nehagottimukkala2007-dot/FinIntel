"""Run from the backend folder: python check_email.py
Sends one test email to your own SMTP address and names the step that fails. Never prints the password."""
import os, smtplib, ssl
from email.message import EmailMessage
from dotenv import load_dotenv

load_dotenv()
get = os.getenv
host, port = get("SMTP_HOST"), int(get("SMTP_PORT") or 587)
user = get("SMTP_USERNAME") or get("SMTP_USER")
password = get("SMTP_PASSWORD")
sender = get("SMTP_FROM_EMAIL") or get("SMTP_FROM")

missing = [n for n, v in [("SMTP_HOST", host), ("SMTP_USERNAME", user),
                          ("SMTP_PASSWORD", password), ("SMTP_FROM_EMAIL", sender)] if not v]
if missing:
    raise SystemExit("FAILED: missing in backend/.env: " + ", ".join(missing))

print(f"Host {host}:{port}, user {user}, password length {len(password)}")
step = "connect"
try:
    tls = ssl.create_default_context()
    server = (smtplib.SMTP_SSL(host, port, timeout=15, context=tls) if port == 465
              else smtplib.SMTP(host, port, timeout=15))
    with server as s:
        if port != 465:
            step = "secure the connection (STARTTLS)"
            s.starttls(context=tls)
        step = "log in"
        s.login(user, password)
        step = "send"
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = sender, user, "FinIntel test email"
        msg.set_content("SMTP is working.")
        s.send_message(msg)
    print(f"OK: the mail server accepted the message. Check the inbox of {user}.")
except Exception as e:
    print(f"FAILED at step '{step}': {type(e).__name__}: {e}")

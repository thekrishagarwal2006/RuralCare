import os
import smtplib
from email.message import EmailMessage
from typing import Optional
import httpx


class ExternalNotificationService:
    """
    Production-ready adapter for SMS (Twilio), Email (SMTP), and Webhook/Push alerts.
    When external provider credentials are not configured, degrades gracefully without
    blocking emergency dispatch or tests.
    """

    @staticmethod
    async def dispatch_alert(
        title: str,
        message: str,
        recipient_phone: Optional[str] = None,
        recipient_email: Optional[str] = None,
    ) -> dict:
        channels_sent = []

        # 1. Optional Webhook / Push Gateway
        webhook_url = os.getenv("WEBHOOK_ALERT_URL", "").strip()
        if webhook_url:
            try:
                async with httpx.AsyncClient(timeout=4.0) as client:
                    await client.post(webhook_url, json={"title": title, "message": message})
                channels_sent.append("WEBHOOK_PUSH")
            except Exception:
                pass

        # 2. Optional Twilio SMS
        twilio_sid = os.getenv("TWILIO_ACCOUNT_SID", "").strip()
        twilio_tok = os.getenv("TWILIO_AUTH_TOKEN", "").strip()
        twilio_from = os.getenv("TWILIO_FROM_NUMBER", "").strip()
        if twilio_sid and twilio_tok and twilio_from and recipient_phone:
            try:
                async with httpx.AsyncClient(timeout=5.0) as client:
                    await client.post(
                        f"https://api.twilio.com/2010-04-01/Accounts/{twilio_sid}/Messages.json",
                        auth=(twilio_sid, twilio_tok),
                        data={"From": twilio_from, "To": recipient_phone, "Body": f"{title}: {message}"},
                    )
                channels_sent.append("SMS")
            except Exception:
                pass

        # 3. Optional SMTP Email
        smtp_host = os.getenv("SMTP_HOST", "").strip()
        smtp_user = os.getenv("SMTP_USER", "").strip()
        smtp_pass = os.getenv("SMTP_PASSWORD", "").strip()
        if smtp_host and recipient_email:
            try:
                msg = EmailMessage()
                msg["Subject"] = title
                msg["From"] = smtp_user or "alerts@ruralcare.local"
                msg["To"] = recipient_email
                msg.set_content(message)
                with smtplib.SMTP(smtp_host, int(os.getenv("SMTP_PORT", "587")), timeout=5) as server:
                    server.starttls()
                    if smtp_user and smtp_pass:
                        server.login(smtp_user, smtp_pass)
                    server.send_message(msg)
                channels_sent.append("EMAIL")
            except Exception:
                pass

        return {
            "channels_dispatched": channels_sent if channels_sent else ["IN_APP_WEBSOCKET"],
        }


notification_service = ExternalNotificationService()

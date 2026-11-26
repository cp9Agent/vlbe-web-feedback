"""Thin clients for email (Emergent managed), PayPal, Razorpay/RazorpayX and Twilio. Each is a no-op/'not ready' until its keys are set."""
import base64
import hashlib
import hmac
import logging
import os
from typing import Optional

import httpx
from starlette.concurrency import run_in_threadpool

logger = logging.getLogger("integrations")


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


# ---------------- Emergent managed email (Resend) ----------------
import ipaddress
import re
from html.parser import HTMLParser
from urllib.parse import urlparse

EMAIL_BASE_URL = "https://integrations.emergentagent.com"


def email_ready() -> bool:
    return bool(env("EMERGENT_EMAIL_KEY") and env("EMAIL_FROM_NAME"))


_SHORTENERS = ("bit.ly", "tinyurl.com", "t.co", "is.gd", "cutt.ly", "goo.gl", "rebrand.ly")
_CRED_ASK = ("reply with your password", "reply with the code", "send your password", "cvv",
             "send us your password", "enter your password below", "confirm your card number",
             "your full card number", "seed phrase", "recovery phrase", "verify your card",
             "social security number", "confirm your bank details")
_HOSTISH = re.compile(r"\b(?:https?://)?((?:[a-z0-9-]+\.)+[a-z]{2,})", re.I)


def _host_ok(host: str) -> bool:
    if not host or "xn--" in host:
        return False
    try:
        ipaddress.ip_address(host)
        return False
    except ValueError:
        pass
    return not any(host == s or host.endswith("." + s) for s in _SHORTENERS)


def _same_site(shown: str, real: str) -> bool:
    return shown == real or real.endswith("." + shown) or shown.endswith("." + real)


class _EmailScan(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags, self.urls, self.anchors = set(), [], []
        self._href, self._text = None, []

    def handle_starttag(self, tag, attrs):
        self.tags.add(tag.lower())
        self.urls += [v for k, v in attrs if k.lower() in ("href", "src") and v]
        if tag.lower() == "a":
            self._href = dict((k.lower(), v) for k, v in attrs).get("href")
            self._text = []

    def handle_data(self, data):
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag):
        if tag.lower() == "a" and self._href is not None:
            self.anchors.append((self._href, "".join(self._text)))
            self._href, self._text = None, []


def _assert_safe_email(subject: str, html: str) -> None:
    scan = _EmailScan()
    scan.feed(html)
    if scan.tags & {"form", "input", "textarea", "select"}:
        raise ValueError("No forms or input fields in email (G2)")
    body = f"{subject}\n{html}".lower()
    for p in _CRED_ASK:
        if p in body:
            raise ValueError(f"Email asks the recipient for credentials: {p!r} (G2)")
    for url in scan.urls:
        low = url.strip().lower()
        if low.startswith(("mailto:", "tel:", "cid:", "#")):
            continue
        if not low.startswith("https://"):
            raise ValueError(f"Email links/assets must be absolute https: {url!r} (G3)")
        host = urlparse(low).hostname or ""
        if not _host_ok(host) or urlparse(low).username is not None:
            raise ValueError(f"Shortened, numeric-host or credential-bearing URL: {url!r} (G3)")
    for href, text in scan.anchors:
        real = urlparse(href.strip().lower()).hostname or ""
        if not real:
            continue
        for m in _HOSTISH.finditer(text):
            if not _same_site(m.group(1).lower(), real):
                raise ValueError(f"Anchor text {m.group(1)!r} != real link host {real!r} (G3)")


async def send_email(to: str, subject: str, html: str) -> bool:
    """Recipients always come from server-side records and bodies from server-side templates."""
    if not email_ready() or not to:
        return False
    try:
        _assert_safe_email(subject, html)
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(f"{EMAIL_BASE_URL}/api/v1/email/send", headers={"X-Email-Key": env("EMERGENT_EMAIL_KEY")},
                                     json={"to": [to], "subject": subject, "html": html, "from_name": env("EMAIL_FROM_NAME")})
        if resp.status_code >= 400:
            try:
                code = resp.json().get("code", "")
            except ValueError:
                code = ""
            logger.warning("email send refused %s %s", resp.status_code, code)
            return False
        return True
    except Exception as e:
        logger.warning("email send failed: %s", type(e).__name__)
        return False


def email_shell(title: str, body_html: str) -> str:
    return (f"<div style='font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;border:3px solid #000'>"
            f"<h1 style='font-family:Impact,sans-serif;margin:0 0 8px'>VYBΞ</h1><h2 style='margin:0 0 16px'>{title}</h2>{body_html}"
            f"<p style='color:#777;font-size:12px;margin-top:24px'>You're getting this because you have a VYBΞ account.</p></div>")


# ---------------- PayPal (Orders v2 + Payouts) ----------------
def paypal_ready() -> bool:
    return bool(env("PAYPAL_CLIENT_ID") and env("PAYPAL_SECRET"))


def _pp_base() -> str:
    return "https://api-m.paypal.com" if env("PAYPAL_MODE") == "live" else "https://api-m.sandbox.paypal.com"


async def _pp_token(cl: httpx.AsyncClient) -> str:
    r = await cl.post(f"{_pp_base()}/v1/oauth2/token", data={"grant_type": "client_credentials"}, auth=(env("PAYPAL_CLIENT_ID"), env("PAYPAL_SECRET")))
    r.raise_for_status()
    return r.json()["access_token"]


async def paypal_create_order(order_id: str, usd: float, desc: str, return_url: str, cancel_url: str) -> tuple[str, str]:
    async with httpx.AsyncClient(timeout=20) as cl:
        tok = await _pp_token(cl)
        r = await cl.post(f"{_pp_base()}/v2/checkout/orders", headers={"Authorization": f"Bearer {tok}", "PayPal-Request-Id": order_id},
                          json={"intent": "CAPTURE",
                                "purchase_units": [{"reference_id": order_id, "custom_id": order_id, "description": desc,
                                                    "amount": {"currency_code": "USD", "value": f"{usd:.2f}"}}],
                                "application_context": {"brand_name": "VYBΞ", "user_action": "PAY_NOW", "shipping_preference": "NO_SHIPPING",
                                                        "return_url": return_url, "cancel_url": cancel_url}})
        r.raise_for_status()
        d = r.json()
        link = next(lk["href"] for lk in d["links"] if lk["rel"] in ("approve", "payer-action"))
        return d["id"], link


async def paypal_capture(pp_id: str, order_id: str) -> Optional[str]:
    """Returns the captured USD amount string when the order is paid, None if not approved yet."""
    async with httpx.AsyncClient(timeout=20) as cl:
        tok = await _pp_token(cl)
        h = {"Authorization": f"Bearer {tok}"}
        r = await cl.get(f"{_pp_base()}/v2/checkout/orders/{pp_id}", headers=h)
        r.raise_for_status()
        d = r.json()
        if d["status"] == "APPROVED":
            r = await cl.post(f"{_pp_base()}/v2/checkout/orders/{pp_id}/capture", headers={**h, "PayPal-Request-Id": f"cap-{order_id}", "Content-Type": "application/json"})
            r.raise_for_status()
            d = r.json()
        if d["status"] != "COMPLETED":
            return None
        cap = d["purchase_units"][0]["payments"]["captures"][0]
        return cap["amount"]["value"] if cap["status"] == "COMPLETED" and cap["amount"]["currency_code"] == "USD" else None


async def paypal_payout(pay_id: str, email: str, usd: float) -> str:
    async with httpx.AsyncClient(timeout=20) as cl:
        tok = await _pp_token(cl)
        r = await cl.post(f"{_pp_base()}/v1/payments/payouts", headers={"Authorization": f"Bearer {tok}"},
                          json={"sender_batch_header": {"sender_batch_id": pay_id, "email_subject": "Your VYBΞ cash-out"},
                                "items": [{"recipient_type": "EMAIL", "receiver": email, "sender_item_id": pay_id,
                                           "amount": {"value": f"{usd:.2f}", "currency": "USD"}, "note": "VYBΞ streamer cash-out"}]})
        r.raise_for_status()
        return r.json()["batch_header"]["payout_batch_id"]


# ---------------- Razorpay (Payment Links) + RazorpayX payouts ----------------
def razorpay_ready() -> bool:
    return bool(env("RAZORPAY_KEY_ID") and env("RAZORPAY_KEY_SECRET"))


def razorpayx_ready() -> bool:
    return bool(env("RAZORPAYX_KEY_ID") and env("RAZORPAYX_KEY_SECRET") and env("RAZORPAYX_ACCOUNT_NUMBER"))


def inr_paise(usd: float) -> int:
    rate = float(env("INR_PER_USD") or 84)
    return int(round(usd * rate)) * 100  # whole rupees


async def razorpay_create_link(order_id: str, paise: int, desc: str, callback_url: str, email: Optional[str]) -> tuple[str, str]:
    import razorpay
    cl = razorpay.Client(auth=(env("RAZORPAY_KEY_ID"), env("RAZORPAY_KEY_SECRET")))
    link = await run_in_threadpool(lambda: cl.payment_link.create({
        "amount": paise, "currency": "INR", "reference_id": order_id, "description": desc,
        "customer": {"email": email} if email else {}, "notify": {"sms": False, "email": False}, "reminder_enable": False,
        "notes": {"order_id": order_id}, "callback_url": callback_url, "callback_method": "get"}))
    return link["id"], link["short_url"]


async def razorpay_link_paid(link_id: str) -> Optional[int]:
    """Paise actually paid when the link is fully paid, else None."""
    import razorpay
    cl = razorpay.Client(auth=(env("RAZORPAY_KEY_ID"), env("RAZORPAY_KEY_SECRET")))
    link = await run_in_threadpool(lambda: cl.payment_link.fetch(link_id))
    return link.get("amount_paid") if link.get("status") == "paid" else None


def razorpay_webhook_ok(raw: bytes, signature: str) -> bool:
    secret = env("RAZORPAY_WEBHOOK_SECRET")
    if not secret or not signature:
        return False
    return hmac.compare_digest(hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest(), signature)


async def razorpayx_upi_payout(pay_id: str, name: str, vpa: str, paise: int) -> str:
    auth = (env("RAZORPAYX_KEY_ID"), env("RAZORPAYX_KEY_SECRET"))
    async with httpx.AsyncClient(timeout=20, auth=auth) as cl:
        c = await cl.post("https://api.razorpay.com/v1/contacts", json={"name": name[:50] or "VYBΞ streamer", "type": "vendor", "reference_id": pay_id})
        c.raise_for_status()
        fa = await cl.post("https://api.razorpay.com/v1/fund_accounts", json={"contact_id": c.json()["id"], "account_type": "vpa", "vpa": {"address": vpa}})
        fa.raise_for_status()
        p = await cl.post("https://api.razorpay.com/v1/payouts", headers={"X-Payout-Idempotency": pay_id},
                          json={"account_number": env("RAZORPAYX_ACCOUNT_NUMBER"), "fund_account_id": fa.json()["id"], "amount": paise, "currency": "INR",
                                "mode": "UPI", "purpose": "payout", "queue_if_low_balance": True, "reference_id": pay_id, "narration": "VYBΞ cash-out"})
        p.raise_for_status()
        return p.json()["id"]


# ---------------- Twilio Verify + SMS ----------------
def twilio_ready() -> bool:
    return bool(env("TWILIO_ACCOUNT_SID") and env("TWILIO_AUTH_TOKEN") and env("TWILIO_VERIFY_SERVICE"))


def sms_ready() -> bool:
    return bool(env("TWILIO_ACCOUNT_SID") and env("TWILIO_AUTH_TOKEN") and env("TWILIO_FROM_NUMBER"))


def _tw():
    from twilio.rest import Client
    return Client(env("TWILIO_ACCOUNT_SID"), env("TWILIO_AUTH_TOKEN"))


async def twilio_send_code(phone: str) -> str:
    return await run_in_threadpool(lambda: _tw().verify.v2.services(env("TWILIO_VERIFY_SERVICE")).verifications.create(to=phone, channel="sms").status)


async def twilio_check_code(phone: str, code: str) -> bool:
    st = await run_in_threadpool(lambda: _tw().verify.v2.services(env("TWILIO_VERIFY_SERVICE")).verification_checks.create(to=phone, code=code).status)
    return st == "approved"


async def send_sms(phone: str, body: str) -> bool:
    if not sms_ready():
        return False
    try:
        await run_in_threadpool(lambda: _tw().messages.create(to=phone, from_=env("TWILIO_FROM_NUMBER"), body=body[:300]))
        return True
    except Exception as e:
        logger.warning("sms failed: %s", e)
        return False


def code_hash(code: str) -> str:
    return base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()

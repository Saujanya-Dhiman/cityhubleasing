
const crypto = require("crypto");
const AUTHORIZED_ADMIN_EMAIL = "cityhub.leasing@gmail.com";

exports.handler = async (event) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    const cookie = event.headers.cookie || "";
    const match = cookie.match(/(?:^|;\s*)cityhub_session=([^;]+)/);

    if (!match) throw new Error("Session missing");

    const parts = match[1].split(".");
    if (parts.length !== 2) throw new Error("Invalid session format");
    const [payload, signature] = parts;
    const secret = process.env.SESSION_SECRET;

    if (!payload || !signature || !secret || secret.length < 32) {
      throw new Error("Invalid session");
    }

    const expected = crypto
      .createHmac("sha256", secret)
      .update(payload)
      .digest();

    const actual = Buffer.from(signature, "base64url");

    if (
      actual.length !== expected.length ||
      !crypto.timingSafeEqual(actual, expected)
    ) {
      throw new Error("Invalid signature");
    }

    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    );

    if (
      !data.uid ||
      data.email?.toLowerCase() !== AUTHORIZED_ADMIN_EMAIL ||
      (process.env.ADMIN_EMAIL || "").toLowerCase() !== AUTHORIZED_ADMIN_EMAIL ||
      !Number.isSafeInteger(data.exp) ||
      data.exp <= Math.floor(Date.now() / 1000)
    ) {
      throw new Error("Session expired or unauthorized");
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        authenticated: true,
        email: data.email
      })
    };
  } catch {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ authenticated: false })
    };
  }
};

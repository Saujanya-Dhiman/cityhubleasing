const AUTHORIZED_ADMIN_EMAIL = "cityhub.leasing@gmail.com";

function decodeBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid encoded session value");
  }

  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function redirectToLogin(request) {
  return Response.redirect(new URL("/adminlogin.html", request.url), 302);
}

export default async (request, context) => {
  const cookieHeader = request.headers.get("cookie") || "";
  const cookie = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("cityhub_session="));

  if (!cookie) return redirectToLogin(request);

  try {
    const session = cookie.slice("cityhub_session=".length);
    const separator = session.indexOf(".");
    if (separator <= 0 || separator !== session.lastIndexOf(".")) {
      throw new Error("Invalid session format");
    }

    const payload = session.slice(0, separator);
    const signature = session.slice(separator + 1);
    const secret = Netlify.env.get("SESSION_SECRET");
    const configuredAdmin = (Netlify.env.get("ADMIN_EMAIL") || "").toLowerCase();
    if (
      !secret || secret.length < 32 || !signature ||
      configuredAdmin !== AUTHORIZED_ADMIN_EMAIL
    ) {
      throw new Error("Session configuration is invalid");
    }

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const validSignature = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(signature),
      new TextEncoder().encode(payload)
    );
    if (!validSignature) throw new Error("Invalid signature");

    const data = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload)));
    if (
      typeof data.uid !== "string" || !data.uid ||
      typeof data.email !== "string" ||
      data.email.toLowerCase() !== AUTHORIZED_ADMIN_EMAIL ||
      !Number.isSafeInteger(data.exp) ||
      data.exp <= Math.floor(Date.now() / 1000)
    ) {
      throw new Error("Session is expired or unauthorized");
    }

    return context.next();
  } catch {
    return redirectToLogin(request);
  }
};

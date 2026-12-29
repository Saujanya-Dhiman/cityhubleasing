
"use strict";

const crypto = require("crypto");

const {
  initializeApp,
  getApps,
  cert
} = require("firebase-admin/app");

const {
  getAuth
} = require("firebase-admin/auth");

const AUTHORIZED_ADMIN_EMAIL = "cityhub.leasing@gmail.com";

const LOCAL_ORIGINS = new Set([
  "http://localhost:8888",
  "http://127.0.0.1:8888"
]);

function getFirebaseAdmin() {
  // Reuse existing Firebase app.
  const existingApps = getApps();

  if (existingApps.length > 0) {
    return existingApps[0];
  }

  const raw =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT;

  if (!raw) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_MISSING");
  }

  let serviceAccount;

  // Accept JSON or Base64-encoded JSON.
  try {
    serviceAccount = JSON.parse(raw);
  } catch {
    try {
      serviceAccount = JSON.parse(
        Buffer.from(raw, "base64").toString("utf8")
      );
    } catch {
      throw new Error("INVALID_SERVICE_ACCOUNT_JSON");
    }
  }

  const validObject =
    serviceAccount !== null &&
    typeof serviceAccount === "object" &&
    !Array.isArray(serviceAccount);

  console.log("Firebase configuration diagnostics:", {
    isObject: validObject,
    projectIdPresent: Boolean(serviceAccount?.project_id),
    clientEmailPresent: Boolean(serviceAccount?.client_email),
    privateKeyPresent: Boolean(serviceAccount?.private_key),
    privateKeyType: typeof serviceAccount?.private_key,
    privateKeyLength:
      typeof serviceAccount?.private_key === "string"
        ? serviceAccount.private_key.length
        : 0
  });

  if (!validObject) {
    throw new Error("INVALID_SERVICE_ACCOUNT_STRUCTURE");
  }

  const requiredFields = [
    "project_id",
    "client_email",
    "private_key"
  ];

  for (const field of requiredFields) {
    if (
      typeof serviceAccount[field] !== "string" ||
      !serviceAccount[field].trim()
    ) {
      throw new Error(`MISSING_OR_INVALID_${field.toUpperCase()}`);
    }
  }

  // Normalize private-key newline formatting.
  serviceAccount.private_key =
    serviceAccount.private_key.replace(/\\n/g, "\n");

  console.log("Firebase certificate creation started");

  const firebaseCredential = cert(serviceAccount);

  console.log("Firebase certificate creation successful");

  const app = initializeApp({
    credential: firebaseCredential
  });

  console.log("Firebase Admin initialization successful");

  return app;
}

function jsonResponse(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders
    },
    body: JSON.stringify(body)
  };
}

exports.handler = async (event) => {
  let failureStage = "request";

  try {
    // 1. POST only.
    if (event.httpMethod !== "POST") {
      return jsonResponse(405, {
        success: false,
        message: "Method not allowed."
      });
    }

    // 2. Validate origin.
    failureStage = "origin";

    const origin =
      event.headers?.origin ||
      event.headers?.Origin;

    const isNetlifyLocal =
      process.env.NETLIFY_LOCAL === "true";

    const siteUrl = process.env.SITE_URL;
    let productionOrigin = "";

    if (siteUrl) {
      productionOrigin = new URL(siteUrl).origin;
    }

    const allowedOrigin =
      Boolean(origin) &&
      (
        (isNetlifyLocal && LOCAL_ORIGINS.has(origin)) ||
        (productionOrigin && origin === productionOrigin)
      );

    if (!allowedOrigin) {
      return jsonResponse(403, {
        success: false,
        message: "Login request origin is not allowed."
      });
    }

    // 3. Validate server configuration.
    failureStage = "configuration";

    const adminEmail =
      (process.env.ADMIN_EMAIL || "").trim().toLowerCase();

    const secret = process.env.SESSION_SECRET;

    if (adminEmail !== AUTHORIZED_ADMIN_EMAIL) {
      throw new Error("ADMIN_EMAIL_CONFIGURATION_INVALID");
    }

    if (
      typeof secret !== "string" ||
      Buffer.byteLength(secret, "utf8") < 32
    ) {
      throw new Error("SESSION_SECRET_CONFIGURATION_INVALID");
    }

    // 4. Read request body.
    failureStage = "request-body";

    let body;

    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return jsonResponse(400, {
        success: false,
        message: "Invalid request body."
      });
    }

    const idToken = body?.idToken;

    if (typeof idToken !== "string" || !idToken.trim()) {
      return jsonResponse(400, {
        success: false,
        message: "Firebase ID token is required."
      });
    }

    // 5. Initialize Firebase.
    failureStage = "firebase-admin";

    const app = getFirebaseAdmin();

    // 6. Verify Firebase ID token.
    failureStage = "firebase-token";

    const decoded = await getAuth(app).verifyIdToken(
      idToken,
      true
    );

    if (
      !decoded.email ||
      decoded.email.toLowerCase() !== AUTHORIZED_ADMIN_EMAIL
    ) {
      return jsonResponse(403, {
        success: false,
        message: "This Firebase account is not authorized."
      });
    }

    if (decoded.email_verified !== true) {
      return jsonResponse(403, {
        success: false,
        message: "Verify the admin email before signing in."
      });
    }

    // 7. Create signed session.
    failureStage = "session";

    const payload = Buffer.from(
      JSON.stringify({
        uid: decoded.uid,
        email: decoded.email,
        exp: Math.floor(Date.now() / 1000) + 3600
      })
    ).toString("base64url");

    const signature = crypto
      .createHmac("sha256", secret)
      .update(payload)
      .digest("base64url");

    const session = `${payload}.${signature}`;

    // 8. Create session cookie.
    const cookieAttributes = [
      "HttpOnly",
      ...(isNetlifyLocal ? [] : ["Secure"]),
      "SameSite=Strict",
      "Path=/",
      "Max-Age=3600"
    ].join("; ");

    return jsonResponse(
      200,
      { success: true },
      {
        "Set-Cookie":
          `cityhub_session=${session}; ${cookieAttributes}`
      }
    );

  } catch (error) {
    console.error("Session creation failed:", {
      stage: failureStage,
      errorName: error?.name || "Unknown",
      errorCode: error?.code || "unclassified",
      errorMessage: error?.message || "No message"
    });

    const serverStages = [
      "origin",
      "configuration",
      "firebase-admin",
      "session"
    ];

    const isServerError = serverStages.includes(failureStage);

    return jsonResponse(
      isServerError ? 500 : 401,
      {
        success: false,
        code: isServerError
          ? "SERVER_AUTH_NOT_CONFIGURED"
          : "FIREBASE_TOKEN_REJECTED",
        message: isServerError
          ? "Admin session could not be created."
          : "Firebase could not verify this sign-in."
      }
    );
  }
};

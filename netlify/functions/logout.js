exports.handler = async () => {
  const cookieAttributes = [
    "HttpOnly",
    ...(process.env.NETLIFY_LOCAL === "true" ? [] : ["Secure"]),
    "SameSite=Strict",
    "Path=/",
    "Max-Age=0"
  ].join("; ");

  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Set-Cookie": `cityhub_session=; ${cookieAttributes}`
    },
    body: JSON.stringify({ success: true })
  };
};

// Direct Resend API client (replaces the Replit connectors proxy).
export async function resendEmail(init: {
  method?: string;
  headers?: Record<string, string>;
  body: unknown;
}): Promise<Response> {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) throw new Error("RESEND_API_KEY is not configured.");
  return fetch("https://api.resend.com/emails", {
    method: init.method ?? "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
    body: typeof init.body === "string" ? init.body : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
}

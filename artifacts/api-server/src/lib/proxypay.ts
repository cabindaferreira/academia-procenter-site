// ProxyPay (Referência Multicaixa, API RPS v2), entidade 00413 — PROCENTER.
//
// A mesma entidade serve o Vendure. A fila GET /payments é PARTILHADA: cada sistema
// só confirma (DELETE) as referências que são suas, senão roubaria os pagamentos do outro.
// A ProxyPay responde 429 se for consultada demais: o poller é de minutos, não de segundos.
const PROXYPAY_API_URL = "https://api.proxypay.co.ao";
export const PROXYPAY_ENTITY = "00413";
const WEBHOOK_URL = process.env.PROXYPAY_WEBHOOK_URL?.trim() || "https://academia.procenter.co.ao/api/proxypay/webhook";

export class ProxyPayNotConfiguredError extends Error {}

export class ProxyPayRequestError extends Error {
  constructor(readonly status: number) {
    super(`ProxyPay returned HTTP ${status}`);
  }
}

function getProxyPayKey(): string {
  const key = process.env.PROXYPAY_API_KEY;
  if (!key) {
    throw new ProxyPayNotConfiguredError("ProxyPay API key is not configured.");
  }
  return key;
}

export function proxyPayConfigured(): boolean {
  return Boolean(process.env.PROXYPAY_API_KEY);
}

export async function proxyPayRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const key = getProxyPayKey();
  const response = await fetch(`${PROXYPAY_API_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Token ${key}`,
      Accept: "application/vnd.proxypay.v2+json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
    signal: AbortSignal.timeout(12_000),
  });
  return response;
}

export async function createProxyPayReference(
  amountKz: number,
  customFields: Record<string, string>,
  expiresAt: Date,
): Promise<string> {
  const idResponse = await proxyPayRequest("/reference_ids", { method: "POST" });
  if (!idResponse.ok) {
    throw new ProxyPayRequestError(idResponse.status);
  }

  const rawReference = await idResponse.text();
  let parsedReference: unknown;
  try {
    parsedReference = JSON.parse(rawReference);
  } catch {
    throw new Error("ProxyPay returned an invalid reference ID.");
  }

  const referenceValue =
    typeof parsedReference === "number"
      ? String(parsedReference)
      : typeof parsedReference === "object" && parsedReference !== null && "id" in parsedReference
        ? String((parsedReference as { id: unknown }).id)
        : "";

  if (!/^\d{6,12}$/.test(referenceValue)) {
    throw new Error("ProxyPay returned an invalid reference ID.");
  }

  const referenceResponse = await proxyPayRequest(`/references/${referenceValue}`, {
    method: "PUT",
    body: JSON.stringify({
      amount: amountKz.toFixed(2),
      end_datetime: expiresAt.toISOString(),
      custom_fields: { ...customFields, callback_url: WEBHOOK_URL },
    }),
  });

  if (!referenceResponse.ok) {
    try {
      await proxyPayRequest(`/references/${referenceValue}`, { method: "DELETE" });
    } catch {
      // The provider will expire the reference; do not hide the original failure.
    }
    throw new ProxyPayRequestError(referenceResponse.status);
  }

  return referenceValue;
}

export type ProxyPayPayment = {
  id: string | number;
  reference_id: string | number;
  transaction_id: string | number;
  amount: string | number;
  [key: string]: unknown;
};

// Pagamentos ainda não confirmados da entidade (de TODOS os sistemas que a usam).
export async function listPendingPayments(): Promise<ProxyPayPayment[]> {
  const response = await proxyPayRequest("/payments");
  if (!response.ok) throw new ProxyPayRequestError(response.status);
  const body = await response.json() as unknown;
  return Array.isArray(body) ? body as ProxyPayPayment[] : [];
}

export async function acknowledgePayment(paymentId: string | number): Promise<void> {
  const response = await proxyPayRequest(`/payments/${paymentId}`, { method: "DELETE" });
  if (!response.ok && response.status !== 404) throw new ProxyPayRequestError(response.status);
}

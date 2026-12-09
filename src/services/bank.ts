export const BASE_DENOM = "utat";
export const DISPLAY_DENOM = "TAT";
export const DISPLAY_EXPONENT = 6;

const REST_BASE_URL = "/cosmos";

interface Coin {
  denom: string;
  amount: string;
}

interface BalancesResponse {
  balances: Coin[];
}

export async function getTatBalance(address: string): Promise<string> {
  const response = await fetch(
    `${REST_BASE_URL}/bank/v1beta1/balances/${address}`,
  );

  if (!response.ok) {
    throw new Error(
      `Failed to load balance: HTTP ${response.status}`,
    );
  }

  const data = (await response.json()) as BalancesResponse;

  const coin = data.balances.find(
    (item) => item.denom === BASE_DENOM,
  );

  return coin?.amount ?? "0";
}

// SHA-256 of transfer/channel-1/uosmo on tat-1.
const IBC_OSMO = "ibc/0471F1C4E7AFD3F07702BEF6DC365268D64570F7C1FDC98EA6098DD6DE59817B";

export async function getIbcOsmoBalance(address: string): Promise<string> {
  const query = new URLSearchParams({ denom: IBC_OSMO });
  const response = await fetch(
    `${REST_BASE_URL}/bank/v1beta1/balances/${encodeURIComponent(address)}/by_denom?${query}`,
  );
  if (!response.ok) throw new Error(`Failed to load OSMO balance: HTTP ${response.status}`);
  const { balance } = await response.json() as { balance: Coin | null };
  if (balance === null) return "0";
  if (balance.denom !== IBC_OSMO || !/^\d+$/.test(balance.amount)) {
    throw new Error("Invalid OSMO balance");
  }
  return balance.amount;
}

export function formatTatBalance(amount: string): string {
  return formatTokenBalance(amount, DISPLAY_EXPONENT);
}

export function formatTokenBalance(amount: string, decimals: number): string {
  const value = BigInt(amount);
  const divisor = 10n ** BigInt(decimals);

  const whole = value / divisor;
  const fraction = value % divisor;

  return `${whole}.${fraction.toString().padStart(decimals, "0")}`;
}

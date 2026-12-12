import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { getWallets } from "@wallet-standard/app";

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
);

export interface WalletAccountLike {
  address: string;
  publicKey?: Uint8Array;
  chains?: readonly string[];
}

export interface StandardWalletLike {
  name: string;
  icon?: string;
  chains?: readonly string[];
  accounts: readonly WalletAccountLike[];
  features: Record<string, unknown>;
}

export interface WalletSelection {
  wallet: StandardWalletLike;
  account: WalletAccountLike;
}

interface LegacySolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  isBackpack?: boolean;
  connect(): Promise<{ publicKey?: { toString(): string } }>;
  signMessage?(
    message: Uint8Array,
    display?: string,
  ): Promise<{ signature?: Uint8Array } | Uint8Array>;
  signTransaction?(transaction: Transaction): Promise<Transaction>;
}

const PREFERRED_WALLET_ORDER = ["solflare", "phantom", "backpack"];

function walletSortRank(name: string): number {
  const lower = name.toLowerCase();
  const idx = PREFERRED_WALLET_ORDER.findIndex((target) =>
    lower.includes(target),
  );
  if (idx >= 0) return idx;
  return lower.includes("metamask") ? 50 : 20;
}

function isSolanaWallet(wallet: StandardWalletLike): boolean {
  const chains = [
    ...(wallet.chains ?? []),
    ...(wallet.accounts ?? []).flatMap((account) => account.chains ?? []),
  ];
  return chains.some(
    (chain) => chain === "solana" || chain.startsWith("solana:"),
  );
}

export function discoverSolanaWallets(): StandardWalletLike[] {
  if (typeof window === "undefined") return [];
  const discovered: StandardWalletLike[] = [];
  const seen = new Set<string>();

  try {
    const walletsApi = getWallets();
    for (const raw of walletsApi.get()) {
      const candidate = raw as unknown as StandardWalletLike;
      if (isSolanaWallet(candidate) && !seen.has(candidate.name)) {
        seen.add(candidate.name);
        discovered.push(candidate);
      }
    }
  } catch {
    // Fall back to injected window providers below.
  }

  const win = window as Window & {
    solflare?: LegacySolanaProvider;
    phantom?: { solana?: LegacySolanaProvider };
    backpack?: { solana?: LegacySolanaProvider } & LegacySolanaProvider;
    solana?: LegacySolanaProvider;
  };
  const legacyCandidates: Array<{
    provider: LegacySolanaProvider | undefined;
    fallbackName: string;
  }> = [
    { provider: win.solflare, fallbackName: "Solflare" },
    { provider: win.phantom?.solana, fallbackName: "Phantom" },
    {
      provider: win.backpack?.solana ?? win.backpack,
      fallbackName: "Backpack",
    },
    { provider: win.solana, fallbackName: "Solana Wallet" },
  ];
  for (const { provider, fallbackName } of legacyCandidates) {
    if (!provider?.connect) continue;
    const name = provider.isSolflare
      ? "Solflare"
      : provider.isPhantom
        ? "Phantom"
        : provider.isBackpack
          ? "Backpack"
          : fallbackName;
    if (seen.has(name)) continue;
    seen.add(name);
    discovered.push({
      name,
      chains: ["solana:mainnet"],
      accounts: [],
      features: {
        "standard:connect": {
          connect: async () => {
            const res = await provider.connect();
            const address = res.publicKey?.toString();
            const accounts = address
              ? [{ address, chains: ["solana:mainnet"] }]
              : [];
            return { accounts };
          },
        },
        ...(provider.signMessage
          ? {
              "solana:signMessage": {
                signMessage: async ({ message }: { message: Uint8Array }) => {
                  const res = await provider.signMessage!(message, "utf8");
                  const sig = res instanceof Uint8Array ? res : res?.signature;
                  return sig ? [{ signature: sig }] : [];
                },
              },
            }
          : {}),
        ...(provider.signTransaction
          ? {
              "solana:signTransaction": {
                signTransaction: async ({
                  transaction,
                }: {
                  transaction: Uint8Array;
                }) => {
                  const signed = await provider.signTransaction!(
                    Transaction.from(transaction),
                  );
                  return [
                    {
                      signedTransaction: new Uint8Array(
                        signed.serialize({
                          requireAllSignatures: false,
                          verifySignatures: false,
                        }),
                      ),
                    },
                  ];
                },
              },
            }
          : {}),
      },
    });
  }

  return discovered.sort(
    (left, right) => walletSortRank(left.name) - walletSortRank(right.name),
  );
}

export function subscribeSolanaWallets(
  onChange: (wallets: StandardWalletLike[]) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  try {
    const walletsApi = getWallets();
    const offRegister = walletsApi.on("register", () =>
      onChange(discoverSolanaWallets()),
    );
    const offUnregister = walletsApi.on("unregister", () =>
      onChange(discoverSolanaWallets()),
    );
    return () => {
      offRegister();
      offUnregister();
    };
  } catch {
    return () => {};
  }
}

function encodeBase58(bytes: Uint8Array): string {
  let num = 0n;
  for (const byte of bytes) num = num * 256n + BigInt(byte);
  let out = "";
  while (num > 0n) {
    out = BASE58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = `1${out}`;
  }
  return out || "1";
}

export async function connectSolanaWallet(
  wallet: StandardWalletLike,
): Promise<WalletSelection> {
  const connectFeature = wallet.features["standard:connect"] as
    | { connect(): Promise<{ accounts: readonly WalletAccountLike[] }> }
    | undefined;
  if (!connectFeature?.connect) {
    throw new Error(`${wallet.name} does not expose standard:connect.`);
  }
  const result = await connectFeature.connect();
  const account = result.accounts[0] ?? wallet.accounts[0];
  if (!account?.address) {
    throw new Error(`${wallet.name} returned no Solana account address.`);
  }
  return { wallet, account };
}

export async function signSiwsMessage(
  selection: WalletSelection,
  message: string,
): Promise<string> {
  const signFeature = selection.wallet.features["solana:signMessage"] as
    | {
        signMessage(input: {
          account: WalletAccountLike;
          message: Uint8Array;
        }): Promise<ReadonlyArray<{ signature: Uint8Array }>>;
      }
    | undefined;
  if (!signFeature?.signMessage) {
    throw new Error(
      `${selection.wallet.name} does not support off-chain message signing.`,
    );
  }
  const bytes = new TextEncoder().encode(message);
  const outputs = await signFeature.signMessage({
    account: selection.account,
    message: bytes,
  });
  const sig = outputs?.[0]?.signature;
  if (!sig || sig.length !== 64) {
    throw new Error("Wallet returned an invalid Ed25519 signature.");
  }
  return encodeBase58(sig);
}

export async function sendMainnetUsdcUpgrade(input: {
  selection: WalletSelection;
  treasuryWallet: string;
  usdcMint: string;
  amountUsdc: number;
  orderId: string;
  sessionToken?: string;
  rpcUrl?: string;
}): Promise<string> {
  const defaultOriginRpc =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/billing/rpc`
      : "https://api.mainnet-beta.solana.com";
  const rpcUrl =
    input.rpcUrl?.trim() ||
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
    defaultOriginRpc;
  const connection = new Connection(rpcUrl, {
    commitment: "confirmed",
    httpHeaders: input.sessionToken
      ? { authorization: `Bearer ${input.sessionToken}` }
      : undefined,
  });
  const sender = new PublicKey(input.selection.account.address);
  const treasury = new PublicKey(input.treasuryWallet);
  const mint = new PublicKey(input.usdcMint);
  const senderAta = getAssociatedTokenAddressSync(
    mint,
    sender,
    false,
    TOKEN_PROGRAM_ID,
  );
  const treasuryAta = getAssociatedTokenAddressSync(
    mint,
    treasury,
    false,
    TOKEN_PROGRAM_ID,
  );
  const atomic = BigInt(input.amountUsdc) * 1_000_000n;

  const balance = await connection
    .getTokenAccountBalance(senderAta, "confirmed")
    .catch(() => null);
  const available = BigInt(balance?.value?.amount ?? "0");
  if (available < atomic) {
    throw new Error(
      `Insufficient Mainnet USDC balance. Need ${input.amountUsdc} USDC.`,
    );
  }

  const latest = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: sender,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
  });
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(
      sender,
      treasuryAta,
      treasury,
      mint,
      TOKEN_PROGRAM_ID,
    ),
    createTransferCheckedInstruction(
      senderAta,
      mint,
      treasuryAta,
      sender,
      atomic,
      6,
      [],
      TOKEN_PROGRAM_ID,
    ),
    new TransactionInstruction({
      programId: MEMO_PROGRAM_ID,
      keys: [{ pubkey: sender, isSigner: true, isWritable: false }],
      data: Buffer.from(`reference-steward:${input.orderId}`, "utf8"),
    }),
  );

  const signTx = input.selection.wallet.features["solana:signTransaction"] as
    | {
        signTransaction(input: {
          transaction: Uint8Array;
          account: WalletAccountLike;
          chain?: string;
        }): Promise<ReadonlyArray<{ signedTransaction: Uint8Array }>>;
      }
    | undefined;
  if (!signTx?.signTransaction) {
    throw new Error(
      `${input.selection.wallet.name} does not support solana:signTransaction.`,
    );
  }

  const serialized = tx.serialize({
    requireAllSignatures: false,
    verifySignatures: false,
  });
  const signedOutputs = await signTx.signTransaction({
    transaction: new Uint8Array(serialized),
    account: input.selection.account,
    chain: "solana:mainnet",
  });
  const signedBytes = signedOutputs?.[0]?.signedTransaction;
  if (!signedBytes) throw new Error("Transaction signing was cancelled.");

  const signature = await connection.sendRawTransaction(signedBytes, {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  // Poll via HTTP JSON-RPC instead of opening a WebSocket to wss://.../api/billing/rpc.
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const statuses = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    const status = statuses.value[0];
    if (status?.err) {
      throw new Error("Solana USDC transfer failed on-chain.");
    }
    if (status?.confirmationStatus === "finalized") {
      return signature;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(
    `Timed out waiting for finalized confirmation of ${signature}.`,
  );
}

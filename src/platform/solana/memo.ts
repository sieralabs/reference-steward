import { evidenceHash, Receipt } from "../types";

export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const EVIDENCE_MEMO_PREFIX = "reference-steward:evidence:v1:";
export const DEFAULT_EXPLORER_BASE_URL = "https://explorer.solana.com/tx/";
export const FINALIZED_TRANSACTION_OPTIONS = {
  commitment: "finalized",
  maxSupportedTransactionVersion: 0,
} as const;

export interface SolanaRpc {
  getTransaction(
    signature: string,
    options: { commitment: "finalized"; maxSupportedTransactionVersion: 0 },
  ): Promise<unknown>;
}

export interface MemoSubmitter {
  submitMemo(message: string): Promise<string>;
}

export type MemoVerificationReason =
  | "verified"
  | "missing-evidence-bundle"
  | "evidence-hash-mismatch"
  | "missing-memo-signature"
  | "rpc-not-configured"
  | "rpc-error"
  | "transaction-not-found"
  | "transaction-failed"
  | "transaction-meta-unavailable"
  | "transaction-malformed"
  | "memo-not-found"
  | "memo-hash-mismatch"
  | "memo-payload-mismatch";

export interface MemoVerificationResult {
  verified: boolean;
  evidenceHashMatches: boolean;
  reason: MemoVerificationReason;
  explorerUrl?: string;
  evidenceHash?: string;
  recordedEvidenceHash?: string;
  memoPayload?: string;
  signature?: string;
  slot?: number;
  commitment?: "finalized";
}

export interface MemoVerificationUpdate {
  receipt: Receipt;
  result: MemoVerificationResult;
}

export interface MemoVerifierOptions {
  explorerBaseUrl?: string;
  cluster?: string;
}

export interface MemoServiceOptions extends MemoVerifierOptions {
  onSubmitted?: (receipt: Receipt) => void;
  onSubmissionError?: (receipt: Receipt, error: Error) => void;
}

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_INDEX = new Map<string, number>(
  [...BASE58_ALPHABET].map((character, index) => [character, index]),
);
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function memoPayload(evidenceHashValue: string): string {
  return `${EVIDENCE_MEMO_PREFIX}${evidenceHashValue}`;
}

export function computeEvidenceHash(bundle: unknown): string {
  return evidenceHash(bundle);
}

export function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  const digits: number[] = [];
  for (let index = zeros; index < bytes.length; index += 1) {
    let carry = bytes[index];
    for (let digitIndex = 0; digitIndex < digits.length; digitIndex += 1) {
      const value = digits[digitIndex] * 256 + carry;
      digits[digitIndex] = value % 58;
      carry = Math.floor(value / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let result = "1".repeat(zeros);
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    result += BASE58_ALPHABET[digits[index]];
  }
  return result;
}

export function decodeBase58(value: string): Uint8Array | undefined {
  if (typeof value !== "string") return undefined;
  if (value.length === 0) return new Uint8Array();
  let zeros = 0;
  while (zeros < value.length && value[zeros] === "1") zeros += 1;
  const bytes: number[] = [];
  for (const character of value) {
    const digit = BASE58_INDEX.get(character);
    if (digit === undefined) return undefined;
    let carry = digit;
    for (let index = 0; index < bytes.length; index += 1) {
      const next = bytes[index] * 58 + carry;
      bytes[index] = next & 0xff;
      carry = next >> 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const decoded = new Uint8Array(zeros + bytes.length);
  for (let index = 0; index < bytes.length; index += 1) {
    decoded[zeros + bytes.length - 1 - index] = bytes[index];
  }
  return decoded;
}

export function decodeBase64(value: string): Uint8Array | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) return undefined;
  if (normalized.length % 4 === 1) return undefined;
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const buffer = Buffer.from(padded, "base64");
  const roundTrip = buffer.toString("base64").replace(/=+$/, "");
  if (roundTrip !== normalized.replace(/=+$/, "")) return undefined;
  return new Uint8Array(buffer);
}

function bytesToText(bytes: Uint8Array): string | undefined {
  try {
    return UTF8_DECODER.decode(bytes);
  } catch {
    return undefined;
  }
}

function textIsPlausibleMemo(text: string): boolean {
  if (text.length === 0) return true;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x09 || (code > 0x0d && code < 0x20) || code === 0x7f)
      return false;
  }
  return true;
}

/**
 * Decodes Memo instruction data without throwing. RPC responses normally use
 * base58, while captured fixtures and some clients use base64 or raw bytes.
 * A candidate that begins with the evidence prefix always wins so that a
 * base58-looking base64 string cannot shadow the real memo.
 */
export function decodeMemoInstructionData(data: unknown): string | undefined {
  if (data instanceof Uint8Array) {
    const text = bytesToText(data);
    return text !== undefined && textIsPlausibleMemo(text) ? text : undefined;
  }
  if (Array.isArray(data)) {
    if (
      !data.every(
        (value) => Number.isInteger(value) && value >= 0 && value <= 255,
      )
    ) {
      return undefined;
    }
    const text = bytesToText(Uint8Array.from(data as number[]));
    return text !== undefined && textIsPlausibleMemo(text) ? text : undefined;
  }
  if (typeof data !== "string") return undefined;

  const base58Bytes = decodeBase58(data);
  const base58Text = base58Bytes ? bytesToText(base58Bytes) : undefined;
  const base64Bytes = decodeBase64(data);
  const base64Text = base64Bytes ? bytesToText(base64Bytes) : undefined;
  const candidates = [base58Text, base64Text].filter(
    (candidate): candidate is string =>
      candidate !== undefined && textIsPlausibleMemo(candidate),
  );
  return (
    candidates.find((candidate) =>
      candidate.startsWith(EVIDENCE_MEMO_PREFIX),
    ) ?? candidates[0]
  );
}

function publicKeyText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (!isRecord(value)) return undefined;
  if (typeof value.pubkey === "string") return value.pubkey;
  if (typeof value.publicKey === "string") return value.publicKey;
  if (typeof value.toBase58 === "function") {
    try {
      const text = (value.toBase58 as () => unknown)();
      return typeof text === "string" ? text : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function instructionProgramId(
  instruction: Record<string, unknown>,
  accountKeys: string[],
): string | undefined {
  const direct = publicKeyText(instruction.programId);
  if (direct) return direct;
  const index = instruction.programIdIndex;
  if (typeof index === "number" && Number.isInteger(index) && index >= 0) {
    return accountKeys[index];
  }
  return undefined;
}

function memoFromInstruction(
  instruction: unknown,
  accountKeys: string[],
): string | undefined {
  if (!isRecord(instruction)) return undefined;
  if (instructionProgramId(instruction, accountKeys) !== MEMO_PROGRAM_ID)
    return undefined;
  return decodeMemoInstructionData(instruction.data);
}

function collectAccountKeys(
  message: Record<string, unknown>,
  meta: Record<string, unknown> | undefined,
): string[] {
  const rawKeys = Array.isArray(message.accountKeys)
    ? message.accountKeys
    : Array.isArray(message.staticAccountKeys)
      ? message.staticAccountKeys
      : [];
  const keys: string[] = [];
  for (const rawKey of rawKeys) {
    const key = publicKeyText(rawKey);
    if (key) keys.push(key);
  }
  const loaded =
    meta && isRecord(meta.loadedAddresses) ? meta.loadedAddresses : undefined;
  if (loaded) {
    for (const group of [loaded.writable, loaded.readonly]) {
      if (!Array.isArray(group)) continue;
      for (const rawKey of group) {
        const key = publicKeyText(rawKey);
        if (key) keys.push(key);
      }
    }
  }
  return keys;
}

export type TransactionParseFailure =
  | "transaction-not-found"
  | "transaction-failed"
  | "transaction-meta-unavailable"
  | "transaction-malformed";

export interface ParsedMemoTransaction {
  slot?: number;
  memos: string[];
}

export type TransactionParseResult =
  | { ok: true; transaction: ParsedMemoTransaction }
  | { ok: false; reason: TransactionParseFailure };

/**
 * Parses a finalized getTransaction response. Legacy messages expose account
 * keys as base58 strings; versioned (v0) messages can expose account-key
 * objects and load additional writable/readonly keys from address lookups.
 */
export function parseMemoTransaction(
  response: unknown,
): TransactionParseResult {
  if (response === null || response === undefined) {
    return { ok: false, reason: "transaction-not-found" };
  }
  if (!isRecord(response))
    return { ok: false, reason: "transaction-malformed" };

  const meta = response.meta;
  if (meta === null)
    return { ok: false, reason: "transaction-meta-unavailable" };
  if (meta !== undefined && !isRecord(meta)) {
    return { ok: false, reason: "transaction-malformed" };
  }
  const metaRecord = isRecord(meta) ? meta : undefined;
  if (metaRecord && metaRecord.err !== null && metaRecord.err !== undefined) {
    return { ok: false, reason: "transaction-failed" };
  }

  const transaction = response.transaction;
  if (!isRecord(transaction))
    return { ok: false, reason: "transaction-malformed" };
  const message = transaction.message;
  if (!isRecord(message)) return { ok: false, reason: "transaction-malformed" };

  const accountKeys = collectAccountKeys(message, metaRecord);
  const memos: string[] = [];
  if (Array.isArray(message.instructions)) {
    for (const instruction of message.instructions) {
      const memo = memoFromInstruction(instruction, accountKeys);
      if (memo !== undefined) memos.push(memo);
    }
  }
  if (metaRecord && Array.isArray(metaRecord.innerInstructions)) {
    for (const inner of metaRecord.innerInstructions) {
      if (!isRecord(inner) || !Array.isArray(inner.instructions)) continue;
      for (const instruction of inner.instructions) {
        const memo = memoFromInstruction(instruction, accountKeys);
        if (memo !== undefined) memos.push(memo);
      }
    }
  }

  return {
    ok: true,
    transaction: {
      slot: typeof response.slot === "number" ? response.slot : undefined,
      memos,
    },
  };
}

export class MemoVerifier {
  private readonly explorerBaseUrl: string;
  private readonly cluster?: string;

  constructor(
    private readonly rpc: SolanaRpc | undefined,
    options: MemoVerifierOptions | string = {},
  ) {
    const resolved =
      typeof options === "string" ? { explorerBaseUrl: options } : options;
    this.explorerBaseUrl =
      resolved.explorerBaseUrl ?? DEFAULT_EXPLORER_BASE_URL;
    this.cluster = resolved.cluster;
  }

  explorerUrl(signature: string): string {
    const base = this.explorerBaseUrl.endsWith("/")
      ? this.explorerBaseUrl
      : `${this.explorerBaseUrl}/`;
    const url = `${base}${encodeURIComponent(signature)}`;
    if (!this.cluster || this.cluster === "mainnet-beta") return url;
    return `${url}${url.includes("?") ? "&" : "?"}cluster=${encodeURIComponent(this.cluster)}`;
  }

  async verify(receipt: Receipt): Promise<MemoVerificationResult> {
    const signature = receipt.memoSignature;
    const explorerUrl = signature ? this.explorerUrl(signature) : undefined;

    if (
      receipt.evidenceBundle === undefined ||
      receipt.evidenceBundle === null
    ) {
      return {
        verified: false,
        evidenceHashMatches: false,
        reason: "missing-evidence-bundle",
        signature,
        explorerUrl,
      };
    }

    let computed: string;
    try {
      computed = computeEvidenceHash(receipt.evidenceBundle);
    } catch {
      return {
        verified: false,
        evidenceHashMatches: false,
        reason: "missing-evidence-bundle",
        signature,
        explorerUrl,
      };
    }

    const recorded =
      typeof receipt.evidenceHash === "string"
        ? receipt.evidenceHash
        : undefined;
    const evidenceHashMatches = recorded !== undefined && recorded === computed;
    if (!evidenceHashMatches) {
      return {
        verified: false,
        evidenceHashMatches: false,
        reason: "evidence-hash-mismatch",
        evidenceHash: computed,
        recordedEvidenceHash: recorded,
        signature,
        explorerUrl,
      };
    }

    if (!signature) {
      return {
        verified: false,
        evidenceHashMatches: true,
        reason: "missing-memo-signature",
        evidenceHash: computed,
        recordedEvidenceHash: recorded,
        explorerUrl,
      };
    }

    if (!this.rpc) {
      return {
        verified: false,
        evidenceHashMatches: true,
        reason: "rpc-not-configured",
        evidenceHash: computed,
        recordedEvidenceHash: recorded,
        signature,
        explorerUrl,
      };
    }

    let response: unknown;
    try {
      response = await this.rpc.getTransaction(
        signature,
        FINALIZED_TRANSACTION_OPTIONS,
      );
    } catch {
      return {
        verified: false,
        evidenceHashMatches: true,
        reason: "rpc-error",
        evidenceHash: computed,
        recordedEvidenceHash: recorded,
        signature,
        explorerUrl,
      };
    }

    const parsed = parseMemoTransaction(response);
    if (!parsed.ok) {
      return {
        verified: false,
        evidenceHashMatches: true,
        reason: parsed.reason,
        evidenceHash: computed,
        recordedEvidenceHash: recorded,
        signature,
        explorerUrl,
      };
    }

    const expected = memoPayload(computed);
    const exact = parsed.transaction.memos.find((memo) => memo === expected);
    if (exact !== undefined) {
      return {
        verified: true,
        evidenceHashMatches: true,
        reason: "verified",
        evidenceHash: computed,
        recordedEvidenceHash: recorded,
        memoPayload: exact,
        signature,
        slot: parsed.transaction.slot,
        commitment: "finalized",
        explorerUrl,
      };
    }

    if (parsed.transaction.memos.length === 0) {
      return {
        verified: false,
        evidenceHashMatches: true,
        reason: "memo-not-found",
        evidenceHash: computed,
        recordedEvidenceHash: recorded,
        signature,
        slot: parsed.transaction.slot,
        commitment: "finalized",
        explorerUrl,
      };
    }

    const prefixed = parsed.transaction.memos.find((memo) =>
      memo.startsWith(EVIDENCE_MEMO_PREFIX),
    );
    return {
      verified: false,
      evidenceHashMatches: true,
      reason: prefixed ? "memo-hash-mismatch" : "memo-payload-mismatch",
      evidenceHash: computed,
      recordedEvidenceHash: recorded,
      memoPayload: prefixed ?? parsed.transaction.memos[0],
      signature,
      slot: parsed.transaction.slot,
      commitment: "finalized",
      explorerUrl,
    };
  }
}

/**
 * Memo submission is deliberately fire-and-forget from the feed's point of
 * view. `submit` resolves with the pending receipt before the submitter has
 * completed, and `flush` exists only for graceful shutdown and tests.
 */
export class MemoService {
  private readonly verifier: MemoVerifier;
  private readonly pending = new Set<Promise<Receipt>>();
  private readonly submissionErrors = new Map<string, Error>();
  private readonly submittedReceipts = new Map<string, Receipt>();
  private readonly onSubmitted?: (receipt: Receipt) => void;
  private readonly onSubmissionError?: (receipt: Receipt, error: Error) => void;

  constructor(
    private readonly rpc?: SolanaRpc,
    private readonly submitter?: MemoSubmitter,
    explorerOrOptions: string | MemoServiceOptions = DEFAULT_EXPLORER_BASE_URL,
    options: MemoServiceOptions = {},
  ) {
    const merged: MemoServiceOptions =
      typeof explorerOrOptions === "string"
        ? { ...options, explorerBaseUrl: explorerOrOptions }
        : { ...explorerOrOptions, ...options };
    this.verifier = new MemoVerifier(rpc, {
      explorerBaseUrl: merged.explorerBaseUrl ?? DEFAULT_EXPLORER_BASE_URL,
      cluster: merged.cluster,
    });
    this.onSubmitted = merged.onSubmitted;
    this.onSubmissionError = merged.onSubmissionError;
  }

  async verify(receipt: Receipt): Promise<MemoVerificationResult> {
    return this.verifier.verify(receipt);
  }

  /**
   * Verifies a receipt and returns the receipt fields an API can serialize
   * without mutating the append-only receipt row in the platform store.
   */
  async verifyAndUpdate(receipt: Receipt): Promise<MemoVerificationUpdate> {
    const result = await this.verifier.verify(receipt);
    return {
      result,
      receipt: {
        ...receipt,
        memoSignature: result.signature ?? receipt.memoSignature,
        explorerUrl: result.explorerUrl ?? receipt.explorerUrl,
        memoStatus: result.verified ? "verified" : "not-verified",
      },
    };
  }

  async submit(receipt: Receipt): Promise<Receipt> {
    if (!this.submitter) return { ...receipt };
    const pendingReceipt: Receipt = { ...receipt, memoStatus: "pending" };
    const job = this.submitInternal(pendingReceipt);
    this.pending.add(job);
    void job.finally(() => {
      this.pending.delete(job);
    });
    return pendingReceipt;
  }

  /** Awaiting convenience for scripts and tests; feed serving uses submit(). */
  async submitAndWait(receipt: Receipt): Promise<Receipt> {
    const pendingReceipt = await this.submit(receipt);
    await this.flush();
    return this.submittedReceipts.get(receipt.id) ?? pendingReceipt;
  }

  /** Starts submission and returns immediately with the pending receipt. */
  submitInBackground(receipt: Receipt): Receipt {
    if (!this.submitter) return { ...receipt };
    const pendingReceipt: Receipt = { ...receipt, memoStatus: "pending" };
    const job = this.submitInternal(pendingReceipt);
    this.pending.add(job);
    void job.finally(() => {
      this.pending.delete(job);
    });
    return pendingReceipt;
  }

  pendingCount(): number {
    return this.pending.size;
  }

  submissionError(receiptId: string): Error | undefined {
    return this.submissionErrors.get(receiptId);
  }

  /** Waits for in-flight submissions. Feed serving never calls this. */
  async flush(): Promise<Receipt[]> {
    const jobs = [...this.pending];
    const receipts = await Promise.all(jobs);
    this.pending.clear();
    return receipts;
  }

  private async submitInternal(receipt: Receipt): Promise<Receipt> {
    try {
      const signature = await this.submitter!.submitMemo(
        memoPayload(receipt.evidenceHash),
      );
      if (typeof signature !== "string" || signature.length === 0) {
        throw new Error("Memo submitter returned an empty signature");
      }
      const submitted: Receipt = {
        ...receipt,
        memoSignature: signature,
        explorerUrl: this.verifier.explorerUrl(signature),
        memoStatus: "pending",
      };
      this.submissionErrors.delete(receipt.id);
      this.submittedReceipts.set(receipt.id, submitted);
      this.onSubmitted?.(submitted);
      return submitted;
    } catch (error) {
      const normalized =
        error instanceof Error ? error : new Error(String(error));
      this.submissionErrors.set(receipt.id, normalized);
      const failed: Receipt = { ...receipt, memoStatus: "not-verified" };
      this.submittedReceipts.set(receipt.id, failed);
      this.onSubmissionError?.(failed, normalized);
      return failed;
    }
  }
}

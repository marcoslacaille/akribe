import { createEVM, type EVM } from '@ethereumjs/evm';
import { Account, createAddressFromString, bytesToHex, hexToBytes } from '@ethereumjs/util';
import {
  decodeAbiParameters,
  decodeFunctionResult,
  encodeDeployData,
  encodeFunctionData,
  formatEther,
  keccak256,
  parseEther,
  toHex,
  type Abi,
  type Hex,
} from 'viem';

export type Address = `0x${string}`;

export interface CompiledContract {
  abi: unknown[];
  bytecode: Hex;
}

/** Resultado de uma transação na EVM local. */
export interface TxOutcome {
  ok: boolean;
  /** Motivo legível (PT-BR) quando a transação reverte ou falha. */
  reason: string | null;
  returnData: Hex;
}

const GAS_LIMIT = 30_000_000n;

const PANIC_CODES: Record<number, string> = {
  0x01: 'assert falhou',
  0x11: 'overflow/underflow aritmético',
  0x12: 'divisão por zero',
  0x21: 'conversão inválida para enum',
  0x31: 'pop em array vazio',
  0x32: 'índice fora do array',
  0x41: 'memória esgotada',
  0x51: 'chamada a função interna inválida',
};

/** Decodifica o motivo de um revert: Error(string), Panic(uint256) ou erro personalizado. */
export function decodeRevertReason(data: Hex): string {
  if (data === '0x' || data.length < 10) return 'revert sem mensagem';
  const selector = data.slice(0, 10);
  const payload = `0x${data.slice(10)}` as Hex;
  try {
    if (selector === '0x08c379a0') return `"${decodeAbiParameters([{ type: 'string' }], payload)[0]}"`;
    if (selector === '0x4e487b71') {
      const code = Number(decodeAbiParameters([{ type: 'uint256' }], payload)[0]);
      return `pânico 0x${code.toString(16)} (${PANIC_CODES[code] ?? 'código desconhecido'})`;
    }
  } catch {
    // dados malformados: cai na mensagem genérica abaixo
  }
  return `erro personalizado ${selector}`;
}

/**
 * EVM local descartável (uma por execução): contas com saldo, deploy e chamadas.
 * Usa `runCall` do @ethereumjs/evm com gasPrice 0, então variações de saldo refletem só valores transferidos.
 */
export class Sandbox {
  private constructor(private readonly evm: EVM) {}

  static async create(): Promise<Sandbox> {
    return new Sandbox(await createEVM());
  }

  /** Cria uma conta determinística a partir de um rótulo, com saldo inicial em ETH. */
  async account(label: string, eth: number): Promise<Address> {
    const address = `0x${keccak256(toHex(`akribe:${label}`)).slice(-40)}` as Address;
    const account = new Account(0n, parseEther(String(eth)));
    await this.evm.stateManager.putAccount(createAddressFromString(address), account);
    return address;
  }

  async balanceEth(address: Address): Promise<number> {
    const account = await this.evm.stateManager.getAccount(createAddressFromString(address));
    return Number(formatEther(account?.balance ?? 0n));
  }

  async deploy(
    from: Address,
    contract: CompiledContract,
    args: readonly unknown[] = [],
    valueEth = 0,
  ): Promise<{ address: Address | null; outcome: TxOutcome }> {
    const data = encodeDeployData({ abi: contract.abi as Abi, bytecode: contract.bytecode, args });
    const result = await this.run(from, undefined, data, valueEth);
    const address = result.outcome.ok && result.created ? (result.created as Address) : null;
    return { address, outcome: result.outcome };
  }

  /** Chama uma função pública pelo nome (ABI do contrato compilado). */
  async transact(
    from: Address,
    to: Address,
    abi: unknown[],
    functionName: string,
    args: readonly unknown[] = [],
    valueEth = 0,
  ): Promise<TxOutcome> {
    let data: Hex;
    try {
      data = encodeFunctionData({ abi: abi as Abi, functionName, args });
    } catch {
      return { ok: false, reason: `função ${functionName}() ausente ou com assinatura diferente`, returnData: '0x' };
    }
    return (await this.run(from, to, data, valueEth)).outcome;
  }

  /** Lê uma função `view` (estado é preservado, pois nada é escrito). */
  async read(to: Address, abi: unknown[], functionName: string, args: readonly unknown[] = []): Promise<unknown> {
    const reader = await this.account('leitor', 0);
    const outcome = await this.transact(reader, to, abi, functionName, args);
    if (!outcome.ok) throw new Error(outcome.reason ?? `falha ao ler ${functionName}()`);
    return decodeFunctionResult({ abi: abi as Abi, functionName, data: outcome.returnData });
  }

  /** Transferência simples de ETH (aciona `receive()` em contratos). */
  async sendEth(from: Address, to: Address, eth: number): Promise<TxOutcome> {
    return (await this.run(from, to, '0x', eth)).outcome;
  }

  private async run(
    from: Address,
    to: Address | undefined,
    data: Hex,
    valueEth: number,
  ): Promise<{ outcome: TxOutcome; created?: string }> {
    let result;
    try {
      result = await this.evm.runCall({
        caller: createAddressFromString(from),
        origin: createAddressFromString(from),
        ...(to ? { to: createAddressFromString(to) } : {}),
        data: hexToBytes(data),
        value: parseEther(String(valueEth)),
        gasLimit: GAS_LIMIT,
      });
    } catch (error) {
      return { outcome: { ok: false, reason: `transação inválida: ${(error as Error).message}`, returnData: '0x' } };
    } finally {
      // Fecha a "transação": limpa armazenamento transitório (EIP-1153) e o journal, como faria um bloco real.
      this.evm.transientStorage.clear();
      await this.evm.journal.cleanup();
    }
    const exec = result.execResult;
    const returnData = bytesToHex(exec.returnValue) as Hex;
    if (exec.exceptionError) {
      const reason = exec.exceptionError.error === 'revert' ? decodeRevertReason(returnData) : exec.exceptionError.error;
      return { outcome: { ok: false, reason, returnData } };
    }
    return { outcome: { ok: true, reason: null, returnData }, created: result.createdAddress?.toString() };
  }
}

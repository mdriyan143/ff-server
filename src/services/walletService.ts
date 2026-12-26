import mongoose, { ClientSession } from 'mongoose';
import { Wallet, IWallet } from '../models/Wallet';
import { WalletLedger, IWalletLedger, LedgerEntryType } from '../models/WalletLedger';
import { AppError } from '../utils/errors';
import { runInTransaction } from '../utils/transactions';

export async function ensureWallet(
  userId: string,
  session?: ClientSession | null
): Promise<IWallet> {
  const existing = await Wallet.findOne({ userId }).session(session ?? null);
  if (existing) return existing;

  const created = await Wallet.create(
    [{ userId: new mongoose.Types.ObjectId(userId) }],
    { session: session ?? undefined }
  );
  return created[0];
}

function assertSameTransaction(
  ledger: IWalletLedger,
  params: { userId: string; amount: number; type: LedgerEntryType },
  direction: 'credit' | 'debit'
): void {
  if (
    ledger.userId.toString() !== params.userId ||
    ledger.amount !== params.amount ||
    ledger.type !== params.type ||
    ledger.direction !== direction
  ) {
    throw new AppError(
      'Idempotency key was already used for a different transaction',
      409,
      'IDEMPOTENCY_CONFLICT'
    );
  }
}

export async function creditWallet(params: {
  userId: string;
  amount: number;
  type: LedgerEntryType;
  idempotencyKey: string;
  description: string;
  referenceType?: string;
  referenceId?: string;
  actorId?: string;
  session?: ClientSession | null;
}): Promise<{ wallet: IWallet; ledger: IWalletLedger; alreadyProcessed: boolean }> {
  if (params.amount <= 0) {
    throw new AppError('Credit amount must be positive', 400, 'INVALID_AMOUNT');
  }

  const execute = async (session: ClientSession | null) => {
    const existingLedger = await WalletLedger.findOne({
      idempotencyKey: params.idempotencyKey,
    }).session(session ?? null);

    if (existingLedger) {
      assertSameTransaction(existingLedger, params, 'credit');
      const wallet = await ensureWallet(params.userId, session);
      return { wallet, ledger: existingLedger, alreadyProcessed: true };
    }

    const wallet = await ensureWallet(params.userId, session);
    const updateFields: Record<string, number> = {
      availableBalance: params.amount,
    };
    if (params.type === 'deposit') {
      updateFields.totalDeposited = params.amount;
    } else if (params.type === 'prize_payout') {
      updateFields.totalPrizeWon = params.amount;
    }

    const updatedWallet = await Wallet.findOneAndUpdate(
      { _id: wallet._id },
      { $inc: updateFields },
      { new: true, session: session ?? undefined }
    );

    if (!updatedWallet) {
      throw new AppError('Wallet update failed', 500, 'WALLET_UPDATE_FAILED');
    }

    const [ledger] = await WalletLedger.create(
      [
        {
          walletId: wallet._id,
          userId: wallet.userId,
          type: params.type,
          direction: 'credit',
          amount: params.amount,
          balanceBefore: updatedWallet.availableBalance - params.amount,
          balanceAfter: updatedWallet.availableBalance,
          idempotencyKey: params.idempotencyKey,
          referenceType: params.referenceType,
          referenceId: params.referenceId
            ? new mongoose.Types.ObjectId(params.referenceId)
            : undefined,
          description: params.description,
          actorId: params.actorId
            ? new mongoose.Types.ObjectId(params.actorId)
            : undefined,
        },
      ],
      { session: session ?? undefined }
    );

    return { wallet: updatedWallet, ledger, alreadyProcessed: false };
  };

  if (params.session !== undefined) {
    return execute(params.session);
  }
  return runInTransaction(execute);
}

export async function debitWallet(params: {
  userId: string;
  amount: number;
  type: LedgerEntryType;
  idempotencyKey: string;
  description: string;
  referenceType?: string;
  referenceId?: string;
  actorId?: string;
  lockAmount?: boolean;
  session?: ClientSession | null;
}): Promise<{ wallet: IWallet; ledger: IWalletLedger; alreadyProcessed: boolean }> {
  if (params.amount <= 0) {
    throw new AppError('Debit amount must be positive', 400, 'INVALID_AMOUNT');
  }

  const execute = async (session: ClientSession | null) => {
    const existingLedger = await WalletLedger.findOne({
      idempotencyKey: params.idempotencyKey,
    }).session(session ?? null);

    if (existingLedger) {
      assertSameTransaction(existingLedger, params, 'debit');
      const wallet = await ensureWallet(params.userId, session);
      return { wallet, ledger: existingLedger, alreadyProcessed: true };
    }

    const wallet = await ensureWallet(params.userId, session);

    const incUpdate: Record<string, number> = {
      availableBalance: -params.amount,
    };
    if (params.lockAmount) {
      incUpdate.lockedBalance = params.amount;
    }

    // Atomic conditional update prevents negative balance under concurrency
    const updatedWallet = await Wallet.findOneAndUpdate(
      { _id: wallet._id, availableBalance: { $gte: params.amount } },
      { $inc: incUpdate },
      { new: true, session: session ?? undefined }
    );

    if (!updatedWallet) {
      throw new AppError(
        'Insufficient wallet balance',
        400,
        'INSUFFICIENT_BALANCE'
      );
    }

    const balanceBefore = updatedWallet.availableBalance + params.amount;
    const balanceAfter = updatedWallet.availableBalance;

    const [ledger] = await WalletLedger.create(
      [
        {
          walletId: wallet._id,
          userId: wallet.userId,
          type: params.type,
          direction: 'debit',
          amount: params.amount,
          balanceBefore,
          balanceAfter,
          idempotencyKey: params.idempotencyKey,
          referenceType: params.referenceType,
          referenceId: params.referenceId
            ? new mongoose.Types.ObjectId(params.referenceId)
            : undefined,
          description: params.description,
          actorId: params.actorId
            ? new mongoose.Types.ObjectId(params.actorId)
            : undefined,
        },
      ],
      { session: session ?? undefined }
    );

    return { wallet: updatedWallet, ledger, alreadyProcessed: false };
  };

  if (params.session !== undefined) {
    return execute(params.session);
  }
  return runInTransaction(execute);
}
